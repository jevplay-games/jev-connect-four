// Reports: who can read what, the per-turn Jev log, the Jagged file, and the page around them. Fixture Jev only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {environment,client,scoreResponse} from './helpers.js';
import {openPage,closePage,until} from './page-dom.js';
import worker from '../server/worker.js';
import {scheduledHandler} from '../server/worker.js';
import {run,one} from '../server/db.js';
import {now} from '../server/util.js';
import {prepareDecision} from '../server/jev.js';
import {createInitialState,getLegalActions} from '../public/rules.js';
import {turnLog,canFlag,buildJagged,cleanReason,qualitySummary} from '../public/jevlog.js';

const GUILD='900000000000000001',CHANNEL='900000000000000002';let discord=700000000000000000n;
const setup=(t,extra={})=>{const env=environment({TYPESAFE_API_KEY:'fixture-key-never-shown',...extra});t.after(()=>env.DB.close());return env;};
async function member(env,name,{guild=GUILD,channel=CHANNEL,ttl=600000}={}){
  const discordId=String(++discord),c=await client(env,{user:true,discordId,name}),me=(await c.call('/api/me')).data,contextId=crypto.randomUUID(),hash=(await one(env,'SELECT token_hash FROM sessions WHERE user_id=?',me.user.id)).token_hash;
  await run(env,'INSERT INTO context_grants(id,user_id,session_hash,guild_id,channel_id,verified_at,expires_at) VALUES(?,?,?,?,?,?,?)',contextId,me.user.id,hash,guild,channel,now(env),now(env)+ttl);
  return {...c,id:me.user.id,name,discordId,contextId,hash};
}
/** Plays the first legal column until the end; the fixture Jev prefers column 3 and loses or wins on its own answers. */
async function play(c,options={},pick=state=>getLegalActions(state).at(-1).column){
  let r=await c.start(options);assert.equal(r.status,201,JSON.stringify(r.data));let m=r.data;
  while(m.status==='active'){r=await c.drop(m,pick(m.state));assert.equal(r.status,200,JSON.stringify(r.data));m=r.data;}
  return m;
}
const get=async(c,path,status=200)=>{const r=await c.call(path);assert.equal(r.status,status,`${path}: ${JSON.stringify(r.data).slice(0,200)}`);return r.data;};

test('own reports count what was played, filter in the database and never reach another player',async t=>{
  const env=setup(t),ann=await member(env,'Ann'),bob=await member(env,'Bob'),guest=await client(env);
  const m=await play(ann,{ranked:true});env.advance(1000);await play(ann,{difficulty:'easy',humanDisc:2});
  const all=await get(ann,'/api/reports/record');assert.equal(all.totals.games,2);assert.equal(all.totals.ranked,1);assert.equal(all.totals.builds,2);assert.ok(all.builds.length===2&&all.builds.every(b=>b.current));assert.equal(all.trend.points.reduce((a,p)=>a+p.games,0),2);
  const exported=[];for(const x of (await get(ann,'/api/reports/matches')).matches)exported.push(await get(ann,`/api/matches/${x.id}/export`));
  assert.equal(all.quality.jev.n,exported.flatMap(turnLog).filter(x=>x.source==='model').length);assert.equal(all.quality.tactical,exported.flatMap(turnLog).filter(x=>x.source==='tactical').length);
  assert.equal((await get(ann,'/api/reports/record?difficulty=easy&side=2&ranked=no&days=7')).totals.games,1);
  const list=await get(ann,'/api/reports/matches?limit=1');assert.equal(list.total,2);assert.equal((await get(ann,`/api/reports/matches?limit=1&beforeTime=${list.next.beforeTime}&beforeId=${list.next.beforeId}`)).matches[0].id,m.id);
  const model=await get(ann,'/api/reports/decisions?source=model');assert.equal(model.total,all.quality.jev.n);assert.ok(model.total<=model.of);assert.ok(model.decisions.every(d=>d.source==='model'&&d.column!==null&&typeof d.confidence==='number'));
  assert.ok((await get(ann,'/api/reports/decisions?quality=jev_lost')).decisions.every(d=>d.outcome==='win'));
  for(const other of [bob,guest]){assert.equal((await get(other,'/api/reports/record')).totals.games,0);assert.equal((await get(other,'/api/reports/matches')).total,0);assert.equal((await get(other,'/api/reports/decisions')).of,0);await get(other,`/api/matches/${m.id}/export`,404);}
  for(const path of ['matches?side=3','matches?days=8','decisions?quality=x','decisions?confidence=101','community?scope=galaxy','community?config=abc','community?player=1'])await get(ann,`/api/reports/${path}`,400);
});

