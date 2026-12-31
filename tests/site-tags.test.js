// The Google Tag Manager loader (public/site-tags.js) and the events (public/track.js), offline: nothing here contacts Google.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {environment} from './helpers.js';
import {openPage,closePage,memoryStorage,until} from './page-dom.js';
import worker from '../server/worker.js';
const read=name=>readFile(new URL('../public/'+name,import.meta.url),'utf8');
const loader=await read('site-tags.js'),html=await read('index.html'),script=new URL('../public/app.js',import.meta.url).href;
const LIVE='https://connect-four.jevplay.games/';
function load(href,referrer='') {
  const scripts=[],window={};
  vm.runInNewContext(loader,{window,location:{href},document:{referrer,createElement:()=>({}),head:{append:s=>scripts.push(s.src)}},URL,URLSearchParams,Date});
  // Array.from: the loader pushes the arguments object, as gtag.js requires.
  return {scripts,layer:window.dataLayer&&JSON.parse(JSON.stringify(window.dataLayer.map(e=>e.length===undefined?e:Array.from(e))))};
}

test('the loader is in the head before every module and is the only place with the container id',async()=>{
  assert.ok(html.indexOf('<script src="/site-tags.js"></script>')>0&&html.indexOf('/site-tags.js')<html.indexOf('type="module"'));
  assert.equal(html.match(/GTM-|googletagmanager/g),null,'no inline snippet and no noscript frame');
  assert.equal(loader.match(/GTM-[A-Z0-9]+/g).length,1);
  for(const file of ['app.js','reports.js','track.js'])assert.doesNotMatch(await read(file),/GTM-/);
});
test('the loader runs on the live host only, and never for a Discord Activity',()=>{
  for(const href of ['http://localhost:8787/','https://choice-four.jevplay.games/','https://jevplay.games/','https://connect-four.jevplay.games.evil.example/','https://123.discordsays.com/?frame_id=1',LIVE+'?frame_id=1&instance_id=2'])
    assert.deepEqual(load(href),{scripts:[],layer:undefined},href);
  assert.deepEqual(load(LIVE).scripts,['https://www.googletagmanager.com/gtm.js?id=GTM-PK3C7KPB']);
});
test('consent defaults come first, then the cleaned address, then the container',()=>{
  const {layer}=load(LIVE+'?utm_source=x&auth=denied&code=SECRET&utm_campaign=y#launch=SECRET','https://ref.example/private?q=SECRET');
  assert.deepEqual(layer.map(e=>Array.isArray(e)?e.slice(0,2).map(v=>typeof v==='string'?v:'values').join(' '):Object.keys(e).join(' ')),
    ['consent default','consent default','set values','page_location page_referrer','gtm.start event']);
  for(const [,,values] of layer.slice(0,2))for(const ad of ['ad_storage','ad_user_data','ad_personalization'])assert.equal(values[ad],'denied');
  assert.equal(layer[0][2].analytics_storage,'granted');assert.equal(layer[0][2].region,undefined);
  assert.equal(layer[1][2].analytics_storage,'denied');assert.equal(new Set(layer[1][2].region).size,32);
  for(const code of ['DE','FR','IS','LI','NO','GB','CH'])assert.ok(layer[1][2].region.includes(code),code);
  const page={page_location:LIVE+'?utm_source=x&utm_campaign=y',page_referrer:'https://ref.example'};
  assert.deepEqual(layer[2],['set',page]);assert.deepEqual(layer[3],page);assert.doesNotMatch(JSON.stringify(layer),/SECRET|private/);
});
test('the referrer keeps its path only for this site',()=>{
  assert.equal(load(LIVE,LIVE+'x?code=1#y').layer[3].page_referrer,LIVE+'x');
  assert.equal(load(LIVE,'https://jevplay.games/a?b=1').layer[3].page_referrer,'https://jevplay.games');
  assert.equal(load(LIVE).layer[3].page_referrer,'');
});
test('only pages outside Discord may load Google, and nothing inline is allowed',async()=>{
  const env=environment(),csp=async path=>(await worker.fetch(new Request(env.APP_ORIGIN+path),env,{})).headers.get('content-security-policy');
  const page=await csp('/');
  assert.match(page,/script-src 'self' https:\/\/www\.googletagmanager\.com;/);
  assert.match(page,/img-src 'self' data: https:\/\/www\.googletagmanager\.com https:\/\/\*\.google-analytics\.com;/);
  assert.match(page,/connect-src 'self' https:\/\/www\.googletagmanager\.com https:\/\/\*\.google-analytics\.com;/);
  assert.doesNotMatch(page,/unsafe/);
  assert.doesNotMatch(await csp('/?frame_id=1'),/google/);assert.doesNotMatch(await csp('/api/health'),/google/);env.DB.close();
});

