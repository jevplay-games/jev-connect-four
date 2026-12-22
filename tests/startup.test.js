// The real page script against the real Worker handler and an in-memory database, with the provider stubbed: what a visitor
// meets on opening the page. tests/browser.test.mjs covers the same page in Chromium.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {environment} from './helpers.js';
import {openPage,closePage,memoryStorage,until} from './page-dom.js';
import worker from '../server/worker.js';
const html=await readFile(new URL('../public/index.html',import.meta.url),'utf8'),script=new URL('../public/app.js',import.meta.url).href;
async function visitor(t,extra={}) {
  const env=environment(extra),v={env,log:[],provider:0,cookie:'',intercept:null,localStorage:memoryStorage()},answer=env.FETCH;
  env.FETCH=(...args)=>{v.provider++;return answer(...args);};
  t.after(()=>{closePage();env.DB.close();});
  v.serve=async(path,init)=>{
    const forced=await v.intercept?.(path,init);if(forced)return forced;
    const tasks=[],response=await worker.fetch(new Request(env.APP_ORIGIN+path,{method:init.method,body:init.body,headers:{...init.headers,cookie:v.cookie,...(init.method==='POST'?{origin:env.APP_ORIGIN}:{})}}),env,{waitUntil:p=>tasks.push(p)});
    await Promise.all(tasks);
    const set=response.headers.get('set-cookie');if(set)v.cookie=set.split(';')[0];
    v.log.push({path,method:init.method,status:response.status,body:init.body?JSON.parse(init.body):null});return response;
  };
  v.open=(options={})=>openPage({html,script,origin:env.APP_ORIGIN,fetch:v.serve,localStorage:v.localStorage,workers:url=>new URL('../public'+url,import.meta.url).href,...options});
  v.starts=()=>v.log.filter(e=>e.path==='/api/matches');
  v.matches=async()=>(await env.DB.prepare('SELECT status,ranked FROM matches ORDER BY started_at').all()).results.map(m=>({...m}));
  return v;
}
const columns=page=>page.$('column-controls').children.filter(b=>!b.disabled);
const moves=page=>Number(page.text('move-count'));
const playable=page=>until(()=>!page.$('new-game').disabled&&page.text('turn-label')==='Your turn'&&columns(page).length,'a started, playable board');
async function dropsOne(page){const before=moves(page);columns(page)[3].click();await until(()=>moves(page)===before+2&&columns(page).length&&!page.$('new-game').disabled,'a reply to the move');}

test('a new guest can move at once: one unranked match, no provider call until they move, and a reload rejoins it',async t=>{
  const v=await visitor(t),page=await v.open();await playable(page);
  assert.equal(v.starts().length,1);assert.equal(v.starts()[0].body.ranked,false);assert.equal(v.provider,0,'opening the page never calls Jev');
  assert.equal(page.$('notice').hidden,true);assert.equal(page.text('opponent-name'),'Jev');
  await dropsOne(page);
  const again=await v.open();await playable(again);assert.equal(moves(again),2);assert.equal((await v.matches()).length,1);
});
test('a guest over the daily match limit gets labeled local practice, not a dead board',async t=>{
  const v=await visitor(t,{GUEST_DAILY_MATCH_LIMIT:'1'});await playable(await v.open());v.cookie='';
  const page=await v.open();await playable(page);
  assert.equal(page.text('verification-badge'),'LOCAL PRACTICE');assert.equal(page.text('opponent-subtitle'),'Not Jev');
  assert.match(page.text('notice'),/usage limit was reached.*local practice, not Jev/);assert.equal(page.$('mode').value,'jev','the next New game still asks for Jev');
  await dropsOne(page);assert.equal(v.provider,0);
  const again=await v.open();await playable(again);assert.equal(moves(again),2,'the practice game resumes');
});
test('a start whose answer was lost rejoins the match it created',async t=>{
  const v=await visitor(t);v.intercept=async(path,init)=>{if(path!=='/api/matches')return null;v.intercept=null;await v.serve(path,init);throw new TypeError('Failed to fetch');};
  const page=await v.open();await playable(page);
  assert.equal(page.text('verification-badge'),'SERVER PRACTICE');assert.equal((await v.matches()).length,1);await dropsOne(page);
});
test('a start with an unknown outcome that cannot be checked is left alone',async t=>{
  const v=await visitor(t);let down=false;v.intercept=async path=>{if(path==='/api/matches')down=true;if(down)throw new TypeError('Failed to fetch');};
  const page=await v.open();await until(()=>down&&!page.$('notice').hidden&&!page.$('new-game').disabled,'the failure to be shown');await new Promise(r=>setTimeout(r,50));
  assert.equal(page.text('turn-label'),'Ready to play');assert.equal(v.localStorage.getItem('c4-local-history'),null);
});
test('a saved server match that cannot be read is not replaced by a new one',async t=>{
  const v=await visitor(t);await playable(await v.open());const [{path}]=v.starts();assert.ok(path);
  v.intercept=url=>/^\/api\/matches\/[^/]+$/.test(url)?Response.json({error:'INTERNAL_ERROR'},{status:500}):null;
  const page=await v.open();await until(()=>/still on the server/.test(page.text('notice')),'the explanation');
  assert.equal(v.starts().length,1);v.intercept=null;await playable(await v.open());assert.equal((await v.matches()).length,1);
});
test('a failed identity check starts local practice and keeps saying why',async t=>{
  const v=await visitor(t);v.intercept=()=>Response.json({error:'UNAVAILABLE'},{status:503});
  const page=await v.open();await playable(page);assert.equal(page.text('verification-badge'),'LOCAL PRACTICE');assert.match(page.text('notice'),/Local practice is available/);await dropsOne(page);
});
test('a match that passed its deadline while the player was away is followed by a new one',async t=>{
  const v=await visitor(t);await playable(await v.open());v.env.advance(86400001);
  const page=await v.open();await playable(page);
  assert.deepEqual((await v.matches()).map(m=>m.status),['adjudicated','active']);assert.match(page.text('notice'),/24-hour deadline/);
});
test('local practice that continues an interrupted match survives a reload',async t=>{
  const v=await visitor(t,{FETCH:async()=>new Response('',{status:401})}),page=await v.open();await playable(page);
  columns(page)[3].click();await until(()=>!page.$('continue-local').hidden,'the interruption');
  page.$('continue-local').click();await until(()=>moves(page)===2&&columns(page).length,'the local reply');await dropsOne(page);
  const again=await v.open();await playable(again);assert.equal(moves(again),4);assert.equal(again.text('verification-badge'),'LOCAL PRACTICE');
});
test('opened outside Discord with a frame id, sign-in gives up instead of waiting for ever, and a late answer does nothing',async()=>{
  let late;globalThis.sdkReady=new Promise(resolve=>{late=resolve;});let authorized=0;globalThis.sdkAuthorize=()=>{authorized++;};
  const stub='data:text/javascript,export class DiscordSDK{ready(){return globalThis.sdkReady}commands={authorize:globalThis.sdkAuthorize}}';
  const source=(await readFile(new URL('../public/activity.js',import.meta.url),'utf8')).replace('/vendor/discord-embedded-app-sdk.js',stub);
  const {signInWithDiscord}=await import('data:text/javascript,'+encodeURIComponent(source));
  await assert.rejects(signInWithDiscord(async()=>({data:{clientId:'1'},clientId:'1'}),20),/did not answer/);
  late();await new Promise(r=>setTimeout(r,20));assert.equal(authorized,0);
});
