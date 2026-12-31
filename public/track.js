// Events for Google Tag Manager. Without the loader (site-tags.js) there is no dataLayer and nothing here does anything.
// Never pass names, Discord ids, match ids, moves or tokens. The event plan is in docs/GOOGLE-ANALYTICS.md.
const TAG_KEYS=['game_name','opponent','difficulty','ranked','result','method','content_type','content_id','export_format'];
/** Data layer values persist between pushes, so every push sets every key. */
export function track(event,params={}) {
  const values={game_name:'connect-four',...params};
  globalThis.dataLayer?.push({event,...Object.fromEntries(TAG_KEYS.map(key=>[key,values[key]]))});
}
/* Called whenever the page shows a confirmed match. A match is only a baseline when first seen, so a reload repeats nothing.
   A start is the player's first move, because the page opens a match by itself. A match left before that move has no finish. */
let tagMatch={};
export function trackMatch(match) {
  if(!match){tagMatch={};return;}
  const game={opponent:match.local?'local':'jev',difficulty:match.difficulty,ranked:Boolean(match.ranked)};
  const moved=match.state.ply>=(match.humanDisc===1?1:2),result={resigned:'resigned',deadline:'expired'}[match.adjudication]??match.result;
  if(match.id!==tagMatch.id)tagMatch={id:match.id,started:moved,finished:Boolean(result)};
  if(moved&&!tagMatch.started){tagMatch.started=true;track('game_start',game);}
  if(result&&!tagMatch.finished){tagMatch.finished=true;if(tagMatch.started)track('game_finish',{...game,result});}
}
/* Sign-in leaves the page, so the click is remembered for this tab and counted once the server names a user. */
const TAG_LOGIN='c4-login-started';
export function loginStarted(){if(globalThis.dataLayer)try{sessionStorage.setItem(TAG_LOGIN,'1');}catch{/* The sign-in is not counted. */}}
export function loginSettled(signedIn) {
  if(!globalThis.dataLayer)return;
  try{if(!sessionStorage.getItem(TAG_LOGIN))return;sessionStorage.removeItem(TAG_LOGIN);}catch{return;}
  if(signedIn)track('login',{method:'Discord'});
}
export const trackReport=tab=>track('select_content',{content_type:'report',content_id:tab});
/** Only the file type: the names contain match ids. */
export const trackExport=name=>track('export_data',{export_format:name.split('.').pop()});