// ---- Events: the real page against the real Worker handler, with the provider stubbed. ----
const KEYS=['event','game_name','opponent','difficulty','ranked','result','method','content_type','content_id','export_format'];
const used=e=>Object.fromEntries(Object.entries(e).filter(([,v])=>v!==undefined));
async function player(t,extra={},{tags=true}={}) {
  const env=environment(extra),v={env,cookie:'',events:[],intercept:null,localStorage:memoryStorage()};
  t.after(()=>{closePage();delete globalThis.dataLayer;delete URL.createObjectURL;env.DB.close();});
  URL.createObjectURL=()=>'blob:test';
  const serve=async(path,init)=>{
    const forced=await v.intercept?.(path,init);if(forced)return forced;
    const tasks=[],response=await worker.fetch(new Request(env.APP_ORIGIN+path,{method:init.method,body:init.body,headers:{...init.headers,cookie:v.cookie,...(init.method==='GET'||!init.method?{}:{origin:env.APP_ORIGIN})}}),env,{waitUntil:p=>tasks.push(p)});
    await Promise.all(tasks);const set=response.headers.get('set-cookie');if(set)v.cookie=set.split(';')[0];return response;
  };
  v.serve=serve;
  v.open=async(options={})=>{if(tags)globalThis.dataLayer=v.events;return openPage({html,script,origin:env.APP_ORIGIN,fetch:serve,localStorage:v.localStorage,workers:url=>new URL('../public'+url,import.meta.url).href,...options});};
  v.take=()=>{const all=v.events.splice(0);for(const e of all)assert.deepEqual(Object.keys(e),KEYS,'every push sets every key');return all.map(used);};
  return v;
}
const columns=page=>page.$('column-controls').children.filter(b=>!b.disabled);
const moves=page=>Number(page.text('move-count'));
const ready=page=>until(()=>!page.$('new-game').disabled&&page.text('turn-label')==='Your turn'&&columns(page).length,'a playable board');
const settled=page=>until(()=>!page.$('new-game').disabled&&page.text('turn-label')!=='Local opponent evaluating…'&&page.text('turn-label')!=='Opponent’s turn','the reply');
async function playOut(page){while(page.text('turn-label')==='Your turn'){const before=moves(page);columns(page)[0].click();await until(()=>moves(page)>before,'the move');await settled(page);}}
const ended={'You win':'win','Opponent wins':'loss',Draw:'draw'};
const JEV={game_name:'connect-four',opponent:'jev',difficulty:'jev',ranked:false};