test('community reports hold public result counts only; server and channel need the caller’s own fresh grant',async t=>{
  const env=setup(t),ann=await member(env,'Ann'),bob=await member(env,'Bob',{channel:'900000000000000003'}),eve=await member(env,'Eve',{guild:'800000000000000001',channel:'800000000000000002'}),late=await member(env,'Late',{ttl:-1}),guest=await client(env);
  const a=await play(ann,{ranked:true,contextId:ann.contextId});await play(bob,{ranked:true,contextId:bob.contextId});await play(ann);
  const world=await get(guest,'/api/reports/community');assert.equal(world.totals.games,2,'practice stays out');assert.deepEqual(Object.keys(world.players[0]).sort(),['builds','displayName','draws','forfeits','games','losses','playerId','resultRate','wins']);
  assert.deepEqual(world.jev,{withheld:true,players:2,minimumPlayers:3});
  for(const secret of [a.id,ann.discordId,bob.discordId,ann.hash,GUILD,CHANNEL,ann.contextId])assert.ok(!JSON.stringify(world).includes(secret));
  for(const scope of ['server','channel']){await get(guest,`/api/reports/community?scope=${scope}&contextId=${ann.contextId}`,401);await get(eve,`/api/reports/community?scope=${scope}&contextId=${ann.contextId}`,403);await get(late,`/api/reports/community?scope=${scope}&contextId=${late.contextId}`,403);await get(ann,`/api/reports/community?scope=${scope}`,403);}
  assert.equal((await get(ann,`/api/reports/community?scope=server&contextId=${ann.contextId}`)).totals.players,2);assert.equal((await get(ann,`/api/reports/community?scope=channel&contextId=${ann.contextId}`)).totals.players,1);
  const other=await get(eve,`/api/reports/community?scope=server&contextId=${eve.contextId}&guild_id=${GUILD}`);assert.equal(other.totals.games,0);assert.deepEqual(other.players,[]);assert.deepEqual(other.builds,[]);
  await get(eve,`/api/reports/community?scope=server&contextId=${eve.contextId}&player=${ann.id}`,404);
  const single=await get(guest,`/api/reports/community?player=${ann.id}`);assert.equal(single.player.displayName,'Ann');assert.equal(single.totals.games,1);assert.equal(single.jev,null);assert.equal(single.players,null);
  for(const word of ['matchId','Elapsed','actions','decision','latency','confidence','"column"'])assert.ok(!JSON.stringify(single).includes(word),word);
  await play(eve,{ranked:true});const pooled=await get(guest,'/api/reports/community');assert.equal(pooled.jev.withheld,false);assert.ok(pooled.jev.quality.jev.n>=3);assert.ok(!JSON.stringify(pooled.jev).includes('matchId'));
});

test('older builds stay reachable and are never mixed in silently',async t=>{
  const env=setup(t),ann=await member(env,'Ann'),old=await play(ann,{ranked:true});env.JEV_MODEL='jev-1.14.0';
  const fresh=await get(ann,'/api/reports/community');assert.equal(fresh.totals.games,0);assert.equal(fresh.builds[0].build,old.opponentVersion);assert.equal(fresh.builds[0].current,false);assert.equal(fresh.builds[0].modelId,'jev-1.13.0');
  await play(ann,{ranked:true});const mixed=await get(ann,'/api/reports/community?config=all');assert.equal(mixed.totals.games,2);assert.equal(mixed.mixedBuilds,true);
  assert.equal((await get(ann,`/api/reports/community?config=${old.opponentVersion}`)).totals.games,1);
});

