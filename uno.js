// Classic 108-card rules. State is authoritative and opponents' hands stay private.
const unoColors=['rojo','amarillo','verde','azul'];
const unoCheck=(ok,message)=>{if(!ok)throw new Error(message);};
export function unoDeck(){
  const cards=[];const add=(color,value)=>cards.push({id:cards.length,color,value});
  for(const color of unoColors){add(color,'0');for(const value of ['1','2','3','4','5','6','7','8','9','salto','giro','+2']){add(color,value);add(color,value);}}
  for(let i=0;i<4;i++){add('comodín','comodín');add('comodín','+4');}return cards;
}
const unoStep=(s,id,n=1)=>s.players[(s.players.indexOf(id)+s.direction*n+s.players.length*4)%s.players.length];
const unoTop=s=>s.discard.at(-1);
function unoTake(s,id,count,shuffle){
  const result=[];for(let i=0;i<count;i++){
    if(!s.deck.length){const top=s.discard.pop();s.deck=shuffle(s.discard);s.discard=[top];}
    const card=s.deck.pop();if(!card)break;s.hands[id].push(card);result.push(card);
  }return result;
}
const unoMatch=(s,c)=>c.color==='comodín'||c.color===s.color||c.value===unoTop(s).value;
const unoPoints=c=>c.color==='comodín'?50:['salto','giro','+2'].includes(c.value)?20:Number(c.value);
function unoWin(s,id){s.winner=id;s.points=Object.entries(s.hands).filter(([p])=>p!==id).flatMap(([,h])=>h).reduce((n,c)=>n+unoPoints(c),0);}
export function startUno(ids,shuffle){
  const players=shuffle(ids);const s={players,hands:Object.fromEntries(ids.map(id=>[id,[]])),deck:shuffle(unoDeck()),discard:[],turn:players[0],direction:1,revision:0,drawn:null,declared:null,catchable:null,challenge:null,winner:null,points:0,notice:'Empieza la partida'};
  for(let i=0;i<7;i++)for(const id of players)unoTake(s,id,1,shuffle);
  let first=s.deck.pop();while(first.value==='+4'){s.deck=shuffle([first,...s.deck]);first=s.deck.pop();}s.discard.push(first);s.color=first.color;
  if(first.value==='salto')s.turn=unoStep(s,s.turn);
  if(first.value==='+2'){unoTake(s,s.turn,2,shuffle);s.turn=unoStep(s,s.turn);}
  if(first.value==='giro'){s.direction=-1;s.turn=players.at(-1);}
  if(first.value==='comodín'){s.color=null;s.chooseStart=true;}
  return s;
}
export function moveUno(s,id,a,shuffle){
  unoCheck(!s.winner&&s.players.includes(id),'No estás jugando.');unoCheck(a.revision===s.revision,'La mesa cambió. Vuelve a intentarlo.');
  const move=a.move;const hand=s.hands[id];
  if(move==='catch'){
    unoCheck(s.catchable&&s.catchable!==id,'No hay ningún UNO pendiente de denunciar.');const target=s.catchable;unoTake(s,target,2,shuffle);s.catchable=null;s.notice='UNO olvidado: dos cartas de penalización.';
  }else if(move==='declare'){
    unoCheck((s.turn===id&&hand.length===2&&!s.challenge&&!s.chooseStart)||(hand.length===1&&s.catchable===id),'Canta UNO al quedarte con una carta.');s.declared=id;if(s.catchable===id)s.catchable=null;s.notice='¡UNO!';
  }else{
    unoCheck(s.turn===id,'No es tu turno.');
    if(s.chooseStart){unoCheck(move==='color'&&unoColors.includes(a.color),'Elige el color inicial.');s.color=a.color;s.chooseStart=false;s.notice='Color inicial: '+a.color;}
    else if(s.challenge){
      unoCheck(['accept','challenge'].includes(move),'Acepta o impugna el +4.');const pending=s.challenge;s.challenge=null;s.catchable=null;
      if(move==='challenge'&&pending.illegal){unoTake(s,pending.by,4,shuffle);s.notice='Impugnación correcta: el jugador anterior roba cuatro.';}
      else {unoTake(s,id,move==='challenge'?6:4,shuffle);s.turn=unoStep(s,id);s.notice=move==='challenge'?'Impugnación fallida: robas seis.':'Robas cuatro y pierdes el turno.';}
      if(!s.hands[pending.by].length)unoWin(s,pending.by);
    }else if(move==='draw'){
      unoCheck(s.drawn===null,'Ya has robado. Juega esa carta o pasa.');s.catchable=null;const [card]=unoTake(s,id,1,shuffle);s.declared=null;
      if(card&&unoMatch(s,card)){s.drawn=card.id;s.notice='Carta robada: puedes jugarla o pasar.';}
      else{s.turn=unoStep(s,id);s.drawn=null;s.notice='Carta robada. Turno siguiente.';}
    }else if(move==='pass'){
      unoCheck(s.drawn!==null,'Primero debes robar.');s.catchable=null;s.drawn=null;s.declared=null;s.turn=unoStep(s,id);s.notice='Turno siguiente.';
    }else if(move==='play'){
      const c=hand.find(card=>card.id===a.card);unoCheck(c&&unoMatch(s,c)&&(s.drawn===null||s.drawn===c.id),'Esa carta no se puede jugar.');
      unoCheck(c.color!=='comodín'||unoColors.includes(a.color),'Elige un color para el comodín.');
      const illegal=c.value==='+4'&&hand.some(card=>card.color===s.color);
      s.catchable=null;hand.splice(hand.indexOf(c),1);s.discard.push(c);s.color=c.color==='comodín'?a.color:c.color;s.drawn=null;
      if(hand.length===1&&s.declared!==id)s.catchable=id;s.declared=null;s.notice=hand.length===1?'¡Última carta!':'Carta jugada: '+c.value;
      let next=unoStep(s,id);
      if(c.value==='giro'){s.direction*=-1;next=unoStep(s,id,s.players.length===2?2:1);}
      if(c.value==='salto')next=unoStep(s,id,2);
      if(c.value==='+2'){unoTake(s,next,2,shuffle);next=unoStep(s,id,2);}
      if(c.value==='+4')s.challenge={by:id,illegal};
      s.turn=next;if(!hand.length&&!s.challenge)unoWin(s,id);
    }else throw new Error('Acción de cartas desconocida.');
  }
  s.revision++;
}
export function quitUno(s,id,shuffle){
  if(!s.players.includes(id))return;const next=unoStep(s,id);s.deck=shuffle([...s.deck,...s.hands[id]]);delete s.hands[id];s.players=s.players.filter(p=>p!==id);
  if(s.catchable===id)s.catchable=null;if(s.declared===id)s.declared=null;if(s.challenge?.by===id||s.turn===id)s.challenge=null;
  if(s.turn===id){s.turn=next;s.drawn=null;}if(s.players.length===1)unoWin(s,s.players[0]);s.revision++;
}
export function unoView(s,id){return {players:s.players,counts:Object.fromEntries(s.players.map(p=>[p,s.hands[p].length])),hand:s.hands[id]??[],top:unoTop(s),color:s.color,turn:s.turn,direction:s.direction,revision:s.revision,drawn:s.turn===id?s.drawn:null,declared:s.declared,catchable:s.catchable,challenge:!!s.challenge,chooseStart:!!s.chooseStart,winner:s.winner,notice:s.notice,deckCount:s.deck.length,playable:s.turn===id&&!s.challenge&&!s.chooseStart?(s.hands[id]??[]).filter(c=>unoMatch(s,c)&&(s.drawn===null||s.drawn===c.id)).map(c=>c.id):[]};}
