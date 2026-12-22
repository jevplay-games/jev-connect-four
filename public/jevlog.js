/** The Jev log: one inspectable record per turn, the figures built from those records, and the Jagged evidence file.
 *  Pure functions, no page and no network. Null always means "not recorded"; nothing here is estimated or filled in.
 *  Four in a row has no exact scores here: a "slip" is an immediate tactical fact (a win not taken, or a win allowed when
 *  a safe move existed), never a claim about best play. */
import {createInitialState,applyAction,getLegalActions,boardRows} from './rules.js';
import {buildCandidates,moveMetrics,profileFor,POLICY_VERSION} from './policy.js';
import {buildRequest} from './questions.js';
import {distribution} from './analytics.js';

const logNumber=x=>typeof x==='number'&&Number.isFinite(x)?x:null,logRate=(n,d)=>d?n/d:null;
const logStable=v=>Array.isArray(v)?`[${v.map(logStable)}]`:v&&typeof v==='object'?`{${Object.keys(v).sort().filter(k=>v[k]!==undefined).map(k=>JSON.stringify(k)+':'+logStable(v[k]))}}`:JSON.stringify(v)??'null';
export const columnName=column=>Number.isInteger(column)?`Column ${column+1}`:'Not recorded';
export const CLOSED=['completed','adjudicated','interrupted'];
export const ATTRIBUTION={
  model:'Jev decided this move, among the columns the tactical safeguards left open.',
  tactical:'The tactical safeguards left one column. The game played it and Jev was not asked.',
  failed:'Jev gave no usable answer. Nobody moved, and the match was interrupted without a result.',
  'local-heuristic':'Local practice. The browser’s own opponent moved and Jev was not involved.',
  human:'The player moved.',unknown:'The source of this move was not recorded.'
};
/** The two immediate facts a move can get wrong, from the stored or recomputed move metrics. */
export function slipOf(metrics) {
  if(!metrics)return {sound:null,slip:null};
  const slip=metrics.missedImmediateWin?'missed_win':metrics.avoidableImmediateLoss?'allowed_win':null;return {sound:slip===null,slip};
}
export const canFlag=turn=>turn.source==='model'&&turn.closed&&turn.column!==null;

