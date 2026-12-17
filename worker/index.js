import { games, faces, colors } from '../public/catalog.js';
import { randomInt } from '../random.js';
import { rule, clean, startGame, gameAction, gameView, gameDeadline, canDismiss, advance, departures, chatAction, drawingBatch, updateDrawingHint, retireObsoleteMatch } from '../engine.js';
import { updateProfile, guest, returnProfile, view, roomSettings, buildPlan } from '../room-shared.js';

const HEARTBEAT = 5000;
const ONLINE = 16000;
const ROOM_AGE = 4 * 60 * 60 * 1000;
const codePattern = /^[A-Z2-9]{6}$/;
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const leasePattern = /^[0-9a-f-]{36}$/;
const encoder = new TextEncoder();
const limits = new Map();
const webHeaders = {
  'X-Content-Type-Options':'nosniff',
  'Referrer-Policy':'same-origin',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'",
};
class RequestError extends Error {
  constructor(status,message) { super(message); this.status = status; }
}
const json = (body,status = 200) => Response.json(body,{ status,headers:{ 'Cache-Control':'no-store','X-Content-Type-Options':'nosniff' } });
function rateLimit(key,max,interval) {
  const now = Date.now();
  if (limits.size > 10000) {
    for (const [id,bucket] of limits) if (bucket.until <= now) limits.delete(id);
    if (limits.size > 15000) throw new RequestError(429,'Demasiadas conexiones. Vuelve a intentarlo.');
  }
  let bucket = limits.get(key);
  if (!bucket || bucket.until <= now) {
    bucket = { until:now + interval,count:0 };
    limits.set(key,bucket);
  }
  if (++bucket.count > max) throw new RequestError(429,'Demasiadas acciones. Espera un momento.');
}
const randomKey = bytes => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
  .replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
const hex = data => Array.from(new Uint8Array(data),byte => byte.toString(16).padStart(2,'0')).join('');
const hash = async text => hex(await crypto.subtle.digest('SHA-256',encoder.encode(text)));
async function passwordHash(secret,salt) {
  const key = await crypto.subtle.importKey('raw',encoder.encode(secret),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name:'PBKDF2', hash:'SHA-256', salt:encoder.encode(salt),iterations:100000 },key,256));
}
async function setPassword(value) {
  if (!value) return null;
  const secret = clean(value,64);
  const salt = randomKey(16);
  return { salt, digest:await passwordHash(secret,salt) };
}
async function verifyPassword(password,value) {
  if (!password) return true;
  if (typeof value !== 'string' || !value.trim()) return false;
  const attempted = await passwordHash(value.trim().slice(0,64),password.salt);
  let difference = 0;
  for (let i = 0; i < attempted.length; i++) difference |= attempted.charCodeAt(i) ^ password.digest.charCodeAt(i);
  return difference === 0;
}
async function payload(request) {
  rule(request.headers.get('content-type')?.split(';')[0] === 'application/json','Formato de solicitud inválido.');
  const reader = request.body?.getReader();
  rule(reader,'No se recibió la solicitud.');
  const decode = new TextDecoder();
  let text = '';
  let size = 0;
  for (;;) {
    const { value,done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 32768) {
      await reader.cancel();
      throw new RequestError(413,'La solicitud ocupa demasiado.');
    }
    text += decode.decode(value,{ stream:true });
  }
  const input = JSON.parse(text + decode.decode());
  rule(input && typeof input === 'object' && !Array.isArray(input),'Solicitud inválida.');
  return input;
}
const encodeRoom = room => JSON.stringify(room,(key,value) => {
  if (key === 'streams') return undefined;
  if (value instanceof Map) return { map:[...value] };
  if (value instanceof Set) return { set:[...value] };
  return value;
});
const decodeRoom = text => JSON.parse(text,(_,value) => {
  if (Array.isArray(value?.map)) return new Map(value.map);
  if (Array.isArray(value?.set)) return new Set(value.set);
  return value;
});
const queryFirst = (db,sql,...params) => db.prepare(sql).bind(...params).first();
const queryAll = async (db,sql,...params) => (await db.prepare(sql).bind(...params).all()).results;
const execute = (db,sql,...params) => db.prepare(sql).bind(...params).run();
const delay = ms => new Promise(resolve => setTimeout(resolve,ms));

