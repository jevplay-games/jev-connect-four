import test from 'node:test';import assert from 'node:assert/strict';
import {createInitialState,getLegalActions,applyAction,replay,WINDOWS,serialize,deserialize} from '../public/rules.js';
test('69 distinct windows',()=>{assert.equal(WINDOWS.length,69);assert.equal(new Set(WINDOWS.map(x=>x.join(','))).size,69);});
test('initial state and gravity',()=>{const s=createInitialState();assert.equal(getLegalActions(s).length,7);const n=applyAction(s,{type:'drop',column:3});assert.equal(n.board[3],1);assert.equal(s.board[3],0);assert.equal(n.toMove,2);});
test('invalid columns, action types, full columns',()=>{const s=createInitialState();for(const column of [-1,7,.5,'1',null,NaN])assert.throws(()=>applyAction(s,{type:'drop',column}));assert.throws(()=>applyAction(s,{type:'pop',column:1}));const full=replay([0,0,0,0,0,0]);assert.throws(()=>applyAction(full,{type:'drop',column:0}));});
test('winning lines identify their cells and end the game', () => {
  const diagonal = [0, 1, 1, 2, 4, 2, 2, 3, 4, 3, 5, 3, 3];
  const wins = [
    {name: 'vertical', moves: [3, 2, 3, 2, 3, 2, 3], cells: [3, 10, 17, 24]},
    {name: 'horizontal', moves: [0, 0, 1, 1, 2, 2, 3], cells: [0, 1, 2, 3]},
    {name: 'rising diagonal', moves: diagonal, cells: [0, 8, 16, 24]},
    {name: 'falling diagonal', moves: diagonal.map(column => 6 - column), cells: [6, 12, 18, 24]},
  ];
  for (const {name, moves, cells} of wins) {
    const state = replay(moves);
    assert.equal(state.status, 'win', name);
    assert.equal(state.winner, 1, name);
    assert.deepEqual(state.winningCells, cells, name);
    assert.deepEqual(getLegalActions(state), [], name);
    assert.throws(() => applyAction(state, {type: 'drop', column: 6}), /GAME_TERMINAL/, name);
  }
});
test('full board fixture is a draw',()=>{const s=replay([..."256606666150213215031050204254343233511444"].map(Number));assert.equal(s.ply,42);assert.equal(s.status,'draw');});
test('serialization and structural rejection',()=>{const s=replay([3,2,3]);assert.deepEqual(deserialize(serialize(s)),s);assert.throws(()=>deserialize({...s,ply:99}));const a=createInitialState();a.board[7]=1;a.ply=1;a.toMove=2;assert.throws(()=>deserialize(a),/GRAVITY/);assert.throws(()=>replay(Array(43).fill(1)));});
test('enumerate every legal action sequence through depth 5',()=>{let states=0;function walk(s,depth){states++;assert.deepEqual(deserialize(serialize(s)),s);if(!depth)return;for(const a of getLegalActions(s)){const n=applyAction(s,a);assert.equal(n.ply,s.ply+1);walk(n,depth-1);}}walk(createInitialState(),5);assert.equal(states,19608);});
test('1000 seeded legal playouts replay identically',()=>{let seed=34821;const random=()=>{seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return(seed>>>0)/4294967296;};for(let game=0;game<1000;game++){let s=createInitialState();const cols=[];while(s.status==='active'){const a=getLegalActions(s);const chosen=a[Math.floor(random()*a.length)];cols.push(chosen.column);s=applyAction(s,chosen);assert.deepEqual(deserialize(serialize(s)),s);}assert.deepEqual(replay(cols),s);}});