test('the log separates Jev’s decisions from single-column and failed turns and marks what is missing',async t=>{
  const env=setup(t),c=await client(env),m=await play(c,{difficulty:'jev'}),exported=await get(c,`/api/matches/${m.id}/export`),turns=turnLog(exported),jev=turns.find(x=>x.source==='model');
  assert.equal(turns.length,m.actions.length);assert.deepEqual(turns.map(x=>x.column),m.actions);assert.equal(jev.candidateOrder,'as_built');assert.equal(jev.proposal,jev.column);assert.equal(jev.modelReported,'jev-1.13.0');assert.equal(jev.questions.length,jev.candidates.filter(x=>x.offered).length*4);assert.ok(jev.questions.every(q=>q.answer));assert.equal(jev.attempts.length,1);assert.ok(jev.missing.some(x=>x.includes('reasoning')));
  const tactical=turns.find(x=>x.source==='tactical');if(tactical){assert.equal(canFlag(tactical),false);assert.equal(tactical.proposal,null);assert.equal(tactical.questions,null);assert.throws(()=>buildJagged(exported,tactical.ply,{expectedColumn:0,reason:'x'}),/recorded Jev decision/);}
  env.FETCH=async()=>new Response('down',{status:500});let broken=(await c.start()).data;broken=(await c.drop(broken,3)).data;assert.equal(broken.status,'interrupted');
  const failed=turnLog(await get(c,`/api/matches/${broken.id}/export`)).at(-1);assert.equal(failed.source,'failed');assert.equal(failed.column,null);assert.match(failed.attribution,/no usable answer/);assert.equal(failed.failure,'JEV_HTTP_500');assert.equal(failed.attempts[0].httpStatus,500);assert.ok(failed.request);assert.equal(canFlag(failed),false);
  const record=await get(c,'/api/reports/record');assert.equal(record.quality.failed,1);assert.equal(record.totals.interrupted,1);assert.equal(record.quality.failures.JEV_HTTP_500,1);assert.equal(record.quality.jev.n,turns.filter(x=>x.source==='model').length);
  assert.deepEqual(qualitySummary([]).jev,{n:0,sound:0,soundRate:null,inLosses:0,p50LatencyMs:null});
});
test('evidence removed after the storage period reads as missing, not as invented decisions',async t=>{
  const env=setup(t,{AUDIT_RETENTION_DAYS:'1'}),ann=await member(env,'Ann'),m=await play(ann,{ranked:true});env.advance(3*86400000);await scheduledHandler({},env);
  await run(env,'UPDATE sessions SET expires_at=?',now(env)+86400000);
  const exported=await get(ann,`/api/matches/${m.id}/export`),turns=turnLog(exported);assert.equal(exported.match.diagnosticEvidence,'pruned');assert.deepEqual(turns.map(x=>x.column),m.actions);
  const lost=turns.find(x=>x.actor==='jev');assert.equal(lost.source,'unknown');assert.equal(lost.confidence,null);assert.ok(lost.missing.some(x=>x.includes('storage period')));assert.equal(canFlag(lost),false);
  assert.equal((await get(ann,'/api/reports/matches')).matches[0].evidence,'pruned');
});