export function turnLog(exported) {
  const {match,events=[]}=exported,moves=new Map(),prepared=new Map(),done=new Map(),closed=CLOSED.includes(match.status),local=String(match.id).startsWith('local-');
  for(const {type,utcMs,payload:p} of events){
    if(type==='move.accepted')moves.set(p.ply,{...p,utcMs});else if(type==='decision.prepared')prepared.set(p.ply,{...p,utcMs});else if(type==='decision.completed'||type==='decision.failed')done.set(p.ply,{...p,failed:type==='decision.failed',utcMs});
  }
  const failed=[...done.values()].find(d=>d.failed&&d.ply===match.actions.length+1),turns=[];let state=createInitialState();
  for(const column of [...match.actions,...(failed?[null]:[])]){
    const ply=turns.length+1,human=state.toMove===match.humanDisc,move=moves.get(ply),plan=prepared.get(ply)?.plan??null,end=done.get(ply)??null,d=end?.decision??null,after=column===null?state:applyAction(state,{type:'drop',column});
    const source=human?'human':end?.failed?'failed':d?.source==='model'||d?.source==='tactical'?d.source:local||d?.source?.startsWith('local')?'local-heuristic':'unknown',metrics=column===null?null:move?.metrics??moveMetrics(state,after,column),ranked=d?.ranked??[];
    const listed=plan?.candidates??d?.candidates??null,order=listed?listed.map(c=>c.column):getLegalActions(state).map(a=>a.column),asked=source==='model'||source==='failed'?plan?.request??null:null;
    const turn={ply,actor:human?'human':'jev',source,closed,local,column,row:column===null?null:after.lastMove.row,attribution:ATTRIBUTION[source],difficulty:match.difficulty,
      before:state.board,after:after.board,toMove:state.toMove,jevDisc:3-match.humanDisc,
      candidateOrder:listed?'as_built':'rules',
      candidates:order.map((c,i)=>{const x=listed?.[i],r=ranked.find(y=>y.column===c);return {order:i+1,column:c,offered:x?x.eligible:null,excludedReason:x?.excludedReason??null,bounds:x?.search?.bounds??null,winsNow:x?.winsImmediately??null,replies:x?.humanWinningReplies?.length??null,utility:logNumber(r?.utility),factors:r?.factors??null,played:c===column};}),
      request:asked,requestHash:asked?plan.requestHash??null:null,requestBytes:asked?logNumber(plan.requestBytes):null,modelRequested:asked?.model??null,modelReported:d?.model??null,
      questions:asked?Object.entries(asked.questions).map(([id,q])=>({id,type:q.type,instructions:q.instructions,criteria:q.criteria,answer:d?.response?.answers?.[id]??null})):null,
      proposal:source==='model'&&ranked.length?ranked[0].column:null,utilityGap:logNumber(d?.utilityGap),
      confidence:source==='model'&&ranked.length?logNumber(distribution(Object.values(ranked[0].factors).map(f=>f.confidence)).mean):null,
      selectionRule:source==='model'?'Highest weighted sum of Jev’s factor scores. Ties go to the column nearest the center.':null,
      usage:d?.usage??null,attempts:d?.attempts??end?.attempts??null,latencyMs:logNumber(d?.latencyMs??end?.latencyMs),prepareMs:logNumber(plan?.prepareMs??d?.prepareMs),dwellMs:logNumber(move?.turnElapsedMs),at:move?.utcMs??end?.utcMs??null,failure:end?.failed?end.errorCode??'unknown':null,
      metrics,metricsStored:Boolean(move?.metrics),...slipOf(metrics)};
    turn.missing=logMissing(turn,match,end);turns.push(turn);state=after;
  }
  return turns;
}
function logMissing(turn,match,end) {
  const out=[];
  if(turn.actor==='human')return turn.dwellMs===null?['Time taken']:[];
  if(match.diagnosticEvidence==='pruned')out.push('Decision evidence: removed after the storage period, moves and result are kept');
  if(turn.source==='model'){
    if(!turn.request)out.push('The request sent to Jev');if(!turn.usage)out.push('Token usage');if(!turn.attempts)out.push('The attempt log');if(turn.confidence===null)out.push('Jev’s confidence');
    out.push('Jev’s reasoning: the model returns scores and probabilities only');
  }
  if(turn.source==='failed')out.push('Jev’s answer: none was usable, and rejected answers are not stored');
  if(turn.source==='unknown'||!end)out.push('Who chose this move and how');
  if(turn.latencyMs===null)out.push('Decision time');
  out.push('Exact best play: this game computes immediate tactics only');
  return out;
}

// ---- Figures. Every rate carries the count it was computed from. ----
export function qualitySummary(rows) {
  const model=rows.filter(r=>r.source==='model'),count=(list,test)=>list.filter(test).length;
  const measure=list=>({n:list.length,sound:count(list,r=>r.sound===true),soundRate:logRate(count(list,r=>r.sound===true),count(list,r=>typeof r.sound==='boolean')),inLosses:count(list,r=>r.outcome==='win'),p50LatencyMs:distribution(list.map(r=>r.latencyMs)).p50});
  const group=(list,key)=>Object.fromEntries([...new Set(list.map(key))].sort((a,b)=>a>b?1:-1).map(k=>[k,measure(list.filter(r=>key(r)===k))])),tally=values=>values.reduce((o,v)=>({...o,[v]:(o[v]??0)+1}),{});
  return {turns:rows.length,jev:measure(model),tactical:count(rows,r=>r.source==='tactical'),failed:count(rows,r=>r.source==='failed'),unknown:count(rows,r=>r.source==='unknown'),
    missedWins:{n:count(model,r=>r.slip==='missed_win'),of:count(model,r=>r.winOpportunity===true)},allowedWins:{n:count(model,r=>r.avoidableLoss===true),of:count(model,r=>typeof r.avoidableLoss==='boolean')},blocks:{n:count(model,r=>r.threatened===true&&r.avoidableLoss!==true),of:count(model,r=>r.threatened===true)},
    confidence:distribution(model.map(r=>r.confidence)),utilityGap:distribution(model.map(r=>r.utilityGap)),latencyMs:distribution(model.map(r=>r.latencyMs)),
    confidenceBands:[[0,.5],[.5,.7],[.7,.9],[.9,1.0001]].map(([lower,upper])=>({lower,upper:Math.min(1,upper),...measure(model.filter(r=>typeof r.confidence==='number'&&r.confidence>=lower&&r.confidence<upper))})),withoutConfidence:count(model,r=>typeof r.confidence!=='number'),
    attempts:rows.reduce((a,r)=>a+r.attempts,0),retries:rows.reduce((a,r)=>a+Math.max(0,r.attempts-1),0),attemptResults:tally(rows.flatMap(r=>r.attemptResults)),failures:tally(rows.filter(r=>r.source==='failed').map(r=>r.failure??'unknown')),
    byProfile:group(model,r=>r.difficulty),byStage:group(model,r=>r.ply<=12?'1 to 12':r.ply<=24?'13 to 24':'25 to 42'),byColumn:group(model.filter(r=>r.column!==null),r=>r.column),byBuild:group(model,r=>r.build)};
}