async function statsFor(db,id) {
  const [scores,recent] = await Promise.all([
    queryAll(db,'SELECT game, COUNT(*) AS played, SUM(win) AS wins, MAX(score) AS best FROM results WHERE player=? GROUP BY game',id),
    queryAll(db,'SELECT game, score, win, at FROM results WHERE player=? ORDER BY at DESC LIMIT 25',id),
  ]);
  return {
    played:scores.reduce((count,row) => count + row.played,0),
    wins:scores.reduce((count,row) => count + row.wins,0),
    byGame:Object.fromEntries(scores.map(({game,...row}) => [game,row])),
    recent,
  };
}
async function findProfile(request,db) {
  const token = (request.headers.get('authorization') ?? '').match(/^Bearer (.+)$/)?.[1];
  if (!token || !tokenPattern.test(token)) return null;
  const row = await queryFirst(db,'SELECT data FROM profiles WHERE credential=?',await hash(token));
  return row ? { ...JSON.parse(row.data),token } : null;
}
async function saveProfile(db,existing,body) {
  const profile = existing ?? { id:randomKey(9),token:randomKey(32),name:'Invitado',avatar:faces[0],color:colors[0],accessory:'' };
  const existingStats = existing ? await statsFor(db,profile.id) : { played:0,wins:0,byGame:{},recent:[] };
  Object.assign(profile,existingStats);
  updateProfile(profile,body);
  const data = JSON.stringify(guest(profile));
  if (existing) await execute(db,'UPDATE profiles SET data=? WHERE id=?',data,profile.id);
  else await execute(db,'INSERT INTO profiles(id,credential,data) VALUES(?,?,?)',profile.id,await hash(profile.token),data);
  return profile;
}
function attachPlayer(room,profile) {
  const id = profile.id;
  const visible = guest(profile);
  room.players.set(id,{ profile:visible,ready:false,muted:false,last:Date.now() });
  if (!room.players.has(room.host)) room.host = id;
  room.names[id] = profile.name;
  room.roster[id] = visible;
}
async function createRoom(db,profile,body) {
  await execute(db,'DELETE FROM rooms WHERE activity<? AND NOT EXISTS(SELECT 1 FROM presence WHERE room=rooms.code AND seen>?)',Date.now() - ROOM_AGE,Date.now() - ONLINE * 2);
  const capacity = await queryFirst(db,'SELECT COUNT(*) AS count FROM rooms');
  rule(capacity.count < 1500,'En este momento no caben más salas.');
  const selected = body.selected ?? ['media'];
  rule(Array.isArray(selected) && selected.length === 1 && Object.hasOwn(games,selected[0]),'Minijuego desconocido.');
  const name = clean(body.name || 'Sala de ' + profile.name,38);
  const password = await setPassword(body.password);
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = Array.from({ length:6 },() => alphabet[randomInt(alphabet.length)]).join('');
    const room = {
      code,name,host:profile.id,public:body.public === true,password,created:Date.now(),
      players:new Map(), names:{}, roster:{}, banned:new Set(), chat:[], seq:0, sequence:0, game:null,
      rules:{},mode:'individual',selected,grace:75,plan:[],tournament:{},tournamentRounds:[],typing:{},draw:[],
    };
    attachPlayer(room,profile);
    const write = await execute(db,'INSERT OR IGNORE INTO rooms(code,state,public,activity) VALUES(?,?,?,?)',code,encodeRoom(room),+room.public,Date.now());
    if (write.meta.changes) return { code };
  }
  throw new RequestError(503,'No se pudo reservar el código de sala. Vuelve a intentarlo.');
}
function removeMember(room,id) {
  room.players.delete(id);
  room.streams.delete(id);
  delete room.typing[id];
  if (room.host === id) room.host = room.streams.values().next().value ?? room.players.keys().next().value ?? null;
  departures(room,id);
  if (!room.players.size) room.game = null;
}
function maintainRoom(room,attendance,now) {
  if (retireObsoleteMatch(room)) room.seq++;
  const activeUntil = id => Math.max(attendance.get(id)?.seen ?? 0,room.players.get(id)?.last ?? 0);
  room.streams = new Set([...room.players.keys()].filter(id => attendance.has(id) && activeUntil(id) > now - ONLINE));
  for (const id of room.players.keys()) {
    if (!['prepare','statements','bingo'].includes(room.game?.phase) && activeUntil(id) + ONLINE + room.grace * 1000 < now) {
      removeMember(room,id);
      room.seq++;
    }
  }
  if (!room.streams.has(room.host) && activeUntil(room.host) + ONLINE < now) {
    const next = room.streams.values().next().value;
    if (next && next !== room.host) { room.host = next; room.seq++; }
  }
  if (gameDeadline(room.game) && now >= room.game.deadline) {
    advance(room);
    room.seq++;
  }
  if (updateDrawingHint(room,now)) room.seq++;
  if (room.draw.length && room.draw.at(-1).data.phase !== room.game?.serial) room.draw = [];
}
async function useRoom(db,code,visit) {
  if (!codePattern.test(code)) throw new RequestError(404,'Sala no disponible.');
  for (let attempt = 0; attempt < 7; attempt++) {
    const [row,list] = await Promise.all([
      queryFirst(db,'SELECT rev,state,activity FROM rooms WHERE code=?',code),
      queryAll(db,'SELECT player,lease,seen FROM presence WHERE room=?',code),
    ]);
    if (!row || Math.max(row.activity,...list.map(member=>member.seen)) + ROOM_AGE < Date.now()) throw new RequestError(404,'Sala no disponible.');
    const attendance = new Map(list.map(row => [row.player,row]));
    const room = decodeRoom(row.state);
    const results = [];
    room.onGameEnd = g => {
      if (g.cancelled) return;
      for (const [id,score] of Object.entries(g.score)) {
        results.push([id,code + ':' + room.sequence,g.id,score,Number(g.winners.includes(id)),Date.now()]);
      }
    };
    maintainRoom(room,attendance,Date.now());
    let result, failure;
    try { result = await visit(room,attendance); }
    catch (error) { failure = error; }
    const next = encodeRoom(room);
    if (next !== row.state) {
      if (encoder.encode(next).length > 1600000) throw new RequestError(413,'Se ha alcanzado el límite de datos de esta sala.');
      const nonce = randomKey(12);
      const commits = [
        db.prepare('UPDATE rooms SET state=?, rev=rev+1, nonce=?, activity=?, public=? WHERE code=? AND rev=?')
          .bind(next,nonce,Date.now(),+room.public,code,row.rev),
        ...results.map(values => db.prepare(
          'INSERT OR IGNORE INTO results(player,match,game,score,win,at) SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM rooms WHERE code=? AND nonce=?)'
        ).bind(...values,code,nonce)),
      ];
      const [write] = await db.batch(commits);
      if (!write.meta.changes) {
        await delay(8 + attempt * 12 + randomInt(22));
        continue;
      }
    }
    if (failure) throw failure;
    return result;
  }
  throw new RequestError(409,'Hay muchas acciones a la vez. Vuelve a intentarlo.');
}
function requireMember(room,id) {
  const player = room.players.get(id);
  if (!player) throw new RequestError(404,room.banned.has(id) ? 'El anfitrión te ha expulsado.' : 'La sala ya no está disponible.');
  return player;
}
function checkLease(attendance,id,lease) {
  if (!lease || attendance.get(id)?.lease !== lease) throw new RequestError(410,'Sesión retomada en otra pestaña o dispositivo.');
}
async function connectRoom(db,profile,body) {
  rule(leasePattern.test(body.lease),'La sesión no es válida.');
  await useRoom(db,String(body.room ?? ''),room => requireMember(room,profile.id));
  await execute(db,'INSERT INTO presence(room,player,lease,seen) VALUES(?,?,?,?) ON CONFLICT(room,player) DO UPDATE SET lease=excluded.lease,seen=excluded.seen',
    body.room,profile.id,body.lease,Date.now());
  return { ok:true };
}
async function roomState(db,profile,url) {
  const code = url.searchParams.get('room') ?? '';
  const lease = url.searchParams.get('lease');
  const id = profile.id;
  const snapshot = await useRoom(db,code,(room,attendance) => {
    requireMember(room,id);
    checkLease(attendance,id,lease);
    const key = room.seq + '.' + [...room.streams].join('.');
    const response = {
      key,
      ...(key !== url.searchParams.get('state') ? { state:view(room,id) } : {}),
    };
    const game = room.game;
    if (game?.phase === 'drawing' || game?.id === 'dibujo' && game.phase === 'result' && game.drawingPhase) {
      const cursor = Number(url.searchParams.get('draw') ?? -1);
      const phase = game.drawingPhase ?? game.serial;
      const samePhase = Number(url.searchParams.get('canvas')) === phase;
      const version = game.drawVersion ?? 0;
      response.canvasVersion = version;
      response.canvasPhase = phase;
      if (!samePhase || cursor < version && (cursor < 0 || !room.draw.length || cursor < room.draw[0].version - 1)) {
        response.canvas = { ...game.drawing,phase };
      } else if (cursor < version) {
        response.strokes = room.draw.filter(event => event.version > cursor).map(event => event.data);
      }
    }
    const channel = !game ? 'general' : gameView(room,id).channel;
    const latestTyping = Object.entries(room.typing).filter(([player,record]) => player !== id && record.until > Date.now() && record.channel === channel)
      .sort((a,b) => b[1].until - a[1].until)[0];
    if (latestTyping) response.typing = { player:latestTyping[0],until:latestTyping[1].until };
    return { response, ping:Date.now() - attendance.get(id).seen >= HEARTBEAT };
  });
  if (snapshot.ping) await execute(db,'UPDATE presence SET seen=? WHERE room=? AND player=? AND lease=?',Date.now(),code,id,lease);
  return snapshot.response;
}
async function applyAction(db,profile,body) {
  const id = profile.id;
  const code = String(body.room ?? '');
  const type = body.type;
  rateLimit(id + ':act',390,10000);
  if (type === 'chat') rateLimit(id + ':chat',7,5000);
  const newPassword = type === 'settings' && body.password !== undefined ? await setPassword(body.password) : undefined;
  return useRoom(db,code,(room,attendance) => {
    const member = requireMember(room,id);
    checkLease(attendance,id,body.lease);
    const isHost = room.host === id;
    const game = room.game;
    let message;
    if (type === 'ready') {
      rule(!game,'La partida ya ha empezado.');
      member.ready = !member.ready;
    } else if (type === 'settings') {
      rule(isHost,'Solo el anfitrión puede cambiar los ajustes.');
      roomSettings(room,body);
      if (newPassword !== undefined) room.password = newPassword;
    } else if (type === 'start') {
      rule(isHost && !game,'Solo puede iniciar el anfitrión.');
      rule([...room.players.keys()].every(player => room.streams.has(player) || Date.now() - room.players.get(player).last < 10000),'Espera a que se reconecten los jugadores.');
      startGame(room,buildPlan(room));
    } else if (type === 'leave') {
      removeMember(room,id);
    } else if (type === 'dismiss' || type === 'kick' || type === 'mute') {
      rule(isHost && id !== body.target && room.players.has(body.target),'Jugador no disponible.');
      if (type !== 'mute') {
        if (type === 'kick') room.banned.add(body.target);
        else rule(canDismiss(game,body.target),'Esta persona no tiene una acción pendiente.');
        removeMember(room,body.target);
      } else room.players.get(body.target).muted = !room.players.get(body.target).muted;
    } else if (type === 'lobby') {
      rule(isHost && game?.phase === 'summary','Puedes volver a la sala al terminar.');
      room.game = null;
    } else if (type === 'chat') {
      if (game) rule(body.phase === game.serial,'La fase de chat ha cambiado.');
      message = chatAction(room,id,body.text);
      delete room.typing[id];
    } else if (type === 'typing') {
      const channel = !game ? 'general' : gameView(room,id).channel;
      if (channel && !member.muted) room.typing[id] = { until:Date.now() + 3300,channel };
      return { ok:true };
    } else if (type === 'draw') {
      const drawState = drawingBatch(room,id,body);
      for (const data of drawState) {
        game.drawVersion = (game.drawVersion ?? 0) + 1;
        room.draw = [...room.draw.filter(item => item.data.phase === game.serial),{ version:game.drawVersion,data }].slice(-30);
      }
      return { ok:true,drawState };
    } else {
      gameAction(room,id,body);
    }
    room.seq++;
    return { ok:true,message };
  });
}
async function dispatch(request,bindings) {
  const url = new URL(request.url);
  const method = request.method;
  const db = bindings.DB;
  const pathname = url.pathname;
  if (method === 'GET' && pathname === '/health')
    return json({ ok:Boolean(db) },db ? 200 : 503);
  const asset = ASSETS[pathname === '/' ? '/index.html' : pathname];
  if (asset && (method === 'GET' || method === 'HEAD')) {
    return new Response(method === 'HEAD' ? null : asset.binary ? Uint8Array.from(atob(asset.body),char => char.charCodeAt(0)) : asset.body,{
      headers:{ ...webHeaders,...(asset.browserHash ? {
        'Content-Security-Policy':webHeaders['Content-Security-Policy'].replace("script-src 'self'","script-src 'self' 'sha256-" + asset.browserHash + "'"),
      } : {}),'Content-Type':asset.mime + (asset.binary ? '' : '; charset=utf-8'),'Cache-Control':asset.mime === 'text/html' ? 'no-store' : asset.binary ? 'public, max-age=3600' : 'no-cache' },
    });
  }
  if (!pathname.startsWith('/api/')) return json({ error:'Página no encontrada.' },404);
  if (!db) return json({ error:'Servidor de salas no disponible.' },503);
  const ip = request.headers.get('cf-connecting-ip') ?? 'local';
  if (method === 'GET' && pathname === '/api/rooms') {
    rateLimit(ip + ':rooms',60,60000);
    const rows = await queryAll(db,'SELECT state FROM rooms WHERE public=1 AND activity>? ORDER BY activity DESC LIMIT 50',Date.now() - 30 * 60 * 1000);
    return json(rows.map(row => decodeRoom(row.state)).filter(room => !room.game && room.players.size > 0 && room.players.size < 16)
      .map(room => ({ code:room.code,name:room.name,count:room.players.size,protected:Boolean(room.password),selected:room.selected })));
  }
  const profile = await findProfile(request,db);
  if (method === 'POST' && pathname === '/api/profile') {
    rateLimit(ip + ':profiles',60,60000);
    const body = await payload(request);
    const updated = await saveProfile(db,profile,body);
    if (profile && body.room && body.lease) {
      await useRoom(db,body.room,(room,attendance) => {
        if (!room.players.has(updated.id) || attendance.get(updated.id)?.lease !== body.lease) return;
        room.players.get(updated.id).profile = room.roster[updated.id] = guest(updated);
        room.names[updated.id] = updated.name;
        room.seq++;
      }).catch(() => {});
    }
    return json(returnProfile(updated,true));
  }
  if (!profile) return json({ error:'Crea un perfil invitado para continuar.' },401);
  if (method === 'GET' && pathname === '/api/profile') return json(returnProfile({ ...profile,...await statsFor(db,profile.id) }));
  if (method === 'GET' && pathname === '/api/state') return json(await roomState(db,profile,url));
  if (method === 'POST' && pathname === '/api/connect') return json(await connectRoom(db,profile,await payload(request)));
  if (method === 'POST' && pathname === '/api/action') return json(await applyAction(db,profile,await payload(request)));
  if (method === 'POST' && pathname === '/api/create') {
    rateLimit(profile.id + ':create',8,60000);
    return json(await createRoom(db,profile,await payload(request)),201);
  }
  if (method === 'POST' && pathname === '/api/join') {
    const body = await payload(request);
    const code = String(body.code ?? '').toUpperCase().trim();
    rateLimit(ip + ':join',100,60000);
    rateLimit(profile.id + ':join',15,60000);
    return json(await useRoom(db,code,async room => {
      if (room.players.has(profile.id)) return { code };
      const returning = Object.hasOwn(room.roster,profile.id);
      rule((room.players.size || returning) && !room.banned.has(profile.id),'Sala no disponible.');
      rule(!room.game || room.game.phase === 'summary' || returning,'Esa sala está jugando. Únete cuando vuelva al vestíbulo.');
      rule(room.players.size < 16,'La sala está llena.');
      rule(await verifyPassword(room.password,body.password),'La contraseña de la sala es incorrecta.');
      attachPlayer(room,profile);
      room.seq++;
      return { code };
    }));
  }
  return json({ error:'Ruta no disponible.' },404);
}

export default {
  async fetch(request,env) {
    try { return await dispatch(request,env); }
    catch (error) {
      if (error instanceof RequestError) return json({ error:error.message },error.status);
      if (error instanceof SyntaxError) return json({ error:'Solicitud inválida.' },400);
      if (/^(D1_|SQLITE|Cloudflare)/.test(error.message)) {
        console.error('Error de almacenamiento de Fuera de guion',error.message.split(':')[0]);
        return json({ error:'El servidor no pudo guardar los cambios. Vuelve a intentarlo.' },503);
      }
      return json({ error:error.message },400);
    }
  },
};
