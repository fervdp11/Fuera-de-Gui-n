import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { maskQuestion, mediaPoints, revealsQuestion, startGame, gameAction, gameView } from '../engine.js';

let origin;
let server;
let directory;
const clients = [];
const names = ['Fer','Lucas','Ángel','Jorge','Elena','Nuria','Dani','Ana','Julia','Marcos','Sara','Clara','Iván','Marta','Mario','Inés'];
const phrase = '¿Qué porcentaje de personas sobreviviría una semana sin Internet?';
const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
async function wait(condition, label = 'estado de la partida', ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const value = condition();
    if (value) return value;
    await pause(15);
  }
  throw new Error('No llegó ' + label);
}
before(async () => {
  directory = await mkdtemp(join(tmpdir(),'fuera-prueba-'));
  server = spawn(process.execPath,['server.js'],{ cwd:new URL('..',import.meta.url), env:{ ...process.env,PORT:'0',HOST:'127.0.0.1',DATA_FILE:join(directory,'stats.json') } });
  server.stderr.on('data',data => process.stderr.write(data));
  const [message] = await once(server.stdout,'data');
  origin = String(message).trim().split(' · ')[1];
});
after(async () => {
  for (const client of clients) client.connection?.abort();
  if (server) { server.kill(); await once(server,'exit'); }
  if (directory) await rm(directory,{ recursive:true, force:true });
});
async function api(path, body, token) {
  const response = await fetch(origin + '/api/' + path,{
    method:body === undefined ? 'GET' : 'POST',
    headers:{ ...(body === undefined ? {} : { 'Content-Type':'application/json' }), ...(token ? { Authorization:'Bearer ' + token } : {}) },
    body:body === undefined ? undefined : JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}
async function open(client) {
  client.connection?.abort();
  const control = client.connection = new AbortController();
  const response = await fetch(origin + '/api/events?room=' + client.room,{
    headers:{ Authorization:'Bearer ' + client.token },signal:control.signal,
  });
  assert.equal(response.status,200);
  const reader = response.body.getReader();
  void (async () => {
    const decode = new TextDecoder();
    let pending = '';
    try {
      while (!control.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        pending += decode.decode(value,{ stream:true });
        let index;
        while ((index = pending.indexOf('\n\n')) >= 0) {
          const message = pending.slice(0,index);
          pending = pending.slice(index + 2);
          const kind = message.match(/^event: (.+)/m)?.[1];
          const data = message.match(/^data: (.+)/m)?.[1];
          if (!kind || !data) continue;
          const json = JSON.parse(data);
          client.events.push({ kind,data:json });
          if (kind === 'state') client.state = json;
        }
      }
    } catch (error) {
      if (!control.signal.aborted) throw error;
    }
  })();
  await wait(() => client.state);
}
async function session(game,count,config = {}, mode = 'individual', others = []) {
  const group = await Promise.all(names.slice(0,count).map(async name => {
    const profile = await api('profile',{ name });
    const client = {
      ...profile, state:null, events:[],
      act(type,body) { return api('action',{ type,room:this.room,phase:this.state?.game?.serial,...body },this.token); },
      send(value) { return this.act('submit',{ value }); },
    };
    clients.push(client);
    return client;
  }));
  const [host,...guests] = group;
  const { code } = await api('create',{ name:'Pruebas',selected:[game],public:true,password:'escena' },host.token);
  for (const client of group) client.room = code;
  assert.ok((await api('rooms')).some(row => row.code === code));
  await assert.rejects(api('join',{ code,password:'otra' },guests[0].token),/contraseña/);
  await Promise.all(guests.map(client => api('join',{ code,password:'escena' },client.token)));
  await Promise.all(group.map(open));
  await wait(() => group.every(client => client.state.players.every(player => player.online)));
  await host.act('settings',{ rules:{ [game]:{ rounds:1, ...config } },mode,selected:[game,...others] });
  await host.act('start');
  await wait(() => group.every(client => client.state.game?.game === game));
  await continueTo(group,['media','infiltrado','prefieres','probable','verdades','conexion'].includes(game) ? 'prepare' : ({ impostor:'clue',dibujo:'word',juicio:config.caseMode === 'personalizado' ? 'case' : 'trialIntro' })[game]);
  return group;
}
const current = client => client.state.game;
const phase = (group,phaseName) => wait(() => group.every(client => current(client)?.phase === phaseName),phaseName);
const expect = (group,id) => group.find(client => client.id === id);
const actives = group => group.filter(client => current(client).canAct);
async function submitAll(group, responseFor) {
  const active = actives(group);
  assert.ok(active.length);
  for (const client of active) await client.send(responseFor(client));
}
async function continueTo(group,next) {
  await group[0].act('skip');
  return phase(group,next);
}
async function end(group) {
  await Promise.all(group.map(client => client.act('leave').catch(() => {})));
  for (const client of group) client.connection.abort();
}

test('fórmula de la media, privacidad del enmascarado y similitud',() => {
  assert.deepEqual([0,5,10,20,50,100].map(mediaPoints),[1000,857,729,512,125,0]);
  for (const disclosure of [0,14,30,45]) {
    const masked = maskQuestion(phrase,disclosure);
    assert.equal(masked.length,phrase.length);
    assert.notEqual(masked,phrase);
    assert.match(masked,/^¿[\s\S]+\?$/);
    for (const [i,word] of phrase.split(' ').entries()) assert.equal(masked.split(' ')[i].length,word.length);
  }
  assert.ok(revealsQuestion('porcentaje personas sobreviviría semana internet',phrase));
  assert.equal(revealsQuestion('Uso Internet para estudiar',phrase),false);
});
test('La media humana: votos privados, confirmación única y torneo',async () => {
  const group = await session('media',3,{},'torneo',['conexion']);
  const [host,first,last] = group;
  await assert.rejects(first.act('skip'),/pendientes/);
  await submitAll(group,()=>phrase);
  await phase(group,'answer');
  await first.send(40);
  await wait(() => current(first).done && current(last).progress === 1);
  assert.ok(!JSON.stringify(current(last)).includes('"value":40'));
  await assert.rejects(first.send(45),/confirmado/);
  await last.send(60);
  await host.send(50);
  await phase(group,'result');
  assert.equal(current(host).result.media,50);
  assert.equal(current(host).score[first.id],729);
  await continueTo(group,'summary');
  assert.equal(current(host).next,'conexion');
  assert.equal(current(host).normal[first.id],25);
  await host.act('next');
  await phase(group,'intro');
  await continueTo(group,'prepare');
  await end(group);
});
test('El infiltrado: permisos, continuidad del rol y victoria',async () => {
  const group = await session('infiltrado',4,{ debate:8 });
  const [host] = group;
  await submitAll(group,()=>phrase);
  await phase(group,'answer');
  const [innocentA,innocentB] = group.filter(client=>current(client).role==='Inocente');
  const spy = group.find(client => current(client).role === 'Infiltrado');
  assert.ok(group.some(client=>current(client).role==='Creador'));
  assert.notEqual(current(spy).question,phrase);
  assert.ok(!JSON.stringify(current(spy)).includes(phrase));
  assert.equal(current(innocentA).question,phrase);
  await submitAll(group,() => 45);
  await phase(group,'debate');
  await assert.rejects(innocentA.act('chat',{ text:phrase }),/revela/);
  await innocentA.act('chat',{ text:'Uso Internet para estudiar.' });
  await continueTo(group,'vote');
  await submitAll(group,client => client.id === innocentA.id ? innocentB.id : client.id === innocentB.id ? spy.id : innocentA.id);
  await phase(group,'result');
  await continueTo(group,'prepare');
  assert.ok(current(innocentA).eliminated.includes(innocentA.id));
  assert.equal(current(spy).role,'Infiltrado');
  assert.equal(current(host).score[spy.id],100);
  await submitAll(group,()=> '¿Qué porcentaje de animales conseguiría aprender a bailar?');
  await phase(group,'answer');
  await submitAll(group,() => 65);
  await phase(group,'debate');
  await assert.doesNotReject(innocentA.act('chat',{ text:'Mensaje de espectador' }));
  assert.ok(!current(host).messages.some(msg => msg.text === 'Mensaje de espectador'));
  await continueTo(group,'vote');
  await submitAll(group,client => client.id === innocentB.id ? spy.id : innocentB.id);
  await phase(group,'result');
  assert.equal(current(host).score[spy.id],1900);
  await continueTo(group,'summary');
  assert.deepEqual(current(host).winners,[spy.id]);
  assert.equal(current(spy).hiddenHistory.length,2);
  assert.equal(current(spy).hiddenHistory[0].question,phrase);
  await end(group);
});
test('El impostor clásico: pistas privadas, empate y última oportunidad',async () => {
  const group = await session('impostor',3,{ category:'comida',customWords:'naranja',lastGuess:'victoria' });
  const [host] = group;
  const spy = group.find(client => current(client).role === 'Impostor');
  const civil = group.find(client => current(client).role === 'Inocente');
  assert.equal(current(civil).question,'naranja');
  assert.ok(!JSON.stringify(current(spy)).includes('naranja'));
  for (let turn = 0; turn < 3; turn++) {
    await wait(() => actives(group).length === 1);
    const [clue] = actives(group);
    if (turn === 0) await assert.rejects(clue.send('naranja'),/palabra secreta/);
    const serial = current(clue).serial;
    await clue.send('fruta');
    await wait(() => group.every(client => current(client).serial !== serial));
  }
  await phase(group,'debate');
  await continueTo(group,'vote');
  await submitAll(group,client => group[(group.indexOf(client)+1) % group.length].id);
  await phase(group,'result');
  assert.equal(current(host).result.runoff.length,3);
  await continueTo(group,'vote');
  await submitAll(group,client => client.id !== spy.id ? spy.id : civil.id);
  await phase(group,'lastGuess');
  await spy.send('Naránja');
  await phase(group,'result');
  assert.equal(current(host).result.guessed,true);
  await continueTo(group,'summary');
  assert.deepEqual(current(host).winners,[spy.id]);
  await end(group);
});
test('Dibujo: selección privada, trazos, deshacer/rehacer, reconexión y normalización de aciertos',async () => {
  const group = await session('dibujo',2,{ customWords:'limón,árbol,nuez',wordMode:'aleatorias' });
  const [host] = actives(group);
  const guest = group.find(client=>client!==host);
  const choice = current(host).choices[0];
  assert.ok(!current(guest).choices);
  await host.send(choice);
  await phase(group,'drawing');
  assert.notEqual(current(guest).question,choice);
  await host.act('draw',{ tool:'stroke', points:[[.2,.3],[.4,.5]], color:'#29193f',size:5 });
  await wait(() => guest.events.some(event => event.kind === 'draw' && event.data.cursor === 1));
  await host.act('draw',{ tool:'undo' });
  await wait(() => guest.events.some(event => event.kind === 'draw' && event.data.cursor === 0));
  await host.act('draw',{ tool:'redo' });
  await assert.rejects(guest.act('draw',{ tool:'clear' }),/turno/);
  const checkpoint = guest.events.length;
  await open(guest);
  const snapshot = await wait(() => guest.events.slice(checkpoint).find(event => event.kind === 'canvas'));
  assert.equal(snapshot.data.cursor,1);
  await guest.act('chat',{ text:choice.normalize('NFD').replace(/\p{M}/gu,'').toUpperCase() });
  await phase(group,'result');
  assert.ok(current(host).result.title.includes(choice));
  assert.ok(!current(guest).messages.some(msg => msg.text.toLowerCase() === choice.toLowerCase()));
  await continueTo(group,'word');
  assert.ok(current(guest).choices.length === 3);
  await end(group);
});
test('¿Qué prefieres?: preguntas propias, anonimato y predicciones',async () => {
  const group = await session('prefieres',2,{ questions:1,limit:1,anonymous:true,scoring:'predicción' });
  await submitAll(group,client => [[client.name + ' viaja',client.name + ' vuela']]);
  await phase(group,'answer');
  assert.ok(current(group[0]).options[0].endsWith('viaja'));
  await submitAll(group,() => ({ choice:'0',predict:'0' }));
  await phase(group,'result');
  assert.equal(current(group[0]).result.rows[0].percent,100);
  assert.equal(current(group[0]).result.rows[0].players,undefined);
  await continueTo(group,'summary');
  assert.equal(current(group[0]).score[group[1].id],250);
  await end(group);
});
test('¿Quién es más probable?: preguntas de cada jugador, voto propio y modo social',async () => {
  const group = await session('probable',3,{ questions:1,limit:1,selfVote:false,author:true,scoring:'social' });
  await submitAll(group,client => ['construya un robot ' + client.name]);
  await phase(group,'answer');
  const [host] = group;
  await assert.rejects(host.send({ choice:host.id }),/opción/);
  assert.ok(current(host).author);
  await submitAll(group,client => ({ choice:group.find(other => other !== client).id }));
  await phase(group,'result');
  assert.equal(current(host).result.rows.find(row => row.player === host.id).value,2);
  await continueTo(group,'summary');
  assert.ok(current(host).social);
  await end(group);
});
test('Dos verdades: preparación simultánea y mentira protegida',async () => {
  const group = await session('verdades',3,{ debate:false });
  await submitAll(group,() => [['Nunca vi una ballena','Una vez salté en paracaídas','Mi mentira parece verdad']]);
  await phase(group,'vote');
  const [host] = group;
  assert.deepEqual(current(host).statements.toSorted(),['Mi mentira parece verdad','Nunca vi una ballena','Una vez salté en paracaídas'].toSorted());
  assert.equal(current(group[1]).lie,undefined);
  await submitAll(group,client => current(client).statements.indexOf('Mi mentira parece verdad'));
  await phase(group,'result');
  assert.ok(group.filter(client=>client.id!==current(host).author).every(client=>current(host).score[client.id]===300));
  await end(group);
});
test('Conexión mental: equivalencias, distancia de edición y puntuación',async () => {
  const group = await session('conexion',4,{ unanimous:false });
  await submitAll(group,()=> 'Di un tipo de animal');
  await phase(group,'answer');
  await submitAll(group,client => ({ Fer:'tiburón',Lucas:'Tiburón', Ángel:'Tiburon', Jorge:'Tiburonf' })[client.name]);
  await phase(group,'merge');
  await submitAll(group,() => [true]);
  await phase(group,'result');
  assert.equal(current(group[0]).result.rows[0].value,4);
  assert.equal(current(group[0]).score[group[1].id],300);
  await end(group);
});
test('El juicio absurdo: reparto de papeles, juicio personalizado y premios',async () => {
  const group = await session('juicio',6,{ caseMode:'personalizado',caseWriter:'anfitrión',humanJudge:true,witnesses:false,awards:true });
  const [host] = group;
  await actives(group)[0].send('Se comió las patatas que eran de todos.');
  await phase(group,'trialIntro');
  const roles = current(host).roles;
  assert.equal(roles.Jurado.length,2);
  assert.match(current(host).question,/patatas/);
  await submitAll(group,()=>true);
  await phase(group,'testimony');
  while (current(host).phase==='testimony') {
    const scene = current(host);
    const actor = expect(group,scene.speakers[0]);
    const spectator = group.find(member=>member!==actor);
    assert.ok(scene.deadline>Date.now());
    if (scene.trialTargets.length || scene.trialKey.startsWith('pregunta') && !scene.trialPrompt) {
      await assert.rejects(spectator.act('trial',{move:'speak',text:'Turno ajeno'}),/turno/);
      await actor.act('trial',{move:'speak',target:roles.Acusado,text:'¿Quién escondió la bolsa?'});
      await wait(() => group.every(client => current(client).serial !== scene.serial));
      assert.equal(current(host).speakers[0],roles.Acusado);
      await expect(group,roles.Acusado).act('trial',{move:'speak',text:'La bolsa estaba debajo del sofá.'});
      await wait(() => current(host).trialRecord.at(-1)?.kind==='respuesta');
      assert.equal(current(host).trialRecord.at(-2).kind,'pregunta');
      continue;
    }
    await actor.act('skip');
    await wait(() => group.every(client => current(client).serial !== scene.serial));
  }
  await phase(group,'verdict');
  await submitAll(group,client => ({ choice:client.id === roles.Jurado[0] ? 'culpable' : 'inocente', predict:'culpable' }));
  await phase(group,'judgeTie');
  await expect(group,roles.Juez).send('culpable');
  await phase(group,'awards');
  await submitAll(group,() => Array(4).fill(roles.Fiscalía));
  await phase(group,'result');
  assert.match(current(host).result.title,/culpable/);
  assert.ok(current(host).score[roles.Fiscalía] > 450);
  await continueTo(group,'summary');
  await end(group);
});
test('Cambio de anfitrión y recuperación del rol tras una recarga',async () => {
  const group = await session('infiltrado',4);
  const [host,...guests] = group;
  await submitAll(group,()=>phrase);
  await phase(group,'answer');
  const spy = group.find(client => current(client).role === 'Infiltrado');
  const role = current(host).role;
  const observer = group.find(client=>client!==host && client!==spy) ?? group[1];
  spy.connection.abort();
  await wait(() => !observer.state.players.find(item => item.id === spy.id).online);
  await open(spy);
  await wait(() => spy.state.players.find(item => item.id === spy.id).online);
  assert.equal(current(spy).role,'Infiltrado');
  host.connection.abort();
  await wait(() => guests.every(client => client.state.host !== host.id),'traspaso de anfitrión',6500);
  await open(host);
  await wait(() => host.state.host !== host.id && host.state.players.find(item => item.id === host.id).online);
  assert.equal(current(host).role,role);
  await end(group);
});

test('El servidor ignora plazos antiguos y rechaza respuestas de una fase anterior',() => {
  const members = ['anfitrión','invitadoA','invitadoB'];
  const room = {
    host:members[0],players:new Map(members.map(id => [id,{}])),rules:{ media:{rounds:2} },
    names:Object.fromEntries(members.map(id => [id,id])),chat:[],sequence:0,onGameEnd() {},
  };
  startGame(room,['media']);
  const original = room.game.serial;
  room.game.deadline = Date.now() - 3;
  gameAction(room,members[0],{ type:'skip',phase:original });
  const prep = room.game.serial;
  assert.equal(gameView(room,members[0]).deadline,null);
  assert.throws(() => gameAction(room,members[0],{ type:'submit',phase:original,value:'Mensaje atrasado' }),/fase/);
  for (const id of members) gameAction(room,id,{ type:'submit',phase:prep,value:'¿Hay vida en otros planetas?' });
  const answer = room.game.serial;
  room.game.deadline = Date.now() - 3;
  gameAction(room,members[0],{ type:'submit',phase:answer,value:73 });
  assert.equal(room.game.phase,'answer');
  for (const id of members.slice(1)) gameAction(room,id,{ type:'submit',phase:answer,value:73 });
  assert.equal(gameView(room,members[0]).result.media,73);
});

test('Sala completa de 16 participantes y respuestas con latencia desigual',async () => {
  const group = await session('media',16);
  const [host] = group;
  const overflow = await api('profile',{ name:'Fuera de aforo' });
  await assert.rejects(api('join',{ code:host.room,password:'escena' },overflow.token),/jugando/);
  await submitAll(group,()=> '¿Cuál será el porcentaje medio?');
  await phase(group,'answer');
  await Promise.all(group.map(async (client,i) => {
    await pause((i % 5) * 55);
    await client.send(i === 15 ? 48 : 20 + i * 4);
  }));
  await phase(group,'result');
  assert.equal(current(host).result.rows.length,16);
  assert.equal(current(host).result.media,48);
  await continueTo(group,'summary');
  const stats = await api('profile',undefined,group[7].token);
  assert.equal(stats.played,1);
  assert.equal(stats.wins,1);
  assert.equal(stats.byGame.media.best,1000);
  await end(group);
});

for (const seats of [4,8]) test(`Juicio completo con ${seats} participantes y veredicto de inocencia`,async () => {
  const group = await session('juicio',seats,{caseMode:'aleatorio',humanJudge:true,witnesses:true,awards:false,prediction:false});
  const [host] = group;
  const intro = current(host);
  assert.ok(intro.question);
  assert.ok(group.every(client=>current(client).role));
  await submitAll(group,()=>true);
  await phase(group,'testimony');
  while (current(host).phase==='testimony') {
    const scene = current(host);
    const actor = expect(group,scene.speakers[0]);
    const view = current(actor);
    if (view.trialTargets.length) {
      const target = view.trialTargets.at(-1);
      await actor.act('trial',{move:'speak',text:'¿Qué fue lo último que viste?',target});
      await wait(() => group.every(client => current(client).serial !== scene.serial));
      const witness = expect(group,target);
      await witness.act('trial',{move:'speak',text:'Vi que se apagaban las luces.'});
      await wait(() => current(host).trialRecord.at(-1)?.kind==='respuesta');
      assert.equal(current(host).trialRecord.at(-1).by,target);
      continue;
    }
    await actor.act('skip');
    await wait(() => group.every(client => current(client).serial !== scene.serial));
  }
  await phase(group,'verdict');
  await submitAll(group,()=>({choice:'inocente'}));
  await phase(group,'result');
  assert.match(current(host).result.title,/inocente/);
  assert.equal(current(host).question,intro.question);
  await continueTo(group,'summary');
  await end(group);
});
