import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startFrontier, moveFrontier, frontierView, frontierMissionWon } from '../frontier.js';
import { frontierAdjacent, frontierBridges, frontierTerritories } from '../public/frontier-map.js';
import { shuffledCycle } from '../engine.js';

const ordered = ids => [...ids];

test('Mapamundi de 42 territorios, rutas simétricas y salida aleatoria sin repetición entre ciclos',()=>{
  const visited = new Set([0]);
  for (const id of visited) for (const item of frontierTerritories) if (frontierAdjacent(id,item.id)) visited.add(item.id);
  assert.equal(visited.size,42);
  for (const [a,b] of frontierBridges) assert.ok(frontierAdjacent(a,b) && frontierAdjacent(b,a));
  for (let i=0;i<30;i++) {
    const order = shuffledCycle(['a','b','c'],'a');
    assert.notEqual(order[0],'a');
    assert.deepEqual(order.toSorted(),['a','b','c']);
  }
});

test('Campaña: despliegue, refuerzos, canje privado, conquista, ocupación, robo y fortificación',t=>{
  const board = startFrontier(['a','b'],ordered);
  const move = (id,command)=>moveFrontier(board,id,command,ordered);
  assert.equal(board.tiles.filter(p=>p.owner===null).length,14);
  assert.equal(board.tiles.filter(p=>p.owner===null).reduce((sum,p)=>sum+p.units,0),40);
  assert.throws(()=>move('b',{move:'deploy',to:1,amount:1}),/turno/);
  move('a',{move:'deploy',to:0,amount:board.reserve});
  move('a',{move:'advance'});
  move('b',{move:'deploy',to:1,amount:board.reserve});
  move('b',{move:'advance'});
  assert.equal(board.step,'reinforce');
  assert.equal(board.reserve,4);
  board.hands.a.push(0,3,6);
  assert.deepEqual(frontierView(board,'b').cards,[]);
  assert.equal(frontierView(board,'b').counts.a,3);
  move('a',{move:'exchange',cards:[0,3,6]});
  assert.equal(board.reserve,8);
  assert.equal(board.tiles[0].units,29);
  move('a',{move:'deploy',to:0,amount:8});
  move('a',{move:'advance'});
  const random = [5,4,3,0];
  t.mock.method(crypto,'getRandomValues',array=>{ array[0]=random.shift() ?? 0; return array; });
  board.tiles[1].units=1;
  move('a',{move:'attack',from:0,to:1,amount:3});
  assert.equal(board.occupation.min,3);
  assert.throws(()=>move('a',{move:'advance'}),/ocupación/);
  move('a',{move:'occupy',amount:3});
  assert.equal(board.tiles[1].owner,'a');
  move('a',{move:'advance'});
  assert.equal(board.hands.a.length,1);
  assert.equal(board.step,'fortify');
  move('a',{move:'fortify',from:0,to:1,amount:2});
  assert.equal(board.tiles[1].units,5);
  assert.equal(board.turn,'b');
});

test('Las cartas de misión son privadas y solo cuentan tras el despliegue',()=>{
  const board = startFrontier(['a','b','c'],ordered,'misiones');
  const view = frontierView(board,'a');
  assert.deepEqual(view.mission.regions,[0,4]);
  assert.equal(view.missions,undefined);
  assert.notDeepEqual(frontierView(board,'b').mission,view.mission);
  for (const {id,region} of frontierTerritories) if ([0,4].includes(region)) board.tiles[id].owner='a';
  assert.equal(frontierMissionWon(board,'a'),false);
  board.step='attack';
  assert.equal(frontierMissionWon(board,'a'),true);
  board.tiles[29].owner='c';
  assert.equal(frontierMissionWon(board,'a'),false);
});