const keysOf=(v,path='')=>Array.isArray(v)?v.flatMap(x=>keysOf(x,`${path}[]`)):v&&typeof v==='object'?Object.entries(v).flatMap(([k,x])=>[`${path}.${k}`,...keysOf(x,`${path}.${k}`)]):[];
test('the Jagged file is an allowlist: planted and personal data never get in',async t=>{
  const env=setup(t),ann=await member(env,'Ann Example'),m=await play(ann,{ranked:true}),exported=await get(ann,`/api/matches/${m.id}/export`),turn=turnLog(exported).find(x=>x.source==='model'),expectedColumn=turn.candidates.find(x=>!x.played).column;
  const options={expectedColumn,reason:'It leaves the center open.',known:[ann.name,ann.id,GUILD,CHANNEL,m.id]},clean=buildJagged(exported,turn.ply,options);
  assert.equal(clean.report.label,'Jagged');assert.equal(clean.report.decision.played.column,turn.column);assert.ok(clean.report.request);assert.equal(clean.report.request.requestHash,turn.requestHash);assert.deepEqual(clean.removed,[]);assert.equal(clean.report.player.expected.offeredToJev,turn.candidates.find(x=>x.column===expectedColumn).offered);
  const marker='PLANTED-SECRET',dirty=structuredClone(exported),plant=(v,d=0)=>{if(!v||typeof v!=='object'||d>12)return;if(!Array.isArray(v))v.planted=marker;for(const x of Object.values(v))plant(x,d+1);};
  for(const e of dirty.events)if(e.type!=='decision.prepared')plant(e);plant(dirty.match.manifest);
  Object.assign(dirty.match,{userId:ann.id,guestSession:ann.hash,adjudication:marker,opponentVersion:marker});dirty.match.manifest.policyVersion=marker;const end=dirty.events.find(e=>e.type==='decision.completed'&&e.payload.ply===turn.ply).payload.decision;end.model=marker;end.attempts.forEach(a=>{a.errorCode=`${marker} raw body`;});
  const hostile=JSON.stringify(buildJagged(dirty,turn.ply,options).report);for(const secret of [marker,ann.id,ann.hash,ann.discordId,ann.name,GUILD,CHANNEL,m.id,'fixture-key-never-shown'])assert.ok(!hostile.includes(secret),secret);
  assert.deepEqual(new Set(keysOf(JSON.parse(hostile))),new Set(keysOf(clean.report)),'planted keys add no field');
  const changed=structuredClone(exported);Object.values(changed.events.find(e=>e.type==='decision.prepared'&&e.payload.ply===turn.ply).payload.plan.request.questions)[0].instructions.task=marker;const guarded=buildJagged(changed,turn.ply,options).report;assert.equal(guarded.request,null);assert.ok(!JSON.stringify(guarded).includes(marker));
  for(const bad of [turn.column,9,null])assert.throws(()=>buildJagged(exported,turn.ply,{...options,expectedColumn:bad}),/different legal column/);assert.throws(()=>buildJagged(exported,turn.ply,{...options,reason:' '}),/Say why/);
  const noted=buildJagged(exported,turn.ply,{...options,reason:`Ann Example, ann@mail.example.com, <@${ann.discordId}>, https://x.example/a, sk-live_abcdefgh123 said column 4`});assert.deepEqual(noted.removed.sort(),['Discord mention','account detail','email address','token or key','web address'].sort());assert.match(noted.report.player.reason,/said column 4$/);
  const plain='Column 4 blocks the diagonal. On turn 12, 0.92 confidence was too high; 3 of 5 replies lose.';assert.deepEqual(cleanReason(plain),{clean:plain,removed:[]});
});
test('sharing the request text changed nothing Jev receives',async()=>{
  const hashes=[];for(const difficulty of ['easy','normal','hard','jev'])hashes.push((await prepareDecision(createInitialState(),difficulty,'jev-1.13.0')).requestHash);
  assert.deepEqual(hashes,EXPECTED_HASHES);
});
const EXPECTED_HASHES=['5e38757a97e7f5687c75caa17d30a8ccbe92ee912838b752067fb8f3e87715f7','9431a10ea791c529694d6411341955825ede09f5abe1d2e9edda980d0f005053','f6f093439aa92e2606b94a462ca01dcf04ca93aecc0206b8f677600ec7b1ac42','677d80406fa3ed3169c4f193a8a18c31dd5ac669ef8bbdaa6bdfceef00723c5b'];