test('a server match reports one start at the first confirmed move and one finish, and a reload repeats neither',async t=>{
  const v=await player(t);let page=await v.open();await ready(page);
  assert.deepEqual(v.take(),[],'opening the page starts a match but no player has played');
  columns(page)[0].click();assert.deepEqual(v.take(),[],'an unconfirmed move reports nothing');await until(()=>moves(page)===2,'the reply');await settled(page);
  assert.deepEqual(v.take(),[{event:'game_start',...JEV}]);
  page=await v.open();await ready(page);assert.equal(moves(page),2);assert.deepEqual(v.take(),[],'a resumed match does not start again');
  await playOut(page);const result=ended[page.text('turn-label')];assert.ok(result);
  assert.deepEqual(v.take(),[{event:'game_finish',...JEV,result}]);
  page.$('resume').click();page=await v.open();await ready(page);assert.deepEqual(v.take(),[],'a finished match does not finish again');
});
test('a refused move reports nothing, and one that was accepted unseen is reported after Resume',async t=>{
  const v=await player(t),page=await v.open();await ready(page);
  v.intercept=path=>/commands$/.test(path)?Response.json({error:'UNAVAILABLE'},{status:503}):null;
  columns(page)[0].click();await until(()=>!page.$('notice').hidden&&!page.$('new-game').disabled,'the failure');assert.deepEqual(v.take(),[]);
  v.intercept=async(path,init)=>{if(!/commands$/.test(path))return null;v.intercept=null;await v.serve(path,init);return Response.json({error:'UNAVAILABLE'},{status:503});};
  columns(page)[0].click();await until(()=>v.intercept===null&&!page.$('new-game').disabled,'the lost answer');assert.deepEqual(v.take(),[]);
  page.$('resume').click();await until(()=>moves(page)===2,'the synchronized board');await settled(page);assert.deepEqual(v.take(),[{event:'game_start',...JEV}]);
});
test('resignation and the deadline have their own results, and a match never played has no finish',async t=>{
  const v=await player(t),page=await v.open();await ready(page);
  page.$('resign').click();await until(()=>page.text('turn-label')==='Match adjudicated','the resignation');await settled(page);assert.deepEqual(v.take(),[]);
  for(const [end,result] of [[()=>page.$('resign').click(),'resigned'],[()=>{v.env.advance(86400001);page.$('resume').click();},'expired']]) {
    page.$('new-game').click();await ready(page);columns(page)[3].click();await until(()=>moves(page)===2,'the reply');await settled(page);assert.equal(v.take()[0].event,'game_start');
    end();await until(()=>page.text('turn-label')==='Match adjudicated','the end');await settled(page);assert.deepEqual(v.take(),[{event:'game_finish',...JEV,result}]);
  }
});
test('local practice reports the local opponent, also when Jev moves first and after a reload',async t=>{
  const v=await player(t,{TYPESAFE_API_KEY:''}),LOCAL={...JEV,opponent:'local'};let page=await v.open();await ready(page);
  page.$('human-disc').value='2';page.$('new-game').click();await until(()=>moves(page)===1,'the opening');await settled(page);assert.deepEqual(v.take(),[],'the opponent’s opening is not a start');
  columns(page)[0].click();await until(()=>moves(page)===3,'the reply');await settled(page);assert.deepEqual(v.take(),[{event:'game_start',...LOCAL}]);
  page=await v.open();await ready(page);await playOut(page);const result=ended[page.text('turn-label')];assert.deepEqual(v.take(),[{event:'game_finish',...LOCAL,result}]);
  page=await v.open();await ready(page);assert.deepEqual(v.take(),[]);
});
test('reports, exports and sign-in: chosen by the player, once, with no value left over and no private data',async t=>{
  const v=await player(t);let page=await v.open();await ready(page);columns(page)[3].click();await until(()=>moves(page)===2,'the reply');await settled(page);v.take();
  const press=selector=>page.document.querySelector(selector).click();
  press('[data-page="reports"]');press('[data-page="reports"]');press('#tab-community');press('#tab-community');
  const report=content_id=>({event:'select_content',game_name:'connect-four',content_type:'report',content_id});
  assert.deepEqual(v.take(),[report('record'),report('community')]);
  page.$('export-events').click();await until(()=>v.events.length,'the export');page.$('export-replay').click();
  assert.deepEqual(v.take(),['ndjson','json'].map(export_format=>({event:'export_data',game_name:'connect-four',export_format})));
  // Discord sign-in: abandoned, then completed.
  const session=memoryStorage(),me=user=>path=>path==='/api/me'?Response.json({user,contexts:[],csrf:'x',activeMatchId:null,jevConfigured:false,discordConfigured:true,isAdmin:false}):null;
  const visit=async(user,button)=>{v.intercept=me(user);page=await v.open();Object.defineProperty(globalThis,'sessionStorage',{value:session,configurable:true,writable:true});await ready(page);if(button)page.$('login').click();};
  await visit(null,true);await visit(null,false);
  assert.deepEqual(v.take(),[],'a sign-in that was abandoned');
});
test('a completed sign-in is reported once',async()=>{
  const {loginStarted,loginSettled}=await import('../public/track.js');
  const before=Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{value:memoryStorage(),configurable:true,writable:true});globalThis.dataLayer=[];
  try{
    loginSettled(true);assert.equal(dataLayer.length,0,'already signed in');
    loginStarted();loginSettled(false);loginSettled(true);assert.equal(dataLayer.length,0,'abandoned');
    loginStarted();loginSettled(true);loginSettled(true);assert.deepEqual(dataLayer.map(used),[{event:'login',game_name:'connect-four',method:'Discord'}]);
  }finally{delete globalThis.dataLayer;if(before)Object.defineProperty(globalThis,'sessionStorage',before);else delete globalThis.sessionStorage;}
});
test('without the loader the page plays and nothing is recorded',async t=>{
  const v=await player(t,{},{tags:false}),page=await v.open();await ready(page);columns(page)[3].click();await until(()=>moves(page)===2,'the reply');
  assert.equal(globalThis.dataLayer,undefined);assert.equal(sessionStorage.getItem('c4-login-started'),null);
});