for (const seats of [2,3,6]) test(`Campaña completa por conquista con ${seats} jugadores`,t=>{
  const roster = Array.from({length:seats},(_,index)=>String(index));
  const board = startFrontier(roster,ordered);
  const move = command => moveFrontier(board,board.turn,command,ordered);
  for (const player of roster) {
    assert.equal(board.turn,player);
    const home = board.tiles.findIndex(tile=>tile.owner===player);
    move({move:'deploy',to:home,amount:board.reserve});
    move({move:'advance'});
  }
  assert.equal(board.turn,roster[0]);
  let dice = [];
  t.mock.method(crypto,'getRandomValues',array=>{ array[0]=dice.shift() ?? 0; return array; });
  for (let turn=0;turn<360 && !board.winner;turn++) {
    const player = board.turn;
    const edge = index=>board.tiles.some((tile,next)=>tile.owner!==player && frontierAdjacent(index,next));
    const border = board.tiles.findIndex((tile,index)=>tile.owner===player && edge(index));
    if (board.hands[player].length>=5) {
      const cards = board.hands[player];
      let exchanged = false;
      for (let a=0;a<cards.length && !exchanged;a++) for (let b=a+1;b<cards.length && !exchanged;b++) for (let c=b+1;c<cards.length && !exchanged;c++) {
        try {
          move({move:'exchange',cards:[cards[a],cards[b],cards[c]]});
          exchanged = true;
        } catch (error) {
          if (!String(error).includes('Elige tres cartas')) throw error;
        }
      }
      assert.ok(exchanged);
    }
    move({move:'deploy',to:border,amount:board.reserve});
    move({move:'advance'});
    const target = board.tiles.findIndex((tile,index)=>tile.owner!==player && frontierAdjacent(border,index));
    if (player===roster[0]) {
      const amount = Math.min(3,board.tiles[border].units-1);
      while (!board.occupation) {
        dice = [...Array(amount).fill(5),...Array(Math.min(2,board.tiles[target].units)).fill(0)];
        move({move:'attack',from:border,to:target,amount});
      }
      move({move:'occupy',amount:board.occupation.min});
    }
    while (!board.winner && board.step==='spoils' && board.hands[player].length>=5) {
      const cards = board.hands[player];
      const combinations = cards.flatMap((first,a)=>cards.slice(a+1).flatMap((second,b)=>cards.slice(a+b+2).map(third=>[first,second,third])));
      assert.ok(combinations.some(set=>{
        try { move({move:'exchange',cards:set}); return true; }
        catch (error) { if (!String(error).includes('Elige tres cartas')) throw error; return false; }
      }));
    }
    if (!board.winner && board.step==='spoils') {
      move({move:'deploy',to:target,amount:board.reserve});
      move({move:'advance'});
    }
    if (!board.winner) {
      move({move:'advance'});
      move({move:'advance'});
    }
  }
  assert.ok(board.winner);
  if (seats>2) assert.ok(board.tiles.every(tile=>tile.owner===board.winner));
  else assert.ok(board.tiles.every(tile=>!tile.owner || tile.owner===board.winner));
});

test('España: 50 provincias, 17 comunidades, rutas conectadas y reglas de despliegue',async()=>{
 const {frontierMap}=await import('../public/frontier-map.js');const map=frontierMap('españa');assert.equal(map.territories.length,50);assert.equal(map.regions.length,17);assert.equal(new Set(map.territories.map(t=>t.name)).size,50);
 const visited=new Set([0]);for(const a of visited)for(const b of map.territories)if(map.adjacent(a,b.id)){visited.add(b.id);assert.ok(map.adjacent(b.id,a));}assert.equal(visited.size,50);
 const board=startFrontier(['a','b'],ordered,'dominio','españa');assert.equal(board.tiles.length,50);assert.equal(frontierView(board,'a').map,'españa');assert.equal(board.deck.length,52);
 for(const id of ['a','b']){moveFrontier(board,id,{move:'deploy',to:board.tiles.findIndex(t=>t.owner===id),amount:board.reserve},ordered);moveFrontier(board,id,{move:'advance'},ordered);}assert.equal(board.step,'reinforce');assert.ok(board.reserve>=3);
});
