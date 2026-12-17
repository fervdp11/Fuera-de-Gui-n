import { frontierMap } from './public/frontier-map.js';
import { randomInt } from './random.js';

function frontierRequire(condition,message) {
  if (!condition) throw new Error(message);
}

export function startFrontier(ids,cycle,objective='dominio',map='mundo') {
  const roster = cycle(ids);
  const owners = roster.length === 2 ? [...roster,null] : roster;
  const initial = ({2:40,3:35,4:30,5:25,6:20})[ids.length];
  const tiles = Array.from({length:frontierMap(map).territories.length},()=>({owner:null,units:1}));
  for (const [index,tile] of cycle(tiles.map((_,i)=>i)).entries()) tiles[tile].owner = owners[index % owners.length];
  if (owners.includes(null)) {
    const neutral = cycle(tiles.map((_,i)=>i).filter(i=>tiles[i].owner===null));
    for (let i=0;i<40-neutral.length;i++) tiles[neutral[i%neutral.length]].units++;
  }
  const setup = Object.fromEntries(ids.map(id=>[id,initial-tiles.filter(t=>t.owner===id).length]));
  const missionPairs = cycle(map==='españa' ? [[0,6],[7,8],[10,11],[12,14],[14,16]] : [[0,4],[1,3],[2,5],[0,2],[3,5]]);
  const missions = objective==='misiones' ? Object.fromEntries(roster.map((id,i)=>[
    id, i===5 ? {size:20,fortified:12} : {regions:missionPairs[i],size:16},
  ])) : {};
  const state = {
    roster,tiles,setup,objective,map,missions, hands:Object.fromEntries(ids.map(id=>[id,[]])),
    deck:cycle([...tiles.keys(),tiles.length,tiles.length+1]),discard:[],trades:0,revision:0,
    turn:roster[0],queue:roster.slice(1),step:'setup',round:0,log:[],reserve:setup[roster[0]],
  };
  return state;
}
const frontierName = (state,index) => frontierMap(state.map).territories[index]?.name;
const frontierOwned = (state,id) => state.tiles.filter(tile=>tile.owner===id).length;
const frontierReserve = (state,id) => Math.max(3,Math.floor(frontierOwned(state,id)/3)) +
  frontierMap(state.map).regions.reduce((bonus,region,i) => bonus + (ownsFrontierRegion(state,id,i) ? region.bonus : 0),0);
const frontierKind = (state,index) => index >= state.tiles.length ? 3 : index % 3;
function frontierLog(state,entry) { state.log = [...state.log,entry].slice(-30); }

function nextFrontierTurn(state,cycle,setup=false) {
  state.queue = state.queue.filter(id=>frontierOwned(state,id) && (!setup || state.setup[id]>0));
  if (setup && state.queue.length) {
    state.turn = state.queue.shift();
    state.reserve = state.setup[state.turn];
    return;
  }
  if (setup || !state.queue.length) {
    state.queue = state.roster.filter(id=>frontierOwned(state,id));
    state.round++;
  }
  state.turn = state.queue.shift();
  state.step = 'reinforce';
  state.reserve = frontierReserve(state,state.turn);
  state.captured = false;
  state.roll = null;
}
function frontierCard(state,cycle) {
  if (!state.deck.length) { state.deck = cycle(state.discard); state.discard = []; }
  const card = state.deck.pop();
  if (card !== undefined) state.hands[state.turn].push(card);
}
function frontierCanExchange(state,cards) {
  const types = cards.map(card=>frontierKind(state,card)).filter(kind=>kind!==3);
  return new Set(types).size === 1 || new Set(types).size === types.length || !types.length;
}
function exchangeFrontierCards(state,id,cards) {
  frontierRequire(Array.isArray(cards) && cards.length===3 && new Set(cards).size===3 &&
    cards.every(card=>state.hands[id].includes(card)) && frontierCanExchange(state,cards),'Elige tres cartas del mismo cuerpo o tres cuerpos distintos. El comodín sustituye a cualquiera.');
  for (const card of cards) state.hands[id].splice(state.hands[id].indexOf(card),1);
  state.discard.push(...cards);
  const gains = [4,6,8,10,12,15];
  const units = gains[state.trades] ?? 15 + (state.trades-5)*5;
  state.trades++;
  state.reserve += units;
  const territory = cards.find(card=>state.tiles[card]?.owner===id);
  if (territory !== undefined) state.tiles[territory].units += 2;
  frontierLog(state,{by:id,text:'Canje de cartas +' + units + ' refuerzos'});
}
const frontierRoll = count => Array.from({length:count},()=>1+randomInt(6)).sort((a,b)=>b-a);