// ---- The page ----
const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8'),script=new URL('../public/app.js',import.meta.url).href;
async function visit(t,env,cookie=''){
  const log=[];let jar=cookie;t.after(closePage);
  const page=await openPage({html,script,origin:env.APP_ORIGIN,workers:url=>new URL('../public'+url,import.meta.url).href,fetch:async(path,init)=>{
    const tasks=[],response=await worker.fetch(new Request(env.APP_ORIGIN+path,{method:init.method,body:init.body,headers:{...init.headers,cookie:jar,...(init.method==='GET'?{}:{origin:env.APP_ORIGIN})}}),env,{waitUntil:p=>tasks.push(p)});await Promise.all(tasks);
    const set=response.headers.get('set-cookie');if(set)jar=set.split(';')[0];log.push({path,method:init.method});return response;}});
  return Object.assign(page,{log,view:name=>page.document.querySelector(`[data-page=${name}]`).click(),ready:()=>until(()=>!page.$('new-game').disabled&&page.text('turn-label')==='Your turn','a playable board')});
}
test('Reports hides the board and gives the same game back',async t=>{
  const env=setup(t),p=await visit(t,env);await p.ready();p.$('column-controls').children[3].click();await until(()=>p.text('move-count')==='02'&&!p.$('new-game').disabled,'a reply');
  assert.equal(p.log.filter(x=>/reports|leaderboard|analytics/.test(x.path)).length,0,'nothing is loaded for Reports until it opens');const starts=p.log.filter(x=>x.path==='/api/matches').length;
  p.view('reports');assert.equal(p.$('page-play').hidden,true);assert.equal(p.$('hero').hidden,true);assert.equal(p.$('page-reports').hidden,false);assert.equal(p.$('skip-link').getAttribute('href'),'#page-reports');
  await until(()=>/^0 finished server matches/.test(p.text('record-coverage')),'own record');p.$('tab-log').click();await until(()=>p.$('log-turns').children.length===2,'the live log');assert.match(p.text('log-heading'),/current game.*in progress/);assert.match(p.text('log-detail'),/once the match has ended/);
  p.$('tab-community').click();await until(()=>/^0 verified ranked matches/.test(p.text('community-coverage')),'community');assert.match(p.text('community-jev'),/once 3 players/);p.document.querySelector('[data-scope=server]').click();await until(()=>/Launch with \/play/.test(p.text('community-coverage')),'server scope');assert.equal(p.text('community-players'),'');
  p.view('play');assert.equal(p.$('page-play').hidden,false);assert.equal(p.text('move-count'),'02');assert.equal(p.log.filter(x=>x.path==='/api/matches').length,starts,'no new match');
});
test('a player finds a decision, reviews the exact file and downloads that file only',async t=>{
  const env=setup(t),ann=await member(env,'Ann Example');await play(ann,{ranked:true});const p=await visit(t,env,ann.cookie);await p.ready();
  const saved=[],RealBlob=globalThis.Blob;globalThis.Blob=class{constructor(parts){this.text=parts.join('');}};URL.createObjectURL=b=>{saved.push(b.text);return 'blob:x';};URL.revokeObjectURL=()=>{};t.after(()=>{globalThis.Blob=RealBlob;});
  p.view('reports');p.$('tab-decisions').click();await until(()=>p.$('decisions-table').children.length,'decisions');assert.match(p.text('decisions-note'),/\d+ of \d+ opponent turns/);
  p.$('decisions-table').querySelector('button').click();await until(()=>p.$('flag-reason'),'flag form');assert.match(p.text('log-detail'),/Jev decided this move/);
  const form=p.document.querySelector('form');form.dispatch('submit');assert.match(form.textContent,/Say why/);
  p.$('flag-reason').value='Ann Example would play the center, ask ann@mail.example.com';const sent=p.log.length;form.dispatch('submit');
  const shown=p.$('log-detail').querySelectorAll('pre').find(x=>x.textContent.includes('jevplay.jagged/1')).textContent;assert.ok(!shown.includes('Ann')&&!shown.includes('@'));assert.match(p.text('log-detail'),/Removed from your reason: account detail, email address/);assert.equal(saved.length,0);
  p.$('log-detail').querySelectorAll('button').find(b=>b.textContent==='Download this file').click();assert.deepEqual(saved,[shown]);assert.equal(p.log.length,sent,'nothing is sent anywhere');
  p.$('flag-reason').dispatch('input');assert.ok(!p.text('log-detail').includes('Download this file'),'an edit needs a new review');
});