// ---- Jagged evidence ----
export const REASON_LIMIT=600;
const PRIVATE_DETAILS=[
  ['web address',/\b(?:https?:\/\/|www\.)\S+|\b(?:discord\.gg|discord(?:app)?\.com)\/\S*/gi],
  ['email address',/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g],
  ['Discord mention',/<(?:@[!&]?|#|a?:\w+:)\d+>/g],
  ['token or key',/\bBearer\s+\S+|\b(?:sk|pk|key|token|ts|ghp|gho|xox[a-z])[-_][\w-]{8,}|\beyJ[\w-]+(?:\.[\w-]+)*|\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{24,}\b/gi],
  ['long number',/\+?\d(?:[\s().-]?\d){8,}/g],
  ['network address',/\b\d{1,3}(?:\.\d{1,3}){3}\b/g],
  ['user handle',/(?<![\w])@[\w.]{2,}|\b[\w.]{2,32}#\d{4}\b/g]
];
/** Removes details that can identify somebody. It cannot recognise a name it was not told about, so the page still asks. */
export function cleanReason(text,known=[]) {
  let clean=String(text??'').normalize('NFKC').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g,'').slice(0,REASON_LIMIT);const removed=[];
  const take=(kind,pattern)=>{clean=clean.replace(pattern,()=>{removed.push(kind);return '[removed]';});};
  for(const value of [...new Set(known.filter(v=>typeof v==='string').map(v=>v.normalize('NFKC').trim()).filter(v=>v.length>1))].sort((a,b)=>b.length-a.length))take('account detail',new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),'gi'));
  for(const [kind,pattern] of PRIVATE_DETAILS)take(kind,pattern);
  return {clean:clean.trim(),removed:[...new Set(removed)]};
}
const matching=(value,pattern)=>typeof value==='string'&&pattern.test(value)?value:null;
/** Builds the file field by field. Question text and candidates come from the game's own policy, rebuilt from the board and
 *  compared with the stored request, so no stored string is ever copied through. Throws when a turn is not Jev's. */
