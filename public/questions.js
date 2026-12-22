/** The exact request Jev receives for a position. Shared so that an evidence file can be rebuilt from the board and
 *  compared with the stored request, instead of copying stored text. Pinned with POLICY_VERSION like the policy itself. */
import {boardRows} from './rules.js';
export const FACTORS = {
  position: {task:'Assess the overall strategic position for JEV after this candidate.', levels:[
    'The shown position gives the human strong threats while JEV lacks counterplay.',
    'The shown position favors human development and restricts JEV opportunities.',
    'Neither player has a clear positional advantage in the supplied evidence.',
    'JEV has useful central control or developing threats with manageable human counterplay.',
    'JEV has mutually reinforcing winning threats and the human has little effective counterplay.']},
  attack: {task:'Assess JEV\'s future winning opportunities after this candidate.',levels:[
    'JEV has almost no useful unblocked four-cell windows or accessible completion squares.',
    'JEV opportunities are sparse, isolated, or depend on unavailable support.',
    'JEV has some developing lines but no coherent supported attack.',
    'JEV has several useful supported lines or a direct playable threat.',
    'JEV has multiple independent playable winning threats or an already completed winning line.']},
  safety: {task:'Assess resistance to the human threats shown after this candidate.',levels:[
    'The human can win on the next move or a supplied tactical bound proves JEV loses.',
    'The human has dangerous connected threats that are difficult for JEV to contain.',
    'The supplied evidence is balanced or insufficient to establish safety.',
    'The human has limited immediate threats and JEV retains useful defensive access.',
    'JEV has already won or supplied tactical evidence proves a JEV win despite human replies.']},
  support: {task:'Assess whether gravity and supporting cells favor JEV access to future winning squares.',levels:[
    'Supporting cells make human completion squares playable while JEV completions remain inaccessible.',
    'Gravity restricts JEV useful completion squares more than human completion squares.',
    'Supporting-cell evidence does not clearly favor either player.',
    'JEV useful completion squares have accessible support and human completions are restricted.',
    'Multiple independent JEV completion squares are already playable without enabling a human win.']},
  initiative: {task:'Assess whether this candidate forces human responses that help JEV.',levels:[
    'JEV must respond to an immediate human win and has no effective forcing reply.',
    'The human can build threats freely while JEV is constrained to defense.',
    'Neither player has a clearly forcing continuation in the supplied evidence.',
    'JEV poses a supported threat that constrains the human response.',
    'JEV creates simultaneous forcing threats the human cannot meet with a single move.']}
};
export function buildRequest(state,eligible,profile,model) {
  // Model protocol, pinned with POLICY_VERSION: these strings (including 'JEV') are what the pinned model was
  // validated against and are recorded in every request hash. Changing them is a policy change, not a rename.
  const encoded={game:'connect-four',rulesVersion:1,perspective:'JEV',
    notation:{J:'JEV disc',H:'human disc','.':'empty',columns:'0 through 6 left to right',boardRows:'top to bottom',coordinateRows:'0 through 5 bottom to top'},
    boardTopToBottom:boardRows(state,state.toMove),candidates:Object.fromEntries(eligible.map(c=>[c.id,c]))};
  const questions={};
  for(const c of eligible) for(const factor of Object.keys(profile.factors)) {
    questions[`${c.id}_${factor}`]={type:'score',instructions:{candidate:c.id,statePath:`candidates.${c.id}`,
      task:FACTORS[factor].task,perspective:'JEV',constraints:[
        'Evaluate only this candidate and this factor using the supplied board and exact computed features.',
        'Unsupported completion squares are not immediately playable.',
        'A tactical interval [-1,1] is unresolved, not a proven draw or win.']},criteria:FACTORS[factor].levels};
  }
  return {model,state:encoded,questions};
}