export function moveFrontier(state,id,action,cycle) {
  frontierRequire(state.turn===id && !state.winner,'El turno es de otro jugador.');
  const {move,from,to,amount} = action;
  const origin = Number.isInteger(from) ? state.tiles[from] : null;
  const target = Number.isInteger(to) ? state.tiles[to] : null;
  const isPositive = Number.isSafeInteger(amount) && amount>0;
  if (move==='exchange') {
    frontierRequire(state.step!=='spoils' || state.hands[id].length>=5,'Ya has terminado el canje tras la eliminación.');
    frontierRequire(['reinforce','spoils'].includes(state.step),'Solo puedes canjear cartas en la fase de refuerzo.');
    return exchangeFrontierCards(state,id,action.cards);
  }
  if (move==='deploy') {
    frontierRequire(['setup','reinforce','spoils'].includes(state.step) && target?.owner===id && isPositive && amount<=state.reserve,'Elige un territorio propio y una cantidad válida.');
    if (state.step!=='setup') frontierRequire(state.hands[id].length<5,'Canjea las cartas obligatorias antes de colocar tus tropas.');
    target.units+=amount;
    state.motion={to,amount,kind:'deploy',revision:state.revision};
    state.reserve-=amount;
    if (state.step==='setup') state.setup[id]=state.reserve;
    return;
  }
  if (move==='advance') {
    frontierRequire(!state.occupation,'Completa la ocupación antes de seguir.');
    if (state.step==='setup' || state.step==='reinforce' || state.step==='spoils') {
      frontierRequire(state.reserve===0 && (state.step==='setup' || state.hands[id].length<5),'Coloca todos tus refuerzos y realiza los canjes obligatorios.');
      if (state.step==='setup') return nextFrontierTurn(state,cycle,true);
      state.step='attack';
      return;
    }
    if (state.step==='attack') {
      if (state.captured) frontierCard(state,cycle);
      state.step='fortify';
      return;
    }
    if (state.step==='fortify') return nextFrontierTurn(state,cycle);
  }
  if (move==='attack' || move==='blitz') {
    frontierRequire(state.step==='attack' && !state.occupation && origin?.owner===id && target && target.owner!==id &&
      frontierMap(state.map).adjacent(from,to) && isPositive && amount<=Math.min(3,origin.units-1),'Elige dos fronteras vecinas y entre uno y tres dados, dejando una tropa atrás.');
    const initialAttack = origin.units;
    const initialDefense = target.units;
    let attacker, defender, rolls = 0;
    do {
      attacker = frontierRoll(Math.min(amount,origin.units-1));
      defender = frontierRoll(Math.min(2,target.units));
      for (let i=0;i<Math.min(attacker.length,defender.length);i++) {
        if (attacker[i]>defender[i]) target.units--;
        else origin.units--;
      }
      rolls++;
    } while (move==='blitz' && rolls<250 && origin.units>1 && target.units>0);
    state.roll={from,to,attacker,defender,rolls,revision:state.revision,lostAttack:initialAttack-origin.units,lostDefense:initialDefense-target.units};
    frontierLog(state,{by:id,text:'Ataque a ' + frontierName(state,to)});
    if (!target.units) state.occupation={from,to,min:attacker.length,defeated:target.owner};
    return;
  }
  if (move==='occupy') {
    const capture = state.occupation;
    frontierRequire(capture && isPositive && amount>=capture.min && amount<state.tiles[capture.from].units,'Traslada el mínimo indicado y deja una tropa en el origen.');
    state.tiles[capture.from].units-=amount;
    Object.assign(state.tiles[capture.to],{owner:id,units:amount});
    state.occupation=null;
    state.captured=true;
    state.motion={from:capture.from,to:capture.to,amount,kind:'capture',revision:state.revision};
    frontierLog(state,{by:id,text:'Conquista ' + frontierName(state,capture.to)});
    if (capture.defeated && !frontierOwned(state,capture.defeated)) {
      state.hands[id].push(...state.hands[capture.defeated]);
      state.hands[capture.defeated]=[];
      if (state.hands[id].length>=6) state.step='spoils';
    }
    if (frontierOwned(state,id)===state.tiles.length || state.roster.length===2 && !state.roster.some(member=>member!==id && frontierOwned(state,member))) state.winner=id;
    return;
  }
  if (move==='fortify') {
    frontierRequire(state.step==='fortify' && origin?.owner===id && target?.owner===id && frontierMap(state.map).adjacent(from,to) &&
      isPositive && amount<origin.units,'Mueve tropas entre dos territorios propios contiguos y deja una en el origen.');
    origin.units-=amount;
    target.units+=amount;
    state.motion={from,to,amount,kind:'fortify',revision:state.revision};
    frontierLog(state,{by:id,text:'Fortifica ' + frontierName(state,to)});
    return nextFrontierTurn(state,cycle);
  }
  throw new Error('Movimiento no disponible.');
}
export function quitFrontier(state,id,active,cycle) {
  for (const tile of state.tiles) if (tile.owner===id) { tile.owner=null; tile.units=Math.max(1,tile.units); }
  state.discard.push(...state.hands[id]);
  state.hands[id]=[];
  state.queue=state.queue.filter(player=>player!==id);
  if (active.length===1) { state.winner=active[0]; return; }
  if (state.turn===id) {
    if (state.occupation) state.tiles[state.occupation.to].units=1;
    state.occupation=null;
    nextFrontierTurn(state,cycle,state.step==='setup');
  }
}
const ownsFrontierRegion = (state,id,region) => frontierMap(state.map).territories.every(tile=>tile.region!==region || state.tiles[tile.id].owner===id);
export function frontierMissionWon(state,id) {
  const mission = state.missions?.[id];
  if (!mission || state.step==='setup' || state.occupation || frontierOwned(state,id)<mission.size) return false;
  return mission.regions
    ? mission.regions.every(region=>ownsFrontierRegion(state,id,region))
    : state.tiles.filter(tile=>tile.owner===id&&tile.units>=2).length>=mission.fortified;
}
export function frontierView(state,id) {
  return {
    continents:Object.fromEntries(state.roster.map(player=>[player,frontierMap(state.map).regions.map((_,index)=>index).filter(index=>ownsFrontierRegion(state,player,index))])),
    map:state.map ?? 'mundo',objective:state.objective,mission:state.missions?.[id],revision:state.revision,roster:state.roster,tiles:state.tiles,turn:state.turn,step:state.step,round:state.round,reserve:state.reserve,
    cards:state.hands[id] ?? [], counts:Object.fromEntries(Object.entries(state.hands).map(([key,cards])=>[key,cards.length])),
    trades:state.trades,roll:state.roll,motion:state.motion,occupation:state.occupation,log:state.log,winner:state.winner,
  };
}
