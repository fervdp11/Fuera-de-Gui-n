import http from 'node:http';
import { randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { games, settings, gameSettings, faces, colors, accessories, shapes, frames, celebrations, defaults } from './public/catalog.js';
import { rule, clean, shuffle, startGame, gameAction, gameView, gameDeadline, canDismiss, advance, departures, chatAction, drawingBatch, updateDrawingHint, retireObsoleteMatch } from './engine.js';

import { updateProfile, guest, returnProfile, view, roomSettings, buildPlan } from './room-shared.js';

const root = dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const address = process.env.HOST ?? '0.0.0.0';
const file = resolve(process.env.DATA_FILE || resolve(root,'data','profiles.json'));
const maxRooms = Number(process.env.MAX_ROOMS ?? 100);
const maxProfiles = Number(process.env.MAX_PROFILES ?? 10000);
const rooms = new Map();
const profiles = new Map();
const rate = new Map();
const playerRoom = new Map();
const index = new Map();
const STATIC = {
  '/': ['index.html','text/html'],
  '/index.html': ['index.html','text/html'],
  '/style.css': ['style.css','text/css'],
  '/app.js': ['app.js','text/javascript'],
  '/canvas.js': ['canvas.js','text/javascript'],
  '/catalog.js': ['catalog.js','text/javascript'],
  '/hero.webp': ['hero.webp','image/webp'],
  ...Object.fromEntries(['media','infiltrado','impostor','dibujo','prefieres','probable','verdades','conexion','juicio','tribunal'].map(name=>['/'+name+'.webp',[name+'.webp','image/webp']])),
  '/uno.svg': ['uno.svg','image/svg+xml'],
  '/frontera.svg': ['frontera.svg','image/svg+xml'],
  '/frontier-map.js': ['frontier-map.js','text/javascript'],
  '/bingo.svg': ['bingo.svg','image/svg+xml'],
  '/favicon.svg': ['favicon.svg','image/svg+xml'],
};
try {
  for (const profile of JSON.parse(readFileSync(file,'utf8'))) {
    profiles.set(profile.token,profile);
    index.set(profile.id,profile);
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
let dirty = false;
function saveProfiles() {
  if (!dirty) return;
  try {
    mkdirSync(dirname(file),{ recursive:true });
    writeFileSync(file + '.tmp',JSON.stringify([...profiles.values()]),{ mode:0o600 });
    renameSync(file + '.tmp',file);
    dirty = false;
  } catch (error) {
    console.error('Error al guardar los perfiles:',error.message);
  }
}
function makeProfile(body) {
  rule(profiles.size < maxProfiles,'Se ha alcanzado el límite de perfiles de este servidor.');
  const profile = {
    id: randomBytes(9).toString('base64url'), token: randomBytes(32).toString('base64url'),
    name: 'Invitado', avatar: faces[0], color: colors[0], accessory: '', played:0, wins:0, byGame:{}, recent:[],
  };
  updateProfile(profile,body);
  profiles.set(profile.token,profile);
  index.set(profile.id,profile);
  return profile;
}
const headers = {
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
};
function response(res,status,payload) {
  res.writeHead(status,{ ...headers, 'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}
async function incoming(req) {
  rule(req.headers['content-type']?.split(';')[0] === 'application/json','Formato de solicitud inválido.');
  const parts = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    rule(size <= 32768,'La solicitud ocupa demasiado.');
    parts.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(parts).toString() || '{}');
  rule(body && typeof body === 'object' && !Array.isArray(body),'Solicitud inválida.');
  return body;
}
function throttle(key,max,interval) {
  const now = Date.now();
  let bucket = rate.get(key);
  if (!bucket || now >= bucket.until) {
    bucket = { until:now + interval, count:0 };
    rate.set(key,bucket);
  }
  rule(++bucket.count <= max,'Demasiadas acciones. Espera un momento.');
}
function roomCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code;
  do code = Array.from({ length:6 },() => alphabet[randomInt(alphabet.length)]).join('');
  while (rooms.has(code));
  return code;
}
function passwordFor(value) {
  if (!value) return null;
  const password = clean(value,64);
  const salt = randomBytes(16);
  return { salt, hash:scryptSync(password,salt,32) };
}
function checkPassword(room,value) {
  if (!room.password) return true;
  return timingSafeEqual(room.password.hash,scryptSync(typeof value === 'string' ? value.trim().slice(0,64) : '',room.password.salt,32));
}
function trackStats(g) {
  for (const [id,score] of Object.entries(g.score)) {
    const profile = index.get(id);
    if (!profile || g.cancelled) continue;
    profile.played++;
    const win = g.winners.includes(id);
    if (win) profile.wins++;
    const previous = profile.byGame[g.id] ?? { played:0, wins:0, best:0 };
    profile.byGame[g.id] = { played: previous.played + 1, wins: previous.wins + Number(win), best: Math.max(previous.best,score) };
    profile.recent = [{ game:g.id,score,win,at:Date.now() },...profile.recent].slice(0,25);
    dirty = true;
  }
}
function makeRoom(profile,body) {
  rule(rooms.size < maxRooms,'En este momento no caben más salas.');
  const name = clean(body.name || 'Sala de ' + profile.name,38);
  const room = {
    code:roomCode(),name,host:profile.id,public:body.public === true,password:passwordFor(body.password),
    players:new Map(),streams:new Map(), names:{}, roster:{}, banned:new Set(), chat:[], seq:0, sequence:0, game:null,
    rules:{}, mode:'individual', selected:['media'], grace:75, created:Date.now(),
    onGameEnd:trackStats, plan:[], tournament:{}, tournamentRounds:[], typing:{},
  };
  rooms.set(room.code,room);
  addPlayer(room,profile);
  return room;
}
function addPlayer(room,profile) {
  const id = profile.id;
  const existing = playerRoom.get(id);
  if (existing && existing !== room) removePlayer(existing,id,'Has entrado en otra sala.');
  if (room.players.has(id)) return;
  delete room.emptySince;
  room.players.set(id,{ profile,ready:false,muted:false,last:Date.now(),offlineSince:Date.now() });
  room.names[id] = profile.name;
  room.roster[id] = guest(profile);
  playerRoom.set(id,room);
  if (!room.players.has(room.host)) room.host = id;
}
function removePlayer(room,id,message) {
  room.players.delete(id);
  playerRoom.delete(id);
  delete room.typing[id];
  const stream = room.streams.get(id);
  if (stream) {
    send(stream,'left',{ message });
    room.streams.delete(id);
    stream.end();
  }
  chooseHost(room);
  departures(room,id);
  if (!room.players.size) {
    room.emptySince = Date.now();
    room.game = null;
    return;
  }
  broadcast(room);
}
function chooseHost(room) {
  const host = room.players.get(room.host);
  if (host && (room.streams.has(room.host) || Date.now() - host.offlineSince < 4500)) return false;
  const replacement = [...room.players.keys()].find(id => room.streams.has(id)) ?? (host ? room.host : room.players.keys().next().value);
  if (!replacement || replacement === room.host) return false;
  room.host = replacement;
  return true;
}
function send(stream,event,data) {
  if (stream.destroyed) return;
  if (stream.writableLength > 1024 * 1024) return stream.destroy();
  stream.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
}
function broadcast(room) {
  room.seq++;
  for (const [id,stream] of room.streams) send(stream,'state',view(room,id));
}
function subscribe(req,res,room,id) {
  rule(room.players.has(id),'La sala ya no está disponible.');
  const former = room.streams.get(id);
  res.writeHead(200,{ ...headers, 'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform', 'X-Accel-Buffering':'no' });
  res.flushHeaders();
  room.streams.set(id,res);
  if (former) {
    send(former,'left',{ message:'Sesión retomada en otra pestaña o dispositivo.' });
    former.end();
  }
  room.players.get(id).offlineSince = null;
  broadcast(room);
  if (room.game?.phase === 'drawing') send(res,'canvas',{ ...room.game.drawing,phase:room.game.serial });
  res.on('close',() => {
    if (room.streams.get(id) !== res) return;
    room.streams.delete(id);
    const player = room.players.get(id);
    if (player) player.offlineSince = Date.now();
    broadcast(room);
  });
}
function mutate(room,profile,body) {
  const { id } = profile;
  const host = room.host === id;
  const member = room.players.get(id);
  const g = room.game;
  switch (body.type) {
    case 'ready':
      rule(!g,'La partida ya ha empezado.');
      member.ready = !member.ready;
      break;
    case 'settings':
      rule(host,'Solo el anfitrión puede cambiar los ajustes.');
      {
        const password = body.password === undefined ? room.password : passwordFor(body.password);
        roomSettings(room,body);
        room.password = password;
      }
      break;
    case 'start':
      rule(host && !g,'Solo puede iniciar el anfitrión.');
      rule(room.players.size && [...room.players.values()].filter(p => room.streams.has(p.profile.id) || Date.now() - p.last < 10000).length === room.players.size,'Espera a que se reconecten los jugadores.');
      startGame(room,buildPlan(room));
      break;
    case 'leave':
      removePlayer(room,id,'Has salido de la sala.');
      return;
    case 'dismiss':
    case 'kick':
      rule(host && room.players.has(body.target) && id !== body.target,'Jugador no disponible.');
      if (body.type === 'kick') room.banned.add(body.target);
      else rule(canDismiss(g,body.target),'Esta persona no tiene una acción pendiente.');
      removePlayer(room,body.target,'El anfitrión te ha expulsado.');
      return;
    case 'mute':
      rule(host && room.players.has(body.target) && id !== body.target,'Jugador no disponible.');
      room.players.get(body.target).muted = !room.players.get(body.target).muted;
      break;
    case 'lobby':
      rule(host && g?.phase === 'summary','Puedes volver a la sala al terminar.');
      room.game = null;
      break;
    case 'chat': {
      throttle(id + ':chat',7,5000);
      if (g) rule(body.phase === g.serial,'La fase de chat ha cambiado.');
      const note = chatAction(room,id,body.text);
      delete room.typing[id];
      if (note) send(room.streams.get(id) ?? { destroyed:true },'notice',{ message:note });
      break;
    }
    case 'typing': {
      const channel = !g ? 'general' : gameView(room,id).channel;
      if (channel && !member.muted) {
        room.typing[id] = Date.now() + 3300;
        for (const [other,stream] of room.streams) {
          if (other !== id && (!g || gameView(room,other).channel === channel)) send(stream,'typing',{ player:id,until:room.typing[id] });
        }
      }
      return;
    }
    case 'draw': {
      for (const action of drawingBatch(room,id,body)) {
        for (const stream of room.streams.values()) send(stream,'draw',action);
      }
      return;
    }
    default:
      gameAction(room,id,body);
  }
  broadcast(room);
}

const server = http.createServer(async (req,res) => {
  try {
    const url = new URL(req.url,'http://localhost');
    const remote = req.socket.remoteAddress;
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [asset,mime] = STATIC[url.pathname];
      const data = readFileSync(resolve(root,'public',asset));
      res.writeHead(200,{ ...headers, 'Content-Type':mime,'Cache-Control':asset.endsWith('.webp') ? 'public, max-age=3600' : 'no-cache' });
      return res.end(data);
    }
    if (req.method === 'GET' && url.pathname === '/health') return response(res,200,{ ok:true });
    if (req.method === 'GET' && url.pathname === '/api/rooms') {
      throttle(remote + ':rooms',100,60000);
      return response(res,200,[...rooms.values()].filter(room => room.public && !room.game && room.players.size < 16)
        .map(room => ({ code:room.code,name:room.name,count:room.players.size,protected:Boolean(room.password),selected:room.selected })));
    }
    const token = (req.headers.authorization ?? '').match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
    const profile = profiles.get(token);
    if (url.pathname === '/api/profile' && req.method === 'POST') {
      throttle(remote + ':profile',160,60000);
      const body = await incoming(req);
      const value = profile ?? makeProfile(body);
      if (profile) updateProfile(profile,body);
      dirty = true;
      const room = playerRoom.get(value.id);
      if (room) {
        room.names[value.id] = value.name;
        room.roster[value.id] = guest(value);
        broadcast(room);
      }
      return response(res,200,returnProfile(value,true));
    }
    if (!url.pathname.startsWith('/api/')) return response(res,404,{ error:'Página no encontrada.' });
    if (!profile) return response(res,401,{ error:'Crea un perfil invitado para continuar.' });
    if (req.method === 'GET' && url.pathname === '/api/profile') return response(res,200,returnProfile(profile));
    if (req.method === 'GET' && url.pathname === '/api/events') {
      const room = playerRoom.get(profile.id);
      if (!room || room.code !== url.searchParams.get('room')) return response(res,404,{ error:'La sala ya no está disponible.' });
      return subscribe(req,res,room,profile.id);
    }
    if (req.method === 'POST' && url.pathname === '/api/create') {
      throttle(profile.id + ':create',10,60000);
      const body = await incoming(req);
      roomSettingsPreview(body);
      const room = makeRoom(profile,body);
      if (body.selected) room.selected = body.selected;
      return response(res,201,{ code:room.code });
    }
    if (req.method === 'POST' && url.pathname === '/api/join') {
      const body = await incoming(req);
      const room = rooms.get(String(body.code ?? '').toUpperCase().trim());
      if (room?.players.has(profile.id)) return response(res,200,{ code:room.code });
      throttle(remote + ':join',90,60000);
      throttle(profile.id + ':join',15,60000);
      rule(room && !room.banned.has(profile.id),'Sala no disponible.');
      rule(!room.game || room.game.phase === 'summary' || Object.hasOwn(room.roster,profile.id),'Esa sala está jugando. Únete cuando vuelva al vestíbulo.');
      rule(room.players.size < 16,'La sala está llena.');
      rule(checkPassword(room,body.password),'La contraseña de la sala es incorrecta.');
      addPlayer(room,profile);
      broadcast(room);
      return response(res,200,{ code:room.code });
    }
    if (req.method === 'POST' && url.pathname === '/api/action') {
      const body = await incoming(req);
      const room = playerRoom.get(profile.id);
      rule(room && body.room === room.code,'La sala no está disponible.');
      throttle(profile.id + ':actions',body.type === 'draw' ? 350 : 180,10000);
      mutate(room,profile,body);
      return response(res,200,{ ok:true });
    }
    return response(res,404,{ error:'Ruta no disponible.' });
  } catch (error) {
    if (!res.headersSent && !res.destroyed) response(res,400,{ error:error instanceof SyntaxError ? 'Solicitud inválida.' : error.message });
  }
});
function roomSettingsPreview(body) {
  if (body.selected) rule(Array.isArray(body.selected) && body.selected.length === 1 && Object.hasOwn(games,body.selected[0]),'Minijuego desconocido.');
}
setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    if (room.emptySince && now - room.emptySince > 4 * 60 * 60 * 1000) { rooms.delete(room.code); continue; }
    let changed = chooseHost(room);
    for (const [id,member] of room.players) {
      if (!['prepare','statements','bingo'].includes(room.game?.phase) && member.offlineSince && now - member.offlineSince >= room.grace * 1000) removePlayer(room,id,'Terminó el plazo de reconexión.');
    }
    try {
      if (retireObsoleteMatch(room)) changed = true;
      if (gameDeadline(room.game) && now >= room.game.deadline) {
        advance(room);
        changed = true;
      }
      if (updateDrawingHint(room,now)) changed = true;
      if (changed) broadcast(room);
    } catch (error) {
      console.error('Error de transición:',error);
      room.game = null;
      broadcast(room);
    }
  }
}, 200).unref();
setInterval(() => {
  for (const [key,bucket] of rate) if (bucket.until < Date.now()) rate.delete(key);
  for (const room of rooms.values()) for (const stream of room.streams.values()) {
    if (stream.writableLength > 1024 * 1024) stream.destroy();
    else stream.write(': heartbeat\n\n');
  }
  saveProfiles();
}, 3000).unref();
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,() => {
  saveProfiles();
  process.exit(0);
});
server.listen(port,address,() => console.log('Fuera de guion · http://' + address + ':' + server.address().port));
