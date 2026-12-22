/** Read-only reports. Own reads need the match owner. Community reads use only what the leaderboard already publishes:
 *  verified ranked results as public player id, display name and counts. A community answer never holds a match id, a
 *  move, a turn time or another player's decision records. */
import {rows,one} from './db.js';
import {contextFor} from './auth.js';
import {opponentFor} from './matches.js';
import {assert,now} from './util.js';
import {qualitySummary,slipOf} from '../public/jevlog.js';
export const REPORT_LIMIT=200,MINIMUM_PLAYERS=3;
const DAY=86400000,WEEK=7*DAY,FINISHED="status IN ('completed','adjudicated')",ENDED="status IN ('completed','adjudicated','interrupted')";
const FACTOR_NAMES=['position','attack','safety','support','initiative'];
const choice=(url,name,allowed)=>{const v=url.searchParams.get(name)||null;assert(v===null||allowed.includes(v),400,'INVALID_REPORT_FILTER');return v;};
const integer=(url,name,fallback,max)=>{const raw=url.searchParams.get(name),v=raw===null||raw===''?fallback:Number(raw);assert(Number.isSafeInteger(v)&&v>=0&&v<=max,400,'INVALID_REPORT_FILTER');return v;};
const and=list=>list.length?` AND ${list.join(' AND ')}`:'';
const owner=session=>session.user_id?{sql:'user_id=?',args:[session.user_id]}:{sql:'guest_session=?',args:[session.token_hash]};
async function currentBuilds(env) {return (await Promise.all(['easy','normal','hard','jev'].map(d=>opponentFor(env,d).then(o=>o.opponentVersion,()=>null)))).filter(Boolean);}
/** Column filters shared by every report; applied in SQL, so before any row limit. */
async function filters(env,url,{clock='finished_at',own=false,build='all'}={}) {
  const difficulty=choice(url,'difficulty',['easy','normal','hard','jev']),side=choice(url,'side',['1','2']),days=integer(url,'days',0,365),config=url.searchParams.get('config')||build,sql=[],args=[],buildSql=[],buildArgs=[];
  assert([0,1,7,30,90,365].includes(days)&&(['all','current'].includes(config)||/^[a-f0-9]{20}$/.test(config)),400,'INVALID_REPORT_FILTER');
  if(difficulty){sql.push('difficulty=?');args.push(difficulty);}if(side){sql.push('human_disc=?');args.push(Number(side));}if(days){sql.push(`${clock}>=?`);args.push(now(env)-days*DAY);}
  if(own){
    const outcome=choice(url,'outcome',['win','draw','loss','interrupted','active']),ranked=choice(url,'ranked',['yes','no']);
    if(outcome==='interrupted')sql.push("status='interrupted'");else if(outcome==='active')sql.push("status IN ('active','thinking')");else if(outcome){sql.push(`${FINISHED} AND result=?`);args.push(outcome);}
    if(ranked)sql.push(`eligible=${ranked==='yes'?1:0}`);
  }
  if(config!=='all'){const list=config==='current'?await currentBuilds(env):[config];buildSql.push(`opponent_version IN (${list.map(()=>'?').join(',')||'NULL'})`);buildArgs.push(...list);}
  return {sql,args,buildSql,buildArgs,days,config};
}
const TALLY="COUNT(*) games,SUM(result='win') wins,SUM(result='draw') draws,SUM(result='loss') losses,SUM(status='adjudicated') forfeits";
const BUILDS="opponent_version build,difficulty,json_extract(snapshot,'$.manifest.model') modelId,json_extract(snapshot,'$.manifest.appVersion') appVersion,COUNT(*) games,MIN(finished_at) firstAt,MAX(finished_at) lastAt";
const outcomes=r=>{const games=r.games??0,wins=r.wins??0,draws=r.draws??0;return {games,wins,draws,losses:r.losses??0,forfeits:r.forfeits??0,resultRate:games?(wins+.5*draws)/games:null};};
const bucketOf=days=>days&&days<=31?{size:DAY,shift:0}:{size:WEEK,shift:3*DAY}; // Weeks start on Monday, UTC.
async function trendOf(env,where,args,days) {
  const {size,shift}=bucketOf(days),found=await rows(env,`SELECT ((finished_at+${shift})/${size})*${size}-${shift} start,${TALLY} FROM matches WHERE ${where} GROUP BY 1 ORDER BY 1 DESC LIMIT 60`,...args);
  return {bucketMs:size,points:found.reverse().map(r=>({start:r.start,...outcomes(r)}))};
}
/** One small record per opponent turn of the newest matching matches, read inside the database from stored events. */
async function decisionRows(env,where,args,identify=false) {
  const picked=`SELECT id,difficulty,human_disc,opponent_version,result,status,finished_at FROM matches WHERE ${ENDED} AND ${where} ORDER BY finished_at DESC,id DESC LIMIT ${REPORT_LIMIT}`;
  const paths=['ply','column','actor','decision.source','decision.latencyMs','decision.utilityGap','decision.attempts','errorCode','attempts','latencyMs',...FACTOR_NAMES.map(f=>`decision.factors.${f}.confidence`),'metrics.missedImmediateWin','metrics.immediateWinAvailable','metrics.avoidableImmediateLoss','metrics.opponentThreatsBefore','metrics.safeAlternatives'];
  const found=await rows(env,`WITH picked AS (${picked}) SELECT picked.*,e.event_type,json_extract(e.body,${paths.map(p=>`'$.payload.${p}'`).join(',')}) fields FROM picked JOIN events e ON e.match_id=picked.id AND e.event_type IN ('decision.completed','decision.failed','move.accepted') ORDER BY picked.finished_at DESC,picked.id DESC,e.seq`,...args);
  const turns=new Map();
  for(const r of found){
    const f=JSON.parse(r.fields),[ply,column,actor,source,latencyMs,utilityGap,attempts,errorCode,failedAttempts,failedLatency]=f,confidences=f.slice(10,15).filter(x=>typeof x==='number'),[missed,winOpportunity,avoidable,threats,safe]=f.slice(15);
    if(r.event_type==='move.accepted'&&actor!=='jev')continue;
    const key=`${r.id}:${ply}`,turn=turns.get(key)??{...(identify?{matchId:r.id}:{}),ply,difficulty:r.difficulty,humanDisc:r.human_disc,build:r.opponent_version,outcome:r.result,status:r.status,finishedAt:r.finished_at,column:null,source:'unknown',latencyMs:null,utilityGap:null,confidence:null,failure:null,attempts:0,attemptResults:[],sound:null,slip:null,winOpportunity:null,avoidableLoss:null,threatened:null};
    if(r.event_type==='move.accepted')Object.assign(turn,{column,...slipOf(missed===null?null:{missedImmediateWin:missed,avoidableImmediateLoss:avoidable}),winOpportunity,avoidableLoss:avoidable,threatened:Array.isArray(threats)&&Array.isArray(safe)?threats.length>0&&safe.length>0:null});
    else{const tries=(r.event_type==='decision.failed'?failedAttempts:attempts)??[];Object.assign(turn,{source:r.event_type==='decision.failed'?'failed':source??'unknown',latencyMs:latencyMs??failedLatency,utilityGap,confidence:confidences.length?confidences.reduce((a,b)=>a+b,0)/confidences.length:null,failure:errorCode,attempts:tries.length,attemptResults:tries.map(a=>a.errorCode??'valid')});}
    turns.set(key,turn);
  }
  return [...turns.values()];
}
export async function reportRecord(env,session,url) {
  const own=owner(session),f=await filters(env,url,{own:true}),where=`${own.sql}${and([...f.sql,...f.buildSql])}`,args=[...own.args,...f.args,...f.buildArgs],current=await currentBuilds(env);
  const totals=await one(env,`SELECT ${TALLY},SUM(eligible=1) ranked,COUNT(DISTINCT opponent_version) builds FROM matches WHERE ${FINISHED} AND ${where}`,...args),interrupted=(await one(env,`SELECT COUNT(*) n FROM matches WHERE status='interrupted' AND ${where}`,...args)).n;
  let currentStreak=0,bestStreak=0;for(const r of await rows(env,`SELECT result FROM matches WHERE ${FINISHED} AND ${where} ORDER BY finished_at,id`,...args)){currentStreak=r.result==='win'?currentStreak+1:0;bestStreak=Math.max(bestStreak,currentStreak);}
  const builds=await rows(env,`SELECT ${BUILDS} FROM matches WHERE ${ENDED} AND ${own.sql} GROUP BY opponent_version ORDER BY MAX(finished_at) DESC LIMIT 100`,...own.args);
  return {totals:{...outcomes(totals),ranked:totals.ranked??0,interrupted,builds:totals.builds,currentStreak,bestStreak},trend:await trendOf(env,`${FINISHED} AND ${where}`,args,f.days),quality:qualitySummary(await decisionRows(env,where,args)),
    builds:builds.map(b=>({...b,current:current.includes(b.build)})),newestLimit:REPORT_LIMIT,truncated:totals.games+interrupted>REPORT_LIMIT,asOf:now(env)};
}
export async function reportMatches(env,session,url) {
  const own=owner(session),f=await filters(env,url,{own:true,clock:'started_at'}),limit=Math.max(1,integer(url,'limit',25,50)),beforeTime=integer(url,'beforeTime',Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER),beforeId=url.searchParams.get('beforeId')??'~';
  assert(beforeId.length<=80,400,'INVALID_CURSOR');
  const where=`${own.sql}${and([...f.sql,...f.buildSql])}`,args=[...own.args,...f.args,...f.buildArgs];
  const total=(await one(env,`SELECT COUNT(*) n FROM matches WHERE ${where}`,...args)).n;
  const found=await rows(env,`SELECT id,started_at startedAt,finished_at finishedAt,status,result,difficulty,human_disc humanDisc,opponent_version build,ranked,eligible,json_array_length(snapshot,'$.actions') moves,json_extract(snapshot,'$.adjudication') ending,
    (SELECT COUNT(*) FROM events e WHERE e.match_id=matches.id AND e.event_type='decision.completed' AND json_extract(e.body,'$.payload.decision.source')='model') jevDecisions,
    (SELECT COUNT(*) FROM events e WHERE e.match_id=matches.id AND e.event_type='decision.completed' AND json_extract(e.body,'$.payload.decision.source')='tactical') tactical,
    (SELECT COUNT(*) FROM events e WHERE e.match_id=matches.id AND e.event_type='decision.failed') failed,
    json_extract(snapshot,'$.diagnosticEvidence') evidence FROM matches WHERE ${where} AND (started_at<? OR (started_at=? AND id<?)) ORDER BY started_at DESC,id DESC LIMIT ?`,...args,beforeTime,beforeTime,beforeId,limit+1);
  const page=found.slice(0,limit),last=page.at(-1);
  return {total,next:found.length>limit?{beforeTime:last.startedAt,beforeId:last.id}:null,matches:page.map(m=>({...m,ranked:m.ranked===1,eligible:m.eligible===1}))};
}
export async function reportDecisions(env,session,url) {
  const own=owner(session),f=await filters(env,url,{own:true}),source=choice(url,'source',['model','tactical','failed']),quality=choice(url,'quality',['slip','sound','missed_win','allowed_win','close','jev_lost']),minimum=integer(url,'confidence',0,100)/100,offset=integer(url,'offset',0,100000),limit=Math.max(1,integer(url,'limit',50,2000));
  const pool=await decisionRows(env,`${own.sql}${and([...f.sql,...f.buildSql])}`,[...own.args,...f.args,...f.buildArgs],true);
  const keep={slip:r=>r.sound===false,sound:r=>r.sound===true,missed_win:r=>r.slip==='missed_win',allowed_win:r=>r.slip==='allowed_win',close:r=>typeof r.utilityGap==='number'&&r.utilityGap<.05,jev_lost:r=>r.outcome==='win'};
  const list=pool.filter(r=>(!source||r.source===source)&&(!minimum||typeof r.confidence==='number'&&r.confidence>=minimum)&&(!quality||keep[quality](r)));
  return {total:list.length,of:pool.length,newestMatchLimit:REPORT_LIMIT,next:list.length>offset+limit?{offset:offset+limit}:null,decisions:list.slice(offset,offset+limit)};
}
export async function community(env,session,url) {
  const scope=choice(url,'scope',['world','server','channel'])??'world',player=url.searchParams.get('player')||null,offset=integer(url,'offset',0,100000),limit=50;
  assert(player===null||/^[a-f0-9-]{36}$/.test(player),400,'INVALID_REPORT_FILTER');
  const context=scope==='world'?null:await contextFor(env,session,url.searchParams.get('contextId')),f=await filters(env,url,{build:'current'}),current=await currentBuilds(env);
  const visible=`eligible=1 AND ${FINISHED} AND user_id IS NOT NULL${context?` AND ${scope==='server'?'guild_id':'channel_id'}=?`:''}`,visibleArgs=context?[scope==='server'?context.guild_id:context.channel_id]:[];
  const base=`${visible}${and(f.sql)}`,baseArgs=[...visibleArgs,...f.args],group=`${base}${and(f.buildSql)}`,groupArgs=[...baseArgs,...f.buildArgs],only=player?' AND user_id=?':'',onlyArgs=player?[player]:[];
  let identity=null;
  if(player){identity=await one(env,`SELECT id playerId,display_name displayName FROM users WHERE id=? AND EXISTS (SELECT 1 FROM matches WHERE ${visible} AND user_id=users.id)`,player,...visibleArgs);assert(identity,404,'PLAYER_NOT_IN_SCOPE');}
  const totals=await one(env,`SELECT ${TALLY},COUNT(DISTINCT user_id) players,COUNT(DISTINCT opponent_version) builds FROM matches WHERE ${group}${only}`,...groupArgs,...onlyArgs),trend=await trendOf(env,`${group}${only}`,[...groupArgs,...onlyArgs],f.days);
  const cells=await rows(env,`SELECT difficulty,human_disc humanDisc,opponent_version build,${TALLY} FROM matches WHERE ${group}${only} GROUP BY difficulty,human_disc,opponent_version ORDER BY games DESC LIMIT 200`,...groupArgs,...onlyArgs);
  const builds=await rows(env,`SELECT ${BUILDS} FROM matches WHERE ${base}${only} GROUP BY opponent_version ORDER BY MAX(finished_at) DESC LIMIT 100`,...baseArgs,...onlyArgs);
  let players=null,next=null,jev=null;
  if(!player){
    const found=await rows(env,`SELECT t.*,users.display_name FROM (SELECT user_id,${TALLY},COUNT(DISTINCT opponent_version) builds FROM matches WHERE ${group} GROUP BY user_id) t JOIN users ON users.id=t.user_id ORDER BY t.games DESC,t.user_id LIMIT ? OFFSET ?`,...groupArgs,limit+1,offset);
    players=found.slice(0,limit).map(r=>({playerId:r.user_id,displayName:r.display_name,...outcomes(r),builds:r.builds}));if(found.length>limit)next={offset:offset+limit};
    // Below three players a pool of Jev's play could describe one person's games, so it is withheld.
    jev=totals.players>=MINIMUM_PLAYERS?{withheld:false,players:totals.players,matchesIncluded:Math.min(totals.games,REPORT_LIMIT),newestLimit:REPORT_LIMIT,quality:qualitySummary(await decisionRows(env,group,groupArgs))}:{withheld:true,players:totals.players,minimumPlayers:MINIMUM_PLAYERS};
  }
  return {scope,config:f.config,mixedBuilds:totals.builds>1,player:identity?{...identity}:null,asOf:now(env),totals:{...outcomes(totals),players:totals.players,builds:totals.builds},trend,cells:cells.map(c=>({difficulty:c.difficulty,humanDisc:c.humanDisc,build:c.build,...outcomes(c)})),builds:builds.map(b=>({...b,current:current.includes(b.build)})),players,next,jev};
}
