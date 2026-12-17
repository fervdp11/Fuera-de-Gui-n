import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';

execFileSync(process.execPath,['scripts/build-worker.js']);
const { default:worker } = await import('../dist/server/index.js');

function d1() {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys=ON');
  sqlite.exec(readFileSync(new URL('../drizzle/0000_game.sql',import.meta.url),'utf8'));
  const pack = result => ({ meta:{ changes:result.changes } });
  return {
    prepare(sql) {
      return {
        bind(...args) {
          const prepared = sqlite.prepare(sql);
          return {
            first:async () => prepared.get(...args),
            all:async () => ({ results:prepared.all(...args) }),
            run:async () => pack(prepared.run(...args)),
            write:() => pack(prepared.run(...args)),
          };
        },
      };
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(stmt => stmt.write());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

function site() {
  const DB = d1();
  const fetch = async (path,body,token) => {
    const response = await worker.fetch(new Request('https://test.example' + path,{
      method:body === undefined ? 'GET' : 'POST',
      headers:{ ...(body === undefined ? {} : { 'Content-Type':'application/json' }), ...(token ? { Authorization:'Bearer ' + token } : {}), },
      body:body === undefined ? undefined : JSON.stringify(body),
    }),{ DB });
    return { status:response.status, data:(response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text()) };
  };
  const get = async (path,body,token) => {
    const {status,data} = await fetch(path,body,token);
    assert.ok(status < 300, JSON.stringify(data));
    return data;
  };
  async function room(game,names,password = '') {
    const profiles = await Promise.all(names.map(async name => ({ ...await get('/api/profile',{ name }),lease:crypto.randomUUID() })));
    const [host,...others] = profiles;
    const { code } = await get('/api/create',{ name:'Sala de prueba',selected:[game],password },host.token);
    if (password) assert.equal((await fetch('/api/join',{code,password:'otra'},others[0].token)).status,400);
    await Promise.all(others.map(profile => get('/api/join',{code,password},profile.token)));
    for (const profile of profiles) {
      profile.connect = lease => get('/api/connect',{room:code,lease},profile.token);
      await profile.connect(profile.lease);
      profile.state = (suffix = '') => get('/api/state?room=' + code + '&lease=' + profile.lease + suffix,undefined,profile.token);
      profile.action = (type,extra = {}) => get('/api/action',{ room:code,lease:profile.lease,type,...extra },profile.token);
      profile.send = (phase,value) => profile.action('submit',{ phase,value });
    }
    return { profiles,code,host };
  }
  return { get,fetch,room,DB };
}

test('Worker: partida de media, concurrencia, persistencia y recuperación de sesión',async () => {
  const game = site();
  const { host, profiles,code } = await game.room('media',['Fer','Una','Dos'],'secreto');
  assert.match(await game.get('/'),/data-transport="poll"/);
  assert.deepEqual(await game.get('/health'),{ ok:true });
  await host.action('settings',{rules:{ media:{rounds:1} }});
  await host.action('start');
  const [,player,guest] = profiles;
  const intro = await host.state();
  assert.equal(intro.state.game.phase,'intro');
  assert.equal((await host.state('&state=' + intro.key)).state,undefined);
  await host.action('skip',{ phase:intro.state.game.serial });
  const prep = (await host.state()).state.game.serial;
  for (const p of profiles) await p.send(prep,'¿Qué probabilidad hay de que llueva?');
  const phase = (await player.state()).state.game.serial;
  await Promise.all([player.send(phase,60),guest.send(phase,40),host.send(phase,50)]);
  const result = await host.state();
  assert.equal(result.state.game.result.media,50);
  await host.action('skip',{ phase:result.state.game.serial });
  const stats = await game.get('/api/profile',undefined,player.token);
  assert.equal(stats.played,1);
  assert.equal(stats.byGame.media.best,729);
  const old = player.lease;
  player.lease = crypto.randomUUID();
  await player.connect(player.lease);
  const stale = await game.fetch('/api/state?room=' + code + '&lease=' + old,undefined,player.token);
  assert.equal(stale.status,410);
  assert.equal((await player.state()).state.game.phase,'summary');
});

test('Worker: secretos del infiltrado y sincronización de dibujo con revisiones',async () => {
  const game = site();
  const { host,profiles } = await game.room('infiltrado',['Fer','Una','Dos','Tres']);
  await host.action('start');
  await host.action('skip',{ phase:(await host.state()).state.game.serial });
  const question = '¿Qué porcentaje de fantasmas conseguiría aparcar un coche?';
  const prep = (await host.state()).state.game.serial;
  for (const p of profiles) await p.send(prep,question);
  for (const profile of profiles) {
    const { state } = await profile.state();
    if (state.game.role === 'Infiltrado') assert.ok(!JSON.stringify(state).includes(question));
    else assert.equal(state.game.question,question);
  }
  const draw = await game.room('dibujo',['Dibuja','Adivina']);
  await draw.host.action('start');
  await draw.host.action('skip',{ phase:(await draw.host.state()).state.game.serial });
  const artist = (await draw.host.state()).state.game.canAct ? draw.host : draw.profiles[1];
  const other = draw.profiles.find(p=>p!==artist);
  const choices = (await artist.state()).state.game;
  assert.equal(choices.customDrawing,true);
  assert.equal(choices.deadline,null);
  await artist.send(choices.serial,'Una brújula roja');
  const canvas = await other.state();
  assert.equal(canvas.state.game.choices,undefined);
  await artist.action('draw',{ phase:canvas.canvasPhase,tool:'stroke',color:'#123456',size:4,points:[[.1,.2],[.4,.5]] });
  const updated = await other.state('&canvas=' + canvas.canvasPhase + '&draw=' + canvas.canvasVersion);
  assert.deepEqual(updated.strokes[0].entry.points,[[.1,.2],[.4,.5]]);
  await other.action('chat',{ phase:canvas.canvasPhase,text:'Una brújula roja' });
  assert.equal((await artist.state()).state.game.phase,'result');
});

test('Palabras aportadas: mínimo especial, reserva secreta y autor como espectador',async () => {
  const game = site();
  const dual = await game.room('dibujo',['Una','Dos']);
  await dual.host.action('settings',{rules:{dibujo:{wordMode:'jugadores'}}});
  await assert.rejects(dual.host.action('start'),/seleccionado/);
  const { host, profiles } = await game.room('dibujo',['Una','Dos','Tres']);
  await host.action('settings',{rules:{dibujo:{wordMode:'jugadores',rounds:1}}});
  await host.action('start');
  await host.action('skip',{phase:(await host.state()).state.game.serial});
  const vocabulary = [['barco','caballo','mecedora'],['nube','búho','farol'],['granero','vidriera','conejo']];
  const prep = (await host.state()).state.game;
  assert.equal(prep.questionCount,3);
  await Promise.all(profiles.map((profile,i)=>profile.send(prep.serial,vocabulary[i])));
  const frames = await Promise.all(profiles.map(profile=>profile.state()));
  const artistIndex = frames.findIndex(frame=>frame.state.game.canAct);
  const artist = profiles[artistIndex];
  const choice = frames[artistIndex].state.game.choices[0];
  const writerIndex = vocabulary.findIndex(bank=>bank.includes(choice));
  assert.notEqual(writerIndex,artistIndex);
  await artist.send(frames[artistIndex].state.game.serial,choice);
  const watching = (await profiles[writerIndex].state()).state.game;
  assert.equal(watching.sittingOut,true);
  assert.equal(watching.canGuess,false);
  assert.equal(watching.channel,'spectator');
  assert.equal((await profiles.find((_,i)=>i!==writerIndex && i!==artistIndex).state()).state.game.canGuess,true);
});

test('Juicio: el servidor bloquea a quien no tiene el turno incluso en modo libre',async () => {
  const game = site();
  const { host,profiles } = await game.room('juicio',['Capital','Fiscal','Defensa','Jurado','Juez']);
  await host.action('settings',{rules:{juicio:{caseMode:'aleatorio',freeTrial:true}}});
  await host.action('start');
  await host.action('skip',{phase:(await host.state()).state.game.serial});
  const intro = (await host.state()).state.game;
  for (const profile of profiles) await profile.send(intro.serial,true);
  const scene = (await host.state()).state.game;
  const prosecutor = profiles.find(profile=>profile.id===scene.roles.Fiscalía);
  const unauthorized = profiles.find(profile=>profile.id!==prosecutor.id);
  await assert.rejects(unauthorized.action('trial',{phase:scene.serial,move:'speak',text:'Quiero intervenir'}),/turno/);
  await assert.rejects(unauthorized.action('skip',{phase:scene.serial}),/avanzar/);
  await prosecutor.action('trial',{phase:scene.serial,move:'speak',text:'Presento el caso'});
  await prosecutor.action('trial',{phase:scene.serial,move:'speak',text:'Hay dos bolsas'});
  assert.deepEqual((await unauthorized.state()).state.game.trialRecord.map(line=>line.text),['Presento el caso','Hay dos bolsas']);

});

test('Lienzo alojado: agrupa cambios, deduplica un lote repetido y conserva el resultado',async () => {
  const game = site();
  const draw = await game.room('dibujo',['Una','Dos']);
  await draw.host.action('start');
  await draw.host.action('skip',{phase:(await draw.host.state()).state.game.serial});
  const host = (await draw.host.state()).state.game.canAct ? draw.host : draw.profiles[1];
  const other = draw.profiles.find(p=>p!==host);
  const choice = (await host.state()).state.game;
  await host.send(choice.serial,'Una ballena');
  const frame = await other.state();
  const stroke = {tool:'stroke',color:'#240021',size:5,group:1,points:[[.1,.2],[.4,.5]]};
  const command = {phase:frame.canvasPhase,ops:[{...stroke,op:1},{...stroke,op:2}]};
  const remote = host.action('draw',command);
  const first = await remote;
  assert.equal(first.drawState.at(-1).cursor,2);
  assert.equal((await host.action('draw',command)).drawState.length,0);
  await host.action('draw',{phase:frame.canvasPhase,ops:[{tool:'undo',op:3}]});
  let result = await other.state();
  assert.equal(result.canvas.cursor,0);
  await host.action('draw',{phase:frame.canvasPhase,ops:[{tool:'redo',op:4}]});
  await other.action('chat',{phase:frame.canvasPhase,text:'Una ballena'});
  result = await other.state();
  assert.equal(result.state.game.phase,'result');
  assert.equal(result.canvas.cursor,2);
});

test('Bingo sin reloj: voto mayoritario, abstención, sanción, línea, bingo y puntos de sala',async () => {
  const game = site();
  const { host,profiles } = await game.room('bingo',['A','B','C','D','E','F']);
  await host.action('start');
  await host.action('skip',{ phase:(await host.state()).state.game.serial });
  const ready = (await host.state()).state.game;
  assert.equal(ready.deadline,null);
  assert.equal(ready.phase,'prepare');
  for (const [i,p] of profiles.entries()) await p.send(ready.serial,Array.from({length:15},(_,j)=>'Palabra '+i+' '+j));
  const live = (await host.state()).state.game;
  const phase = live.serial;
  assert.equal(live.deadline,null);
  assert.equal(live.bingo.card.length,15);
  assert.ok(!(JSON.stringify((await profiles[1].state()).state.game).includes('Palabra 0 0')));
  await assert.rejects(host.action('bingo',{ phase,move:'line' }),/cinco/);
  for (let index=0;index<15;index++) {
    await host.action('bingo',{phase,move:'mark',index});
    const check = (await profiles[1].state()).state.game.bingo.checks[0].id;
    for (const [i,p] of profiles.slice(1).entries()) {
      await p.action('bingo',{phase,move:'vote',check,vote:index === 0 ? ['yes','yes','abstain','abstain','no'][i] : 'yes'});
    }
    if (index === 4) await host.action('bingo',{phase,move:'line'});
  }
  await host.action('bingo',{phase,move:'bingo'});
  const finished = (await host.state()).state;
  assert.equal(finished.roomScores[host.id],100);
  assert.equal(finished.roomScores[profiles[5].id],-8);
  assert.equal(finished.game.bingo.winner,host.id);
  await host.action('lobby');
  await host.action('settings',{selected:['media'],rules:{media:{rounds:1}}});
  await host.action('start');
  assert.equal((await profiles[5].state()).state.roomScores[profiles[5].id],-8);
});

test('El invitado retirado por inactividad puede volver a la sala activa sin acceder al turno',async () => {
  const game = site();
  const { host,profiles,code } = await game.room('media',['Fer','Una','Dos','Tres']);
  await host.action('start');
  await host.action('skip',{phase:(await host.state()).state.game.serial});
  const prep = (await host.state()).state.game.serial;
  for (const p of profiles) await p.send(prep,'¿Cuántas personas comen en casa?');
  const author = (await host.state()).state.game.author;
  const returning = profiles.slice(1).find(p=>p.id!==author);
  const DB = game.DB;
  const row = await DB.prepare('SELECT state FROM rooms WHERE code=?').bind(code).first();
  const state = JSON.parse(row.state);
  state.players.map.find(([id])=>id===returning.id)[1].last = 1;
  await DB.prepare('UPDATE rooms SET state=? WHERE code=?').bind(JSON.stringify(state),code).run();
  await DB.prepare('UPDATE presence SET seen=? WHERE room=? AND player=?').bind(1,code,returning.id).run();
  assert.equal((await host.state()).state.players.length,3);
  assert.equal((await game.get('/api/join',{code},returning.token)).code,code);
  await returning.connect(returning.lease);
  const reopened = (await returning.state()).state;
  assert.equal(reopened.players.length,4);
  assert.equal(reopened.game.notPlaying,true);
  assert.equal(reopened.game.canAct,false);
});

test('Preparación sin límite y retirada temporal de quien falta',async () => {
  const game = site();
  const { host,profiles,code } = await game.room('prefieres',['Fer','Una','Dos']);
  await host.action('settings',{rules:{prefieres:{questions:1}}});
  await host.action('start');
  await host.action('skip',{phase:(await host.state()).state.game.serial});
  const round = (await host.state()).state.game;
  assert.equal(round.deadline,null);
  await host.send(round.serial,[['Ver el mar','Ver la montaña']]);
  await profiles[1].send(round.serial,[['Volar','Ser invisible']]);
  assert.equal((await host.state()).state.game.phase,'prepare');
  await host.action('dismiss',{target:profiles[2].id});
  assert.equal((await host.state()).state.game.phase,'answer');
  await game.get('/api/join',{code},profiles[2].token);
  await profiles[2].connect(profiles[2].lease);
  assert.equal((await profiles[2].state()).state.game.notPlaying,true);
});

test('Campaña alojada: turno autoritativo, revisión caducada y puntos de sala al ganar',async () => {
  const game = site();
  const { host,profiles } = await game.room('frontera',['Una','Dos']);
  await host.action('start');
  await host.action('skip',{phase:(await host.state()).state.game.serial});
  const initial = (await host.state()).state.game;
  assert.equal(initial.deadline,null);
  assert.equal(initial.frontier.tiles.length,42);
  const actor = profiles.find(p=>p.id===initial.frontier.turn);
  const other = profiles.find(p=>p!==actor);
  const to = initial.frontier.tiles.findIndex(tile=>tile.owner===actor.id);
  const place = {phase:initial.serial,move:'deploy',revision:0,to,amount:initial.frontier.reserve};
  await assert.rejects(other.action('frontier',place),/turno/);
  await actor.action('frontier',place);
  await assert.rejects(actor.action('frontier',place),/tablero/);
  const deployed = (await actor.state()).state.game.frontier;
  await actor.action('frontier',{phase:initial.serial,move:'advance',revision:deployed.revision});
  await other.action('leave');
  const end = (await actor.state()).state;
  assert.equal(end.game.phase,'summary');
  assert.deepEqual(end.game.winners,[actor.id]);
});

test('El juicio tramita pruebas privadas, objeciones y resolución exclusiva del juez',async () => {
  const game = site();
  const { host,profiles } = await game.room('juicio',['A','B','C','D','E']);
  await host.action('settings',{rules:{juicio:{caseMode:'aleatorio'}}});
  await host.action('start');
  await host.action('skip',{phase:(await host.state()).state.game.serial});
  let hearing = (await host.state()).state.game;
  for (const profile of profiles) await profile.send(hearing.serial,true);
  hearing=(await host.state()).state.game;
  while (hearing.trialSection!=='Pruebas de la acusación') {
    await profiles.find(p=>p.id===hearing.speakers[0]).action('skip',{phase:hearing.serial});
    hearing=(await host.state()).state.game;
  }
  const lawyer = profiles.find(p=>p.id===hearing.roles.Fiscalía);
  const defense = profiles.find(p=>p.id===hearing.roles.Defensa);
  const judge = profiles.find(p=>p.id===hearing.roles.Juez);
  const own = (await lawyer.state()).state.game.caseFile.own;
  assert.equal(own.length,3);
  assert.deepEqual((await judge.state()).state.game.caseFile.own,[]);
  await lawyer.action('trial',{phase:hearing.serial,move:'exhibit',card:own[0].card,note:'Vincula la coartada con el registro del puerto.'});
  await defense.action('trial',{phase:hearing.serial,move:'object',card:own[0].card,reason:'Contradictoria'});
  await assert.rejects(host.action('skip',{phase:hearing.serial}),/objeción/);
  await assert.rejects(defense.action('trial',{phase:hearing.serial,move:'ruling',status:'excluida'}),/tribunal/);
  await judge.action('trial',{phase:hearing.serial,move:'ruling',status:'excluida'});
  assert.equal((await host.state()).state.game.caseFile.exhibits[0].status,'excluida');
});

test('Las tres mentiras ocupan posiciones distintas y el servidor mantiene privado su índice',async () => {
  const game = site();
  const { host,profiles } = await game.room('verdades',['A','B','C']);
  await host.action('settings',{rules:{verdades:{rounds:1,debate:false}}});
  await host.action('start');
  await host.action('skip',{phase:(await host.state()).state.game.serial});
  const prep = (await host.state()).state.game;
  const statement = ['Conozco una isla','He visto un pingüino','Cocino para cien'];
  for (const p of profiles) await p.send(prep.serial,[statement]);
  const slots = [];
  const authors = [];
  for (let i=0;i<3;i++) {
    const view = (await host.state()).state.game;
    assert.equal(view.phase,'vote');
    assert.equal(view.deadline,null);
    assert.equal(view.lie,undefined);
    assert.equal(view.statements.length,3);
    const lie = view.statements.indexOf(statement[2]);
    authors.push(view.author);
    slots.push(lie);
    for (const p of profiles.filter(p=>p.id!==view.author)) await p.send(view.serial,lie);
    await host.action('skip',{phase:(await host.state()).state.game.serial});
  }
  assert.equal(new Set(authors).size,3);
  assert.deepEqual(slots.toSorted(),[0,1,2]);
  assert.equal((await host.state()).state.game.phase,'summary');
});

test('Worker: UNO multijugador, secreto de manos, revisión y acción sincronizada',async()=>{
 const game=site();const {host,profiles}=await game.room('uno',['Uno','Dos']);await host.action('start');await host.action('skip',{phase:(await host.state()).state.game.serial});
 let views=await Promise.all(profiles.map(p=>p.state()));const turn=views.findIndex(v=>v.state.game.uno.turn===v.state.self);const g=views[turn].state.game;assert.equal(g.phase,'uno');assert.equal(g.uno.hand.length>=7,true);assert.equal(g.uno.hands,undefined);assert.equal(g.uno.deck,undefined);
 const action=g.uno.chooseStart?{move:'color',color:'azul'}:{move:'draw'};await profiles[turn].action('uno',{...action,phase:g.serial,revision:g.uno.revision});
 views=await Promise.all(profiles.map(p=>p.state()));assert.equal(views[0].state.game.uno.revision,1);assert.equal(views[1].state.game.uno.revision,1);
});
test('Worker: Risk España seleccionado por ajustes y mapa privado sincronizado',async()=>{
 const game=site();const {host,profiles}=await game.room('frontera',['Uno','Dos']);await host.action('settings',{rules:{frontera:{frontierMapMode:'españa'}}});await host.action('start');await host.action('skip',{phase:(await host.state()).state.game.serial});
 const views=await Promise.all(profiles.map(p=>p.state()));const turn=views.findIndex(v=>v.state.game.frontier.turn===v.state.self);const g=views[turn].state.game;assert.equal(g.frontier.map,'españa');assert.equal(g.frontier.tiles.length,50);const to=g.frontier.tiles.findIndex(t=>t.owner===views[turn].state.self);await profiles[turn].action('frontier',{phase:g.serial,revision:g.frontier.revision,move:'deploy',to,amount:1});const next=(await profiles[1-turn].state()).state.game.frontier;assert.equal(next.revision,1);assert.equal(next.tiles[to].units,g.frontier.tiles[to].units+1);
});
