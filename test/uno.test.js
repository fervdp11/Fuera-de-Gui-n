import {test} from 'node:test';
import assert from 'node:assert/strict';
import {startUno,moveUno,unoDeck,unoView,quitUno} from '../uno.js';
import {shuffle} from '../engine.js';
const identity=a=>[...a];
const card=(color,value,id=0)=>({id,color,value});
function fixture(a,b,c){return {players:['a','b','c'],hands:{a,b,c},deck:Array.from({length:25},(_,i)=>card('verde','3',100+i)),discard:[card('rojo','5',99)],color:'rojo',turn:'a',direction:1,revision:0,drawn:null,declared:null,catchable:null,challenge:null,winner:null,points:0};}
const play=(s,id,move,extra={})=>moveUno(s,id,{move,revision:s.revision,...extra},identity);
test('UNO clásico: 108 cartas, siete por jugador y manos privadas',()=>{
 const deck=unoDeck();assert.equal(deck.length,108);assert.equal(new Set(deck.map(c=>c.id)).size,108);assert.equal(deck.filter(c=>c.value==='+4').length,4);assert.equal(deck.filter(c=>c.value==='+2').length,8);
 for(let i=0;i<20;i++){const s=startUno(['a','b','c'],shuffle);assert.equal(s.discard.length,1);assert.notEqual(s.discard[0].value,'+4');assert.ok(s.players.every(id=>s.hands[id].length>=7));const v=unoView(s,'a');assert.equal(v.hands,undefined);assert.equal(v.deck,undefined);assert.deepEqual(v.hand,s.hands.a);}
});
test('UNO: turno, cartas inválidas, canto, denuncia y victoria',()=>{
 const s=fixture([card('rojo','1',1),card('rojo','2',2)],[card('azul','3',3)],[card('rojo','4',4)]);
 assert.throws(()=>play(s,'b','play',{card:3}),/turno/);assert.throws(()=>play(s,'a','play',{card:999}),/no se puede/);
 play(s,'a','declare');play(s,'a','play',{card:1});assert.equal(s.catchable,null);assert.equal(s.turn,'b');
 play(s,'b','draw');assert.equal(s.turn,'c');play(s,'c','play',{card:4});assert.equal(s.winner,'c');assert.ok(s.points>0);
 const t=fixture([card('rojo','1',1),card('rojo','2',2)],[card('azul','3',3)],[card('rojo','4',4)]);play(t,'a','play',{card:1});play(t,'c','catch');assert.equal(t.hands.a.length,3);assert.equal(t.catchable,null);
});
test('UNO: +4 impugnado, +2 no acumulable, robo y revisión',()=>{
 const s=fixture([card('comodín','+4',1),card('rojo','2',2)],[card('azul','3',3)],[card('rojo','4',4)]);
 play(s,'a','play',{card:1,color:'azul'});assert.equal(s.turn,'b');assert.equal(unoView(s,'b').challenge,true);assert.throws(()=>play(s,'b','play',{card:3}),/impugna/);play(s,'b','challenge');assert.equal(s.hands.a.length,5);assert.equal(s.turn,'b');
 assert.throws(()=>moveUno(s,'b',{move:'draw',revision:0},identity),/cambió/);
 const t=fixture([card('comodín','+4',1),card('verde','2',2)],[card('azul','3',3)],[card('rojo','4',4)]);play(t,'a','play',{card:1,color:'verde'});play(t,'b','challenge');assert.equal(t.hands.b.length,7);assert.equal(t.turn,'c');
 const d=fixture([card('rojo','+2',1),card('rojo','2',2)],[card('azul','+2',3)],[card('rojo','4',4)]);play(d,'a','play',{card:1});assert.equal(d.hands.b.length,3);assert.equal(d.turn,'c');
});
test('UNO: sólo puede jugarse la carta recién robada; privacidad y salida',()=>{
 const s=fixture([card('rojo','1',1)],[card('azul','3',3)],[card('rojo','4',4)]);s.deck.push(card('rojo','9',88));play(s,'a','draw');assert.equal(unoView(s,'b').drawn,null);assert.deepEqual(unoView(s,'a').playable,[88]);assert.throws(()=>play(s,'a','play',{card:1}),/no se puede/);play(s,'a','pass');assert.equal(s.turn,'b');quitUno(s,'b',identity);assert.equal(s.turn,'c');quitUno(s,'c',identity);assert.equal(s.winner,'a');
});