export function buildJagged(exported,ply,{expectedColumn,reason,known=[],now=new Date()}={}) {
  const {match}=exported,turns=turnLog(exported),turn=turns[ply-1];
  if(!turn||!canFlag(turn)||!turn.request)throw new Error('Only a finished match’s recorded Jev decision can be reported.');
  if(!turn.candidates.some(c=>c.column===expectedColumn)||expectedColumn===turn.column)throw new Error('Choose a different legal column as the better one.');
  const {clean,removed}=cleanReason(reason,known);if(!clean||clean.replaceAll('[removed]','').trim()==='')throw new Error('Say why the other move is better.');
  let state=createInitialState();for(const column of match.actions.slice(0,ply-1))state=applyAction(state,{type:'drop',column});
  const difficulty=match.difficulty,{candidates,eligible,profile}=buildCandidates(state,difficulty,state.toMove),rebuilt=buildRequest(state,eligible,profile,turn.request.model),recorded=logStable(rebuilt)===logStable(turn.request);
  const place=column=>({column,number:column+1}),answers=exported.events.find(e=>e.type==='decision.completed'&&e.payload.ply===ply)?.payload.decision.response?.answers,m=turn.metrics,missing=[];
  if(!recorded)missing.push('request: the stored request differs from this policy version, so it is left out');
  if(!turn.usage)missing.push('usage');if(!turn.attempts)missing.push('attempts');if(turn.latencyMs===null)missing.push('latencyMs');if(turn.confidence===null)missing.push('confidence');
  missing.push('reasoning: Jev returns scores and probabilities only','exact best play: only immediate tactics and bounded search are computed');
  const score=a=>a?{score:logNumber(a.score),confidence:logNumber(a.confidence),probabilities:['0','1','2','3','4'].map(k=>logNumber(a.probabilities?.[k]))}:null,ended=match.status==='completed'||match.status==='adjudicated';
  return {report:{
    schema:'jevplay.jagged/1',label:'Jagged',subject:'Jev decision reported by a player as a poor move',createdOn:now.toISOString().slice(0,10),sample:false,
    game:{id:'choice-four',title:'Choice Four',rules:'Four in a row on 7 columns and 6 rows. Discs fall to the lowest open row. Columns 0 to 6 run left to right.',rulesVersion:1},
    build:{modelRequested:matching(turn.request.model,/^jev-[\w.-]{1,40}$/),modelReported:matching(turn.modelReported,/^jev-[\w.-]{1,40}$/),profile:difficulty,policyVersion:matching(match.manifest?.policyVersion,/^c4-policy-[\d.]{1,12}$/)??POLICY_VERSION,opponentVersion:matching(match.opponentVersion,/^[a-f0-9]{20}$/)},
    position:{turn:ply,jevMovesFirst:turn.jevDisc===1,key:{J:'Jev disc',H:'human disc','.':'empty'},rowsTopToBottom:boardRows(state,turn.jevDisc),movesSoFar:match.actions.slice(0,ply-1).map((column,i)=>({turn:i+1,by:i%2+1===turn.jevDisc?'jev side':'human',...place(column)}))},
    legalCandidates:candidates.map((c,i)=>({order:i+1,...place(c.column),offeredToJev:c.eligible,excludedBecause:c.excludedReason,searchBounds:[...c.search.bounds],humanWinningReplies:c.humanWinningReplies.length})),
    weights:{...profileFor(difficulty).factors},
    request:recorded?{requestHash:matching(turn.requestHash,/^[a-f0-9]{64}$/),state:rebuilt.state,questions:rebuilt.questions}:null,
    answers:Object.fromEntries(Object.keys(rebuilt.questions).map(id=>[id,score(answers?.[id])])),
    decision:{source:'jev',proposed:turn.proposal===null?null:place(turn.proposal),played:place(turn.column),overridden:turn.proposal===null?null:turn.proposal!==turn.column,selectionRule:turn.selectionRule,utilities:turn.candidates.filter(c=>c.utility!==null).map(c=>({...place(c.column),utility:c.utility})),leadOverSecond:turn.utilityGap,meanConfidence:turn.confidence},
    timing:{latencyMs:turn.latencyMs,attempts:turn.attempts?turn.attempts.slice(0,5).map(t=>({attempt:logNumber(t.attempt),httpStatus:logNumber(t.httpStatus),latencyMs:logNumber(t.latencyMs),result:t.errorCode===null?'valid':matching(t.errorCode,/^[A-Z0-9_]{1,60}$/)})):null},
    usage:turn.usage?{inputTokens:logNumber(turn.usage.input_tokens),outputTokens:logNumber(turn.usage.output_tokens)}:null,
    tactics:{method:'immediate tactical facts computed by the rules engine, not an exact solution',missedImmediateWin:m.missedImmediateWin===true,allowedAvoidableWin:m.avoidableImmediateLoss===true,opponentThreatsBefore:m.opponentThreatsBefore.map(place),winningRepliesAllowed:m.allowedWinningReplies.map(place)},
    outcome:{matchStatus:match.status,jevResult:!ended?null:({win:'loss',loss:'win',draw:'draw'})[match.result]??null,ending:match.status==='completed'?'board':matching(match.adjudication,/^[a-z_]{1,30}$/),totalTurns:match.actions.length,continuation:match.actions.slice(ply-1).map((column,i)=>({turn:ply+i,...place(column),by:turns[ply-1+i].source==='human'?'human':turns[ply-1+i].source}))},
    player:{expected:{...place(expectedColumn),offeredToJev:candidates.find(c=>c.column===expectedColumn).eligible},reason:clean},
    missing
  },removed};
}
