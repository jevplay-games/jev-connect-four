/** The Reports view: own record, community, match and decision explorers, the per-turn Jev log and Jagged evidence.
 *  Reads only. Nothing here starts a match, asks Jev anything, or sends a report anywhere. Everything sits inside one
 *  function because the offline browser harness joins the page's modules into a single script. */
import {turnLog,canFlag,buildJagged,REASON_LIMIT,CLOSED,columnName} from './jevlog.js';
import {boardRows} from './rules.js';
import {trackReport} from './track.js';

export function initReports({api,state,message,notice,download,csv,loadExport,shown}) {
  const $=id=>document.getElementById(id);
  const el=(tag,text=null,className=null)=>{const node=document.createElement(tag);if(text!==null)node.textContent=String(text);if(className)node.className=className;return node;};
  const NONE='Not recorded';
  const num=(n,digits=0)=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString(undefined,{maximumFractionDigits:digits}):NONE;
  const pct=n=>typeof n==='number'?`${(n*100).toFixed(1)}%`:'No data';
  const ms=n=>typeof n==='number'?n>=1000?`${(n/1000).toFixed(2)} s`:`${Math.round(n)} ms`:NONE;
  const share=(n,of)=>of?`${pct(n/of)} (${num(n)} of ${num(of)})`:'No data (0)';
  const day=at=>typeof at==='number'?new Date(at).toLocaleDateString(undefined,{timeZone:'UTC',year:'numeric',month:'short',day:'numeric'}):NONE;
  const when=at=>typeof at==='number'?new Date(at).toLocaleString():NONE;
  const short=hash=>typeof hash==='string'?hash.slice(0,8):NONE;
  const words=code=>String(code??NONE).replaceAll('_',' ');
  const profile=value=>({easy:'Easy',normal:'Normal',hard:'Hard',jev:'Jev'})[value]??value;
  const side=value=>({1:'Human first',2:'Jev first'})[value]??value;
  const SOURCE={model:'Jev',tactical:'Only safe column',failed:'No answer',human:'Player','local-heuristic':'Local opponent',unknown:'Not recorded'},SLIP={missed_win:'missed a win',allowed_win:'allowed a win'};
  const SMALL=20;
  const sample=n=>n<SMALL?` · small sample`:'';
  const result=m=>m.status==='interrupted'?'Interrupted':({win:'You won',draw:'Draw',loss:'You lost'}[m.result]??'In progress');

  function row(values){const tr=el('tr');values.forEach((value,i)=>{const cell=el(i?'td':'th');if(!i)cell.setAttribute('scope','row');if(value instanceof Node)cell.append(value);else cell.textContent=String(value??NONE);tr.append(cell);});return tr;}
  /** Every table scrolls inside its own labelled, focusable region, so the page never scrolls sideways. */
  function table(label,heads,rows,empty='Nothing recorded for these filters.'){
    if(!rows.length)return el('p',empty,'empty');
    const wrap=el('div',null,'table-scroll');wrap.setAttribute('role','region');wrap.setAttribute('aria-label',label);wrap.setAttribute('tabindex','0');
    const t=el('table'),head=el('thead'),tr=el('tr'),body=el('tbody');heads.forEach(h=>{const th=el('th',h);th.setAttribute('scope','col');tr.append(th);});
    head.append(tr);body.append(...rows.map(row));t.append(head,body);wrap.append(t);return wrap;
  }
  function facts(rows){const box=el('div',null,'key-values');for(const [k,v] of rows){const line=el('div',null,'kv');line.append(el('span',k),el('strong',v??NONE));box.append(line);}return box;}
  function cards(rows){const grid=el('div',null,'metric-grid');for(const [label,value,note] of rows){const card=el('div',null,'metric');card.append(el('span',label),el('strong',value),el('small',note));grid.append(card);}return grid;}
  function block(title,note,...nodes){const section=el('section',null,'jv-panel');section.append(el('h2',title));if(note)section.append(el('p',note,'muted'));section.append(...nodes);return section;}
  function button(text,action,className='subtle'){const b=el('button',text,className);b.setAttribute('type','button');b.addEventListener('click',action);return b;}
  function fill(select,options,keep=select.value){select.replaceChildren(...options.map(([value,label])=>{const o=el('option',label);o.setAttribute('value',value);return o;}));select.value=options.some(([v])=>v===keep)?keep:options[0][0];}

  const SVG='http://www.w3.org/2000/svg';
  const OUTCOMES=[['wins','Wins'],['draws','Draws'],['losses','Losses']];
  function trendPanel(title,points,bucketMs){
    const unit=bucketMs===86400000?'day':'week';
    if(!points.length)return block(title,null,el('p','No finished matches for these filters.','empty'));
    const svg=document.createElementNS(SVG,'svg'),width=Math.max(20,points.length)*16,max=Math.max(...points.map(p=>p.games)),games=points.reduce((a,p)=>a+p.games,0);
    svg.setAttribute('viewBox',`0 0 ${width} 100`);svg.setAttribute('class','trend');svg.setAttribute('role','img');svg.setAttribute('aria-label',`${games} finished matches by ${unit}, ${day(points[0].start)} to ${day(points.at(-1).start)}. The table below has every figure.`);
    points.forEach((p,i)=>{let y=98;for(const [key] of OUTCOMES){const h=p[key]/max*94;if(!h)continue;y-=h;const r=document.createElementNS(SVG,'rect');for(const [k,v] of Object.entries({x:i*16+2,y,width:12,height:h,class:`is-${key}`}))r.setAttribute(k,v);svg.append(r);}});
    const legend=el('p',null,'trend-legend');for(const [key,label] of OUTCOMES)legend.append(el('span',label,`is-${key}`));
    const quality=points.some(p=>false);
    return block(title,`Finished matches per UTC ${unit}, from the player’s side. ${unit==='week'?'Weeks':'Days'} without a match are left out.`,svg,legend,table(`${title} figures`,[unit==='week'?'Week of':'Day','Games','W / D / L','Result rate',...(quality?['Jev optimal']:[])],[...points].reverse().map(p=>[day(p.start),p.games,`${p.wins} / ${p.draws} / ${p.losses}`,pct(p.resultRate),...(quality?[share(p.jevOptimal,p.jevDecisions)]:[])])));
  }
  /** Jev's own play. Turns it was not asked about, or gave no usable answer to, are counted beside it and never in it. */
  function qualityPanels(q){
    const n=q.jev.n,grid=el('div',null,'dashboard-grid');
    const measured=(label,group,name)=>table(label,['','Decisions','No tactical slip','In matches Jev lost','Median time'],Object.entries(group).map(([k,v])=>[name(k),v.n,pct(v.soundRate),share(v.inLosses,v.n),ms(v.p50LatencyMs)]));
    grid.append(
      block('Tactical slips','A slip is an immediate fact: a win not taken, or a win allowed when a safe column existed. It is not a rating of best play, which this game does not compute.',facts([['Missed an immediate win',share(q.missedWins.n,q.missedWins.of)],['Allowed a win it could avoid',share(q.allowedWins.n,q.allowedWins.of)],['Answered a threat it could answer',share(q.blocks.n,q.blocks.of)]])),
      block('Confidence against results','Mean confidence of Jev’s answers about the column it chose. This is not a chance of winning.',table('Confidence bands',['Reported confidence','Decisions','In matches Jev lost'],q.confidenceBands.map(b=>[`${Math.round(b.lower*100)} to ${Math.round(b.upper*100)}%`,b.n,b.n?`${share(b.inLosses,b.n)}${sample(b.n)}`:'No data'])),el('p',`${num(q.withoutConfidence)} decisions have no recorded confidence.`,'muted')),
      block('Jev’s decision time','Server time for the whole decision, retries included.',facts([['Decisions timed',num(q.latencyMs.n)],['Median',ms(q.latencyMs.p50)],['95th percentile',ms(q.latencyMs.p95)],['99th percentile',ms(q.latencyMs.p99)],['Slowest',ms(q.latencyMs.max)]])),
      block('Errors and retries','A failed decision interrupts the match. No other opponent moves in Jev’s place.',facts([['Requests sent',num(q.attempts)],['Retries',num(q.retries)],...Object.entries(q.attemptResults).map(([k,v])=>[`Request result: ${words(k)}`,num(v)]),['Decisions with no usable answer',num(q.failed)],...Object.entries(q.failures).map(([k,v])=>[`Cause: ${words(k)}`,num(v)]),['Only one safe column, Jev not asked',num(q.tactical)],['Source not recorded',num(q.unknown)]])),
      block('Jev by profile',null,measured('Jev by profile',q.byProfile,profile)),
      block('Jev by stage',null,measured('Jev by stage',q.byStage,k=>`Turns ${k}`)),
      block('Jev by column',null,measured('Jev by column',q.byColumn,k=>columnName(Number(k)))),
      block('Jev by build','A build is one model, profile, policy and app version. Compare builds, don’t average them.',measured('Jev by build',q.byBuild,short))
    );
    return [cards([['Jev decisions',num(n),`${num(q.turns)} opponent turns in all${sample(n)}`],['No tactical slip',pct(q.jev.soundRate),`${num(q.jev.sound)} of ${num(n)} decisions`],['Median lead',num(q.utilityGap.p50,3),'Score of the chosen column over the next'],['Mean confidence',pct(q.confidence.mean),`${num(q.confidence.n)} decisions reported one`]]),grid];
  }
  let tab='record',visible=false,scope='world',playerId=null,builds=[],matchNext=null,decisionNext=null,playerNext=null;
  let logged=null,chosen=null,evidence=null; // chosen: null picks the turn worth reading first
  const flags=new Map(),stale=new Set(['record','community','matches','decisions']),tickets={};
  // Only the newest request of a kind may paint, so a slow answer never overwrites a later filter.
  const latest=kind=>{const id=tickets[kind]=(tickets[kind]??0)+1;return()=>tickets[kind]===id;};
  const query=values=>new URLSearchParams(Object.entries(values).filter(([,v])=>v!==''&&v!==null&&v!==undefined)).toString();
  const ready=()=>state().backend;
  const offline='Reports need the game service. Your game is unchanged.';
  const read=prefix=>Object.fromEntries(['difficulty','side','config','days','outcome','ranked','source','quality','confidence'].flatMap(name=>$(`${prefix}-${name}`)?[[name,$(`${prefix}-${name}`).value]]:[]));
  const buildName=b=>`${profile(b.difficulty)} · ${b.modelId??NONE} · ${b.current?'this build':`last played ${day(b.lastAt)}`} · ${num(b.games)} games · ${short(b.build)}`;

  // ---- Tabs: arrow keys move between them, as in any tab list. ----
  const tabs=()=>document.querySelectorAll('[data-report]');
  function showTab(name,focus=false){
    tab=name;
    for(const t of tabs()){const on=t.dataset.report===name;t.setAttribute('aria-selected',String(on));t.setAttribute('tabindex',on?'0':'-1');t.classList.toggle('selected',on);$(`report-${t.dataset.report}`).hidden=!on;if(on&&focus)t.focus();}
    load();
  }
  function load(){
    if(!visible)return;
    if(tab==='log')return renderLog();
    if(tab==='analysis')return shown?.('analysis');
    if(!stale.has(tab))return;stale.delete(tab);
    return {record:loadRecord,community:()=>{shown?.('leaderboard',scope);return loadCommunity();},matches:()=>loadMatches(),decisions:()=>loadDecisions()}[tab]();
  }

  // ---- My record ----
  async function loadRecord(){
    const current=latest('record');if(!ready()){$('record-coverage').textContent=offline;return;}
    $('record-coverage').textContent='Loading your record…';
    try{
      const {data}=await api(`/api/reports/record?${query(read('record'))}`);if(!current())return;
      const s=data.totals;
      fill($('record-config'),[['all','All builds'],['current','This build'],...data.builds.map(b=>[b.build,buildName(b)])]);fill($('matches-config'),[['all','All builds'],['current','This build'],...data.builds.map(b=>[b.build,buildName(b)])]);fill($('decisions-config'),[['all','All builds'],['current','This build'],...data.builds.map(b=>[b.build,buildName(b)])]);
      $('record-coverage').textContent=`${num(s.games)} finished server matches across ${num(s.builds)} ${s.builds===1?'build':'builds'}${s.builds>1?', mixed together: pick one build to compare like with like':''}. Local practice is not included.${data.truncated?` Jev’s figures use the newest ${data.newestLimit} matches.`:''}`;
      $('record-summary').replaceChildren(cards([['Finished matches',num(s.games),`${s.wins} wins · ${s.draws} draws · ${s.losses} losses`],['Your result rate',pct(s.resultRate),`Wins plus half of draws, over ${num(s.games)} matches${sample(s.games)}`],['Ranked matches',num(s.ranked),`${num(s.games-s.ranked)} unranked · ${num(s.interrupted)} interrupted`],['Resigned or expired',num(s.forfeits),'Counted as losses'],['Best win streak',num(s.bestStreak),`Current streak ${num(s.currentStreak)}`]]),trendPanel('Your results over time',data.trend.points,data.trend.bucketMs));
      $('record-quality').replaceChildren(...qualityPanels(data.quality));
    }catch(e){if(current()){$('record-coverage').textContent=message(e);stale.add('record');}}
  }

  // ---- Community ----
  function clearCommunity(text){$('community-coverage').textContent=text;for(const id of ['community-summary','community-players','community-jev'])$(id).replaceChildren();$('players-more').hidden=true;}
  async function loadCommunity(more=false){
    const current=latest('community');if(!ready()){clearCommunity(offline);return;}
    if(scope!=='world'&&!state().context){clearCommunity('Launch with /play from your Discord server or channel to verify this community.');return;}
    if(!more)clearCommunity('Loading…');
    try{
      const {data}=await api(`/api/reports/community?${query({scope,contextId:scope==='world'?null:state().context?.id,...read('community'),player:playerId,...(more?playerNext??{}:{})})}`);if(!current())return;
      const t=data.totals,where={world:'the whole world',server:'your verified Discord server',channel:'your verified Discord channel'}[scope],older=data.builds.filter(b=>!b.current).reduce((a,b)=>a+b.games,0);
      builds=data.builds;if(!playerId)fill($('community-config'),[['current','This build'],['all','All builds, mixed'],...builds.map(b=>[b.build,buildName(b)])]);
      if(!more){
        $('community-coverage').textContent=`${num(t.games)} verified ranked matches by ${num(t.players)} ${t.players===1?'player':'players'} in ${where}, ${data.config==='all'?`across ${num(t.builds)} builds, mixed together`:data.config==='current'?'on this build':'on the chosen build'}.${data.config==='current'&&older?` ${num(older)} more were played on older builds: choose All builds or one build to see them.`:''}`;
        const table_=table('Results by profile and side',['Profile','Side','Build','Games','W / D / L','Result rate'],data.cells.map(c=>[profile(c.difficulty),side(c.humanDisc),short(c.build),c.games,`${c.wins} / ${c.draws} / ${c.losses}`,`${pct(c.resultRate)}${sample(c.games)}`]),'No verified ranked matches for these filters.');
        $('community-summary').replaceChildren(...(data.player?[playerHeading(data.player)]:[]),cards([['Ranked matches',num(t.games),`${num(t.wins)} wins · ${num(t.draws)} draws · ${num(t.losses)} losses`],['Players’ result rate',pct(t.resultRate),`Wins plus half of draws, over ${num(t.games)} matches${sample(t.games)}`],['Players',num(t.players),'Signed in, ranked and active'],['Resigned or expired',num(t.forfeits),'Counted as losses']]),trendPanel(data.player?'Results over time':'Community results over time',data.trend.points,data.trend.bucketMs),block('By profile, side and build',null,table_));
      }
      if(data.player){$('community-players').replaceChildren(el('p','Only ranked result counts are public. This player’s moves, timings and Jev records are theirs alone.','empty'));$('community-jev').replaceChildren();return;}
      const rows=data.players.map(p=>[button(p.displayName,()=>{playerId=p.playerId;loadCommunity();$('community-title').focus();},'jv-link-btn'),p.games,`${p.wins} / ${p.draws} / ${p.losses}`,`${pct(p.resultRate)}${sample(p.games)}`,p.forfeits,p.builds]);
      if(more)$('community-players').querySelector('tbody').append(...rows.map(row));else $('community-players').replaceChildren(table('Players',['Player','Games','W / D / L','Result rate','Resigned or expired','Builds'],rows,'No ranked players for these filters yet.'));
      playerNext=data.next;$('players-more').hidden=!playerNext;
      if(!more)$('community-jev').replaceChildren(...(data.jev.withheld?[el('p',`Jev’s play is shown here once ${data.jev.minimumPlayers} players have ranked matches for these filters. So far: ${data.jev.players}. With fewer, the figures could describe one person’s games.`,'empty')]:[el('p',`Pooled over ${num(data.jev.matchesIncluded)} ranked matches by ${num(data.jev.players)} players${data.totals.games>data.jev.newestLimit?`, newest ${data.jev.newestLimit}`:''}.`,'muted'),...qualityPanels(data.jev.quality)]));
    }catch(e){if(current()){clearCommunity(message(e));if(e.status!==403)stale.add('community');}}
  }
  function playerHeading(p){const box=el('div',null,'button-row');box.append(el('h3',p.displayName),button('Back to everyone',()=>{playerId=null;loadCommunity();$('community-title').focus();}));return box;}

  // ---- Match explorer ----
  async function loadMatches(more=false){
    const current=latest('matches');if(!ready()){$('matches-note').textContent=offline;return;}
    $('matches-note').textContent='Loading your matches…';
    try{
      const {data}=await api(`/api/reports/matches?${query({...read('matches'),...(more?matchNext??{}:{})})}`);if(!current())return;matchNext=data.next;
      if(!more)$('matches-table').replaceChildren();
      $('matches-table').append(...data.matches.map(m=>row([button('Open log',()=>openMatch(m.id),'jv-link-btn'),when(m.startedAt),profile(m.difficulty),side(m.humanDisc),`${result(m)}${m.ending?` (${words(m.ending)})`:''}`,m.eligible?'Ranked':'Unranked',m.moves,m.evidence==='pruned'?'Removed':m.jevDecisions,m.evidence==='pruned'?'Removed':m.tactical,m.evidence==='pruned'?'Removed':m.failed,short(m.build)])));
      $('matches-note').textContent=data.total?`${num(data.total)} ${data.total===1?'match':'matches'} for these filters.`:'No matches for these filters yet.';$('matches-more').hidden=!matchNext;
    }catch(e){if(current()){$('matches-note').textContent=message(e);stale.add('matches');}}
  }
  async function openMatch(id,ply=null){
    try{const {data}=await api(`/api/matches/${id}/export`);logged=data;chosen=ply?ply-1:null;evidence=null;showTab('log');$('log-title').focus();trackReport('log');}
    catch(e){notice(message(e));}
  }

  // ---- Decision explorer ----
  const decisionRow=d=>[button('Inspect',()=>openMatch(d.matchId,d.ply),'jv-link-btn'),day(d.finishedAt),profile(d.difficulty),d.ply,SOURCE[d.source]??d.source,d.column===null?'No move':columnName(d.column),d.slip?SLIP[d.slip]:d.sound===null?NONE:'None',typeof d.confidence==='number'?pct(d.confidence):d.source==='model'?NONE:'Not Jev',typeof d.utilityGap==='number'?num(d.utilityGap,3):'',ms(d.latencyMs),d.attempts,d.failure?words(d.failure):'',({win:'Jev lost',draw:'Draw',loss:'Jev won'})[d.outcome]??'Interrupted'];
  async function loadDecisions(more=false){
    const current=latest('decisions');if(!ready()){$('decisions-note').textContent=offline;return;}
    $('decisions-note').textContent='Loading decisions…';
    try{
      const {data}=await api(`/api/reports/decisions?${query({...read('decisions'),...(more?decisionNext??{}:{})})}`);if(!current())return;decisionNext=data.next;
      if(!more)$('decisions-table').replaceChildren();$('decisions-table').append(...data.decisions.map(d=>row(decisionRow(d))));
      $('decisions-note').textContent=data.of?`${num(data.total)} of ${num(data.of)} opponent turns match, from your newest ${data.newestMatchLimit} finished matches at most.`:'No finished matches for these filters yet.';$('decisions-more').hidden=!decisionNext;$('decisions-csv').disabled=!data.total;
    }catch(e){if(current()){$('decisions-note').textContent=message(e);stale.add('decisions');}}
  }
  async function decisionsCsv(){
    try{const all=[];let next={offset:0};while(next){const {data:page}=await api(`/api/reports/decisions?${query({...read('decisions'),limit:2000,...next})}`);all.push(...page.decisions);next=page.next;}
      download('choice-four-decisions.csv',csv(all.map(({attemptResults,...d})=>({...d,attemptResults:attemptResults.join(' ')}))),'text/csv');}
    catch(e){notice(message(e));}
  }

  // ---- Jev log ----
  const flagKey=(match,turn)=>`${match.id}:${turn.ply}`;
  let displayed=null;
  async function renderLog(){
    const paint=latest('log'),live=state().match;$('log-current').hidden=!logged||!live;$('log-export').hidden=!logged&&!live;
    if(!logged&&!live){displayed=null;$('log-heading').textContent='Open a match from Matches or Jev decisions.';$('log-turns').replaceChildren();$('log-detail').replaceChildren();return;}
    let exported;try{exported=logged??await loadExport();}catch(e){if(paint())$('log-heading').textContent=message(e);return;}
    if(!paint())return;displayed=exported;const {match}=exported,turns=turnLog(exported),closed=CLOSED.includes(match.status);
    if(!turns.length){$('log-heading').textContent='Your current game has no moves yet.';$('log-turns').replaceChildren();$('log-detail').replaceChildren();return;}
    if(chosen===null||chosen>=turns.length){const slip=turns.findIndex(t=>t.source==='model'&&t.slip);chosen=Math.max(0,slip>=0?slip:turns.findLastIndex(t=>t.source==='model')>=0?turns.findLastIndex(t=>t.source==='model'):turns.length-1);}
    $('log-heading').textContent=`${logged?'Match':'Your current game'} · ${when(match.startedAt)} · ${profile(match.difficulty)} · ${side(match.humanDisc)} · ${closed?result(match):'in progress'}${turns[0].local?' · local practice, not Jev':''}`;
    $('log-turns').replaceChildren(...turns.map((t,i)=>{
      const pick=to=>{chosen=to;evidence=null;for(const [n,li] of [...$('log-turns').children].entries()){const x=li.children[0];x.classList.toggle('selected',n===to);if(n===to)x.setAttribute('aria-current','true');else x.removeAttribute('aria-current');}$('log-detail').replaceChildren(...turnDetail(exported,turns[to],turns));$('log-turns').children[to].children[0].focus();};
      const b=button(null,()=>pick(i),`log-turn${i===chosen?' selected':''}`),li=el('li');if(i===chosen)b.setAttribute('aria-current','true');
      b.append(el('strong',`${t.ply}. ${t.actor==='human'?'You':SOURCE[t.source]??t.source}`),el('small',[t.column===null?'no move':columnName(t.column),t.slip?SLIP[t.slip]:'',flags.has(flagKey(match,t))?'flagged':''].filter(Boolean).join(' · ')));
      b.addEventListener('keydown',event=>{const to={ArrowDown:i+1,ArrowRight:i+1,ArrowUp:i-1,ArrowLeft:i-1,Home:0,End:turns.length-1}[event.key];if(to===undefined||!turns[to])return;event.preventDefault();pick(to);});
      li.append(b);return li;
    }));
    $('log-detail').replaceChildren(...turnDetail(exported,turns[chosen],turns));
  }
  /** A small, labelled picture of a stored position. H and J mark the discs, so color is never the only cue. */
  function boardPicture(board,t,played=false){
    const svg=document.createElementNS(SVG,'svg'),lines=boardRows({board},t.jevDisc);
    svg.setAttribute('viewBox','0 0 112 96');svg.setAttribute('class','log-board');svg.setAttribute('role','img');svg.setAttribute('aria-label',`Board, top to bottom. H is human, J is the opponent, dot is empty: ${lines.join('; ')}${played&&t.column!==null?`. Played ${columnName(t.column)}`:''}`);
    lines.forEach((line,y)=>[...line].forEach((mark,x)=>{const last=played&&x===t.column&&5-y===t.row,disc=document.createElementNS(SVG,'circle');for(const [k,v] of Object.entries({cx:x*16+8,cy:y*16+8,r:6.5,class:`${mark==='H'?'is-human':mark==='J'?'is-jev':'is-empty'}${last?' is-played':''}`}))disc.setAttribute(k,v);svg.append(disc);
      if(mark!=='.'){const label=document.createElementNS(SVG,'text');label.setAttribute('x',x*16+8);label.setAttribute('y',y*16+8.5);label.textContent=mark;svg.append(label);}}));
    return svg;
  }
  function turnDetail(exported,t,turns){
    const {match}=exported,c=match.manifest??{},jev=t.source==='model',boards=el('div',null,'log-boards'),before=el('figure'),after=el('figure'),place=x=>x===null?NONE:columnName(x);
    before.append(boardPicture(t.before,t),el('figcaption',`Before · ${t.actor==='human'?'you':'opponent'} to move`));after.append(boardPicture(t.after,t,true),el('figcaption',t.column===null?'After · nobody moved':`After · ${columnName(t.column)}`));boards.append(before,after);
    const out=[block(`Turn ${t.ply} · ${t.actor==='human'?'You':SOURCE[t.source]??t.source} · ${t.column===null?'no move':columnName(t.column)}`,t.attribution,boards)];
    if(t.actor!=='human')out.push(block('Proposal and action',null,facts([['Column Jev scored highest',jev?place(t.proposal):'Jev did not decide'],['Column played',t.column===null?'None':columnName(t.column)],['Changed after Jev answered',jev?t.proposal===null?NONE:t.proposal===t.column?'No':'Yes':'Does not apply'],['How the answer became a move',t.selectionRule??'Does not apply'],...(t.failure?[['Why there was no answer',words(t.failure)]]:[]),['Mean confidence of the chosen column’s answers',jev?t.confidence===null?NONE:pct(t.confidence):'Not Jev'],...(jev?[['Lead over the next column',num(t.utilityGap,3)]]:[])])));
    const m=t.metrics;out.push(block('Immediate tactics',m?`Computed by the rules engine${t.metricsStored?'':' now, from the stored moves'}. Not a rating of best play.`:null,m?facts([['Winning columns before the move',m.winningOptionsBefore.map(columnName).join(', ')||'None'],['Threats to answer',m.opponentThreatsBefore.map(columnName).join(', ')||'None'],['Winning replies it allowed',m.allowedWinningReplies.map(columnName).join(', ')||'None'],['Missed an immediate win',m.missedImmediateWin?'Yes':'No'],['Allowed a win it could avoid',m.avoidableImmediateLoss?'Yes':'No']]):el('p','No move was made.','empty')));
    if(t.actor!=='human'){
      const names=[...new Set(t.candidates.flatMap(x=>Object.keys(x.factors??{})))],bound=b=>!b?NONE:b[0]===1?'Proven win':b[1]===-1?'Proven loss':b[0]===b[1]?'Proven draw':'Unresolved';
      out.push(block('Legal columns',t.candidateOrder==='as_built'?'In the order the game built them. Jev was sent only the columns marked as offered.':'In the game’s own order. No candidate list is recorded for this turn.',table('Legal columns',['#','Column','Offered to Jev','Search result','Winning replies','Score',...names.map(n=>`${n}: score / confidence`)],t.candidates.map(x=>[x.order,`${columnName(x.column)}${x.played?' (played)':''}`,t.local?'Not Jev':x.offered===null?NONE:t.source==='tactical'?'Not asked':x.offered?'Yes':`No: ${words(x.excludedReason)}`,bound(x.bounds),x.replies??NONE,x.utility===null?jev&&x.offered?NONE:'':num(x.utility,3),...names.map(n=>x.factors?.[n]?`${num(x.factors[n].score,2)} / ${pct(x.factors[n].confidence)}`:'')]))));
      const questions=(t.questions??[]).map(q=>{const d=el('details'),pre=el('pre',JSON.stringify({instructions:q.instructions,criteria:q.criteria,answer:q.answer?{score:q.answer.score,confidence:q.answer.confidence,probabilities:q.answer.probabilities}:'not recorded'},null,2));d.append(el('summary',`${q.id} · ${q.type} · ${q.answer?`score ${num(q.answer.score,2)} of 4, confidence ${pct(q.answer.confidence)}`:'no usable answer'}`),pre);return d;});
      out.push(block('Questions and answers','The exact question text, levels and probabilities. The model returns no written reasoning.',...(questions.length?questions:[el('p',jev||t.source==='failed'?NONE:'Jev was not asked on this turn.','empty')])));
      out.push(block('Requests and timing',null,t.attempts?.length?table('Requests',['Try','HTTP','Time','Result'],t.attempts.map(x=>[x.attempt,x.httpStatus??'No response',ms(x.latencyMs),x.errorCode===null?'valid':words(x.errorCode)])):el('p',t.attempts?'No request was sent.':NONE,'empty'),facts([['Whole decision',ms(t.latencyMs)],['Preparing the candidates',ms(t.prepareMs)],['Retries',t.attempts?num(Math.max(0,t.attempts.length-1)):NONE],['Tokens in / out',t.usage?`${num(t.usage.input_tokens)} / ${num(t.usage.output_tokens)}`:NONE],['Request size',t.requestBytes===null?NONE:`${num(t.requestBytes)} bytes`]])));
    }
    out.push(block('Version and outcome',null,facts([...(t.actor==='human'?[['Time taken, idle time included',ms(t.dwellMs)]]:[['Model asked',t.modelRequested??'None'],['Model that answered',t.modelReported??'None'],['Request fingerprint',short(t.requestHash)]]),['Profile',profile(match.difficulty)],['Policy',c.policyVersion??NONE],['App version',c.appVersion??NONE],['Build',short(match.opponentVersion)],['Recorded at',when(t.at)],['Match result',`${result(match)}${match.adjudication?` (${words(match.adjudication)})`:''}`],['Turns in the match',num(turns.length)]])));
    if(t.missing.length){const list=el('ul',null,'missing');list.append(...t.missing.map(x=>el('li',x)));out.push(block('Not in this record',null,list));}
    if(t.actor!=='human')out.push(flagPanel(exported,t));
    const raw=(exported.events??[]).filter(e=>e.payload?.ply===t.ply);if(raw.length){const d=el('details',null,'jv-panel'),pre=el('pre');d.append(el('summary','Raw stored events for this turn (yours only)'),pre);d.addEventListener('toggle',()=>{if(!pre.textContent)pre.textContent=JSON.stringify(raw,null,2);});out.push(d);}
    return out;
  }
  function known(match){const {me}=state();return [me?.user?.displayName,me?.user?.id,...(me?.contexts??[]).flatMap(c=>[c.id,c.guild_id,c.channel_id]),match.id];}
  function flagPanel(exported,t){
    const {match}=exported;
    if(!canFlag(t))return block('Report this decision',null,el('p',t.source==='model'?'You can report Jev’s decisions once the match has ended.':`${t.attribution} There is nothing to report about Jev here.`,'empty'));
    const saved=flags.get(flagKey(match,t)),form=el('form',null,'flag-form'),better=el('select'),reason=el('textarea'),status=el('p',null,'muted'),review=el('div',null,'flag-review');
    const options=t.candidates.filter(x=>!x.played).map(x=>[String(x.column),`${columnName(x.column)}${x.offered===false?' · not offered to Jev':''}`]);
    better.setAttribute('id','flag-better');fill(better,options,String(saved?.column??t.metrics?.safeAlternatives?.find(c=>c!==t.column)??options[0]?.[0]));
    reason.setAttribute('id','flag-reason');reason.setAttribute('maxlength',REASON_LIMIT);reason.setAttribute('rows','4');reason.value=saved?.reason??'';reason.setAttribute('aria-describedby','flag-warning');
    status.setAttribute('role','status');
    const label=(text,node)=>{const l=el('label',text);l.append(node);return l;},warning=el('p','Don’t type names, contact details or anything private. Recognised details are removed, but a name can slip through, so read the file before you download it.','muted');warning.setAttribute('id','flag-warning');
    const submit=el('button','Flag and review the file','primary');submit.setAttribute('type','submit');
    const reset=()=>{evidence=null;review.replaceChildren();};better.addEventListener('change',reset);reason.addEventListener('input',reset);
    form.append(...(options.length?[]:[el('p','No other column was legal.','notice')]),el('p','The game cannot prove which column was best, so your reason matters. If the safeguards kept your column from Jev, the file says so.','muted'),label('Better move',better),label('Why it is better',reason),warning,submit,status);
    form.addEventListener('submit',event=>{
      event.preventDefault();reset();
      try{
        const built=buildJagged(exported,t.ply,{expectedColumn:Number(better.value),reason:reason.value,known:known(match)}),json=JSON.stringify(built.report,null,2);evidence=json;
        flags.set(flagKey(match,t),{column:Number(better.value),reason:reason.value});status.textContent='Flagged on this page only. Nothing has been sent.';
        const pre=el('pre',json);pre.setAttribute('tabindex','0');pre.setAttribute('aria-label','Exact contents of the evidence file');
        const actions=el('div',null,'button-row');actions.append(button('Download this file',()=>{if(evidence===json)download(`jagged-choice-four-turn-${t.ply}.json`,json);},'primary'),button('Remove flag',()=>{flags.delete(flagKey(match,t));evidence=null;renderLog();}));
        review.replaceChildren(el('h3','Review: this is the whole file'),...(built.removed.length?[el('p',`Removed from your reason: ${built.removed.join(', ')}.`,'notice')]:[]),el('p','Labeled Jagged, for TypeSafe. It holds the position, Jev’s question and answer, timing, the tactical facts and your note. It has no player, Discord, session or match id. You choose where it goes.','muted'),pre,actions);
      }catch(e){status.textContent=e.message;}
    });
    return block('Report this decision to TypeSafe','Makes a file labeled Jagged for you to check and download. Nothing is sent.',form,review);
  }

  // ---- Wiring ----
  const list=[...tabs()];list.forEach((t,i)=>{t.addEventListener('click',()=>{const opened=tab!==t.dataset.report;showTab(t.dataset.report);if(opened)trackReport(tab);});t.addEventListener('keydown',event=>{const to={ArrowRight:(i+1)%list.length,ArrowLeft:(i-1+list.length)%list.length,Home:0,End:list.length-1}[event.key];if(to===undefined)return;event.preventDefault();showTab(list[to].dataset.report,true);});});
  const on=(prefix,run)=>{for(const name of ['difficulty','side','config','days','outcome','ranked','source','quality','confidence'])$(`${prefix}-${name}`)?.addEventListener('change',()=>run());};
  on('record',loadRecord);on('community',()=>loadCommunity());on('matches',()=>loadMatches());on('decisions',()=>loadDecisions());
  for(const b of document.querySelectorAll('[data-scope]'))b.addEventListener('click',()=>{scope=b.dataset.scope;playerId=null;for(const x of document.querySelectorAll('[data-scope]')){x.classList.toggle('selected',x===b);x.setAttribute('aria-pressed',String(x===b));}loadCommunity();shown?.('leaderboard',scope);});
  $('players-more').addEventListener('click',()=>loadCommunity(true));$('matches-more').addEventListener('click',()=>loadMatches(true));$('decisions-more').addEventListener('click',()=>loadDecisions(true));$('decisions-csv').addEventListener('click',decisionsCsv);
  $('refresh-reports').addEventListener('click',()=>{for(const name of ['record','community','matches','decisions'])stale.add(name);load();});
  $('log-current').addEventListener('click',()=>{logged=null;chosen=null;evidence=null;renderLog();});
  $('log-export').addEventListener('click',()=>{if(displayed)download(`choice-four-${displayed.match.id}-audit.json`,displayed);});
  showTab('record');
  /* Only a change in the game itself matters: the board also redraws for focus, previews and waiting states. */
  let seen='';
  return {
    tab:()=>tab,show(){visible=true;return load();},hide(){visible=false;},openMatch,
    /** The game moved on. Repaint only what follows it, and never under a report being written. */
    matchChanged(){
      const m=state().match,now=m?`${m.id}:${m.status}:${m.actions?.length}`:'';if(now===seen)return;seen=now;
      if(m&&CLOSED.includes(m.status))for(const name of ['record','community','matches','decisions'])stale.add(name);
      if(visible&&tab!=='analysis'&&(tab!=='log'||(!logged&&!evidence&&!['flag-reason','flag-better'].includes(document.activeElement?.id))))load();
    },
    showCurrent(){logged=null;chosen=null;evidence=null;showTab('log');},
    refresh(){for(const name of ['record','community','matches','decisions'])stale.add(name);if(tab!=='log')load();}
  };
}
