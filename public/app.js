import { frontierMap, frontierColors, frontierSymbols } from './frontier-map.js';
import { maximumPlayers } from './catalog.js';
import { minimumPlayers } from './catalog.js';
import { games, faces, colors, accessories, shapes, frames, celebrations, categories, settings, gameSettings } from './catalog.js';
import { makeBoard } from './canvas.js';

const $ = (selector,root = document) => root.querySelector(selector);
const app = $('#app');
const dialog = $('#dialog');
const header = $('#header');
const toastBox = $('#toast');
const memory = (key, fallback = '') => {
  try { return localStorage.getItem('fuera.' + key) ?? fallback; }
  catch { return fallback; }
};
function remember(key,value) {
  try { localStorage.setItem('fuera.' + key,value); }
  catch { /* The active session remains available in memory. */ }
}
const esc = value => String(value ?? '').replace(/[&<>"']/g,char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
const fmt = value => new Intl.NumberFormat('es-ES',{ maximumFractionDigits:2 }).format(Number(value) || 0);
const nf = value => new Intl.NumberFormat('es-ES').format(Number(value) || 0);
const selected = (value,other) => value === other ? ' selected' : '';
const checked = value => value ? ' checked' : '';
const person = id => state?.roster[id] ?? state?.players.find(user => user.id === id);
const name = id => person(id)?.name ?? 'Jugador';
const profileToken = /^[A-Za-z0-9_-]{43}$/;
const query = new URL(location.href).searchParams;
const hosted = document.documentElement.dataset.transport === 'poll';
let lease = null;
let wakePoll;
const invite = (query.get('sala') ?? '').toUpperCase().slice(0,6);
let token = memory('token');
let room = memory('room');
let profile = { id:null,name:memory('name'),avatar:memory('avatar',faces[0]),color:memory('color',colors[0]),accessory:memory('accessory'),shape:memory('shape',shapes[0]),frame:memory('frame',frames[0]),celebration:memory('celebration',celebrations[0]) };
let state = null;
let stream = null;
let streamNumber = 0;
let connection = '';
let editSettings = null;
let toastTimeout;
let board = null;
let boardPhase = null;
let deferredDraw = false;
let modalKind = '';
let launchChoice = 'media';
let recentPublic = [];
let lastPhase = null;
let lastTyping = 0;
let typingName = '';
let photoEdit = null;
let renderedPhase;
let headerHTML = '';
let audio;
let ambience;
let preferences = {
  sound: memory('sound','1') === '1', music: memory('music','0') === '1', reduce: memory('reduce','0') === '1', detail: memory('detail','1') === '1',
};
const drafts = new Map();

function applyPreferences() {
  document.documentElement.classList.toggle('reduced',preferences.reduce);
  document.documentElement.classList.toggle('low-detail',!preferences.detail);
  if (!preferences.music && ambience) {
    clearInterval(ambience);
    ambience = null;
  } else if (preferences.music && !ambience) {
    let step = 0;
    ambience = setInterval(() => {
      tone([130.81,164.81,196,146.83,0,164.81,110,146.83][step++ % 8],.85,.017,true);
    },1150);
  }
}
function tone(hz = 420, duration = .14, level = .05, music = false) {
  if (!(music ? preferences.music : preferences.sound) || !hz) return;
  try {
    audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
    if (audio.state !== 'running') return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    const start = audio.currentTime;
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(hz,start);
    gain.gain.setValueAtTime(0,start);
    gain.gain.linearRampToValueAtTime(level,start + .035);
    gain.gain.exponentialRampToValueAtTime(.0001,start + duration);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start(start);
    oscillator.stop(start + duration);
  } catch { /* Sound is optional. */ }
}
document.addEventListener('pointerdown',() => {
  if (!preferences.sound && !preferences.music) return;
  try {
    audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
    if (audio.state === 'suspended') audio.resume().catch(() => {});
  } catch { /* Sound is optional. */ }
});

function toast(text, error = false) {
  clearTimeout(toastTimeout);
  const status = dialog.open ? $('#dialog-status',dialog) : null;
  if (status && error) {
    status.textContent = text;
    status.hidden = false;
    return;
  }
  toastBox.textContent = text;
  toastBox.className = 'visible' + (error ? ' error' : '');
  toastTimeout = setTimeout(() => { toastBox.className = ''; },3800);
}
async function request(path, body, signal, auth = token) {
  const response = await fetch('/api/' + path,{
    method:body === undefined ? 'GET' : 'POST',
    headers:{ ...(body === undefined ? {} : { 'Content-Type':'application/json' }), ...(auth ? { Authorization:'Bearer ' + auth } : {}) },
    ...(body === undefined ? {} : { body:JSON.stringify(body) }),
    signal,
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error ?? 'La operación no está disponible.');
    error.status = response.status;
    throw error;
  }
  return result;
}
async function updateProfile(body) {
  const result = await request('profile',{ ...body,...(lease ? { room,lease } : {}) });
  profile = result;
  token = result.token;
  remember('token',token);
  for (const key of ['name','avatar','color','accessory','shape','frame','celebration']) remember(key,result[key]);
  drawHeader();
  return result;
}
async function safe(task) {
  try { return await task(); }
  catch (error) { toast(error.message,true); return undefined; }
}
const action = (type,body = {}) => safe(async () => {
  const result = await request('action',{ type,room,lease,phase:state?.game?.serial,...(['frontier','uno'].includes(type)?{revision:state.game[type].revision}:{}),...body });
  if (result.message) toast(result.message);
  if (!['draw','typing'].includes(type)) wakePoll?.();
  return result;
});
function resetRoom(message = '') {
  stream?.abort();
  stream = null;
  lease = null;
  streamNumber++;
  state = null;
  room = '';
  connection = '';
  remember('room','');
  editSettings = null;
  drafts.clear();
  lastPhase = null;
  if (dialog.open) dialog.close();
  if (location.search) history.replaceState(null,'','/');
  draw();
  if (message) toast(message);
}

async function connect(code) {
  stream?.abort();
  const number = ++streamNumber;
  const controller = new AbortController();
  stream = controller;
  if (room !== code) { state = null; lastPhase = null; }
  room = code;
  remember('room',code);
  connection = 'Conectando…';
  editSettings = null;
  draw();
  if (hosted) return pollRoom(code,controller);
  for (let delay = 350; !controller.signal.aborted; delay = Math.min(delay * 2,3500)) {
    try {
      const response = await fetch('/api/events?room=' + encodeURIComponent(code),{
        headers:{ Authorization:'Bearer ' + token, Accept:'text/event-stream' },signal:controller.signal,
      });
      if ([401,404].includes(response.status)) return resetRoom('La sala ya no está disponible.');
      if (!response.ok || !response.body) throw new Error('Conexión interrumpida');
      const reader = response.body.getReader();
      const decode = new TextDecoder();
      let pending = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done || controller.signal.aborted || number !== streamNumber) break;
        pending += decode.decode(value,{ stream:true });
        let boundary;
        while ((boundary = pending.indexOf('\n\n')) !== -1) {
          const message = pending.slice(0,boundary);
          pending = pending.slice(boundary + 2);
          const kind = message.match(/^event: (.+)/m)?.[1];
          const text = message.match(/^data: (.+)/m)?.[1];
          if (kind && text) onEvent(kind,JSON.parse(text));
        }
      }
    } catch (error) {
      if (controller.signal.aborted) return;
    }
    if (controller.signal.aborted) return;
    connection = 'Reconectando…';
    draw();
    await new Promise(resolve => setTimeout(resolve,delay));
  }
}
async function pollRoom(code,controller) {
  const { signal } = controller;
  const session = crypto.randomUUID();
  lease = session;
  let entered = false;
  let stateKey = '';
  let canvasPhase = 0;
  let canvasVersion = -1;
  let typingUntil = 0;
  let backoff = 500;
  while (!signal.aborted) {
    let pause;
    try {
      const connectionSignal = AbortSignal.any([signal,AbortSignal.timeout(8000)]);
      if (!entered) {
        await request('connect',{ room:code,lease:session },connectionSignal);
        entered = true;
      }
      const qs = new URLSearchParams({ room:code,lease:session,state:stateKey,canvas:canvasPhase,draw:canvasVersion });
      const response = await request('state?' + qs,undefined,connectionSignal);
      if (signal.aborted) return;
      const reconnecting = Boolean(connection);
      connection = '';
      if (response.state) onEvent('state',response.state);
      else if (reconnecting) draw();
      if (response.canvas) onEvent('canvas',response.canvas);
      for (const stroke of response.strokes ?? []) onEvent('draw',stroke);
      if (response.typing?.until > typingUntil) {
        typingUntil = response.typing.until;
        onEvent('typing',response.typing);
      }
      stateKey = response.key;
      canvasPhase = response.canvasPhase ?? 0;
      canvasVersion = response.canvasVersion ?? -1;
      backoff = 500;
      pause = (state?.game?.phase === 'drawing' ? 190 : state?.game ? 365 : 650) + Math.random() * 130;
    } catch (error) {
      if (signal.aborted) return;
      if ([401,404,410].includes(error.status)) return resetRoom(error.message);
      if (connection !== 'Reconectando…') {
        connection = 'Reconectando…';
        draw();
      }
      pause = backoff;
      backoff = Math.min(backoff * 1.7,3000);
    }
    await new Promise(resolve => {
      const timer = setTimeout(finish,pause);
      wakePoll = finish;
      function finish() { if (wakePoll === finish) wakePoll = null; clearTimeout(timer); signal.removeEventListener('abort',finish); resolve(); }
      if (signal.aborted) finish();
      else signal.addEventListener('abort',finish,{ once:true });
    });
  }
}
function onEvent(kind,payload) {
  if (kind === 'left') return resetRoom(payload.message);
  if (kind === 'canvas' || kind === 'draw') return board?.sync(payload);
  if (kind === 'notice') return toast(payload.message);
  if (kind === 'typing') {
    typingName = name(payload.player);
    const label = $('#typing');
    if (label) label.textContent = typingName + ' está escribiendo…';
    setTimeout(() => {
      if (label) label.textContent = '';
      typingName = '';
    }, Math.max(100,payload.until - Date.now()));
    return;
  }
  if (kind !== 'state') return;
  connection = '';
  if (!state || state.game !== payload.game && payload.game?.serial !== lastPhase) {
    const changed = lastPhase !== null && payload.game?.serial !== undefined;
    drafts.clear();
    typingName = '';
    lastPhase = payload.game?.serial ?? null;
    if (changed) {
      if (payload.game.game === 'juicio' && ['verdict','awards','result'].includes(payload.game.phase)) { tone(101,.22,.11); setTimeout(()=>tone(69,.3,.07),50); }
      if (['summary','result'].includes(payload.game.phase)) { tone(480,.22); setTimeout(() => tone(690,.26),100); }
      else tone();
    }
  }
  if(payload.game?.phase!=='frontier'){document.querySelector('.battle-overlay')?.remove();}
  if (state?.game?.phase !== 'summary' && payload.game?.phase === 'summary') {
    request('profile').then(item => { profile = { ...profile,...item }; }).catch(() => {});
  }
  state = payload;
  if (state.host !== state.self || state.game) editSettings = null;
  draw();
}
function avatar(item, cls = '') {
  return `<span class="avatar ${cls} forma-${esc(item?.shape)} marco-${esc(item?.frame)}" style="--avatar:${esc(item?.color ?? '#c5b3fa')}" aria-hidden="true">${/^data:image\/jpeg;base64,/.test(item?.photo ?? '') ? '<img alt="" src="' + esc(item.photo) + '">' : esc(item?.avatar ?? '👾')}${item?.accessory ? '<small>' + esc(item.accessory) + '</small>' : ''}</span>`;
}
const codeBtn = () => `<button class="code" data-do="copy-code" title="Copiar código de sala">${esc(state.code)} <span aria-hidden="true">⧉</span></button>`;
const isHost = () => state?.self === state?.host;
function drawHeader() {
  const markup = `<div class="topbar"><button class="brand" data-do="home" aria-label="Fuera de guion"><img class="brand-mark" src="/favicon.svg" alt=""><span>FUERA DE <em>GUION</em></span></button>
    <nav aria-label="Navegación principal"><button data-do="games">${state ? 'Minijuegos' : 'Explorar juegos'}</button><button data-do="public">Salas públicas</button></nav>
    <div class="top-actions"><button class="icon-btn settings-toggle" data-do="preferences" aria-label="Ajustes">⚙</button><button class="profile-button" data-do="profile">${avatar(profile)} <span>${esc(profile.name || 'Invitado')}</span></button></div></div>`;
  if (markup !== headerHTML) { header.innerHTML = markup; headerHTML = markup; }
}
const cover = (id,cls='') => `<img class="cover ${cls}" src="/${id}.${['bingo','frontera','uno'].includes(id)?'svg':'webp'}" alt="" loading="lazy" decoding="async">`;
function gameCards(key,value,rules={}) {
  return `<div class="select-gallery compact-gallery">${Object.entries(games).map(([id,item]) => `<label class="mini-cover">${cover(id)}
    <input type="radio" name="${key}" value="${id}"${checked(id === value)} required><strong>${item.name}</strong>
    <small data-game-min="${id}">${minimumPlayers(id,rules[id])}–${maximumPlayers(id)} jugadores</small><span>${item.description}</span></label>`).join('')}</div>`;
}
function tile(id) {
  const item = games[id];
  return `<button class="game-tile" style="--accent:${item.color}" data-do="rules" data-id="${id}">
    <span class="tile-art">${cover(id)}</span>
    <span class="tile-copy"><small>${item.tag} <span>·</span> ${item.min}–${maximumPlayers(id)} jugadores</small><strong>${item.name}</strong><span>${item.description}</span></span>
    </button>`;
}
function home() {
  const catalogPage=Number(drafts.get('catalogPage')??0);const all=Object.keys(games);const count=innerWidth<620?4:6;const pages=Math.ceil(all.length/count);const page=Math.min(catalogPage,pages-1);
  return `<section class="hero">
    <div class="hero-copy"><div class="kicker"><i></i> MINIJUEGOS CON AMIGOS</div>
    <h1><span class="title-line">Fuera de</span><br><em>guion<span>.</span></em></h1>
    <p>Doce minijuegos. Dibuja, improvisa, conquista y desafía a tus amigos.</p>
    <div class="actions"><button class="primary" data-do="create">Crear sala</button><button class="secondary" data-do="join">Unirme con código</button></div></div>
    <div class="hero-art" aria-hidden="true"></div>
  </section>
  <div class="under-hero"><span><i></i> Hasta 16 personas por sala</span><span>Desde móvil u ordenador</span><span>Acceso como invitado</span></div>
  <section id="games" class="catalog"><div class="section-head"><div><h2>¿A qué jugamos?</h2><p>Elige un minijuego o mézclalos en un torneo.</p></div><button class="text-btn" data-do="public">Ver salas públicas</button></div>
    <div class="tile-grid">${all.slice(page*count,(page+1)*count).map(tile).join('')}</div><div class="catalog-nav"><button class="chip" data-do="catalog-page" data-id="-1" ${page===0?'disabled':''}>← Anterior</button><span>${page+1} / ${pages}</span><button class="chip" data-do="catalog-page" data-id="1" ${page===pages-1?'disabled':''}>Siguiente →</button></div>
  </section>`;
}
function playersPanel() {
  return `<section class="panel"><div class="section-head compact"><h2>Jugadores</h2><span class="pill">${state.players.length} / 16</span></div>
  <div class="player-list">${state.players.map(item => `<div class="player-row">${avatar(item)}<div><strong>${esc(item.name)} ${item.id === state.self ? '<small>(tú)</small>' : ''}</strong>
    <small>${item.id === state.host ? 'Anfitrión · ' : ''}${item.online ? item.ready ? 'Preparado' : 'Conectado' : 'Reconectando'}</small></div>
    ${isHost() && item.id !== state.self ? `<button class="chip" data-do="mute" data-id="${item.id}">${item.muted ? 'Activar chat' : 'Silenciar'}</button><button class="icon-btn" data-do="kick" data-id="${item.id}" aria-label="Expulsar a ${esc(item.name)}">×</button>` : ''}</div>`).join('')}</div></section>`;
}
function chat(messages, allowed, title = 'Chat de sala', placeholder = 'Escribe un mensaje…') {
  return `<section class="panel chat-panel"><div class="section-head compact"><h2>${esc(title)}</h2></div>
  <div class="messages" id="messages" aria-live="polite">${messages.length ? messages.map(message =>
    `<div class="message ${message.system ? 'system' : ''}">${avatar(person(message.player))}<div><strong>${esc(name(message.player))}</strong><p>${esc(message.text)}</p></div></div>`).join('') : '<p class="muted empty-chat">Todavía no hay mensajes.</p>'}</div>
  ${allowed ? `<p class="typing" id="typing">${typingName ? esc(typingName) + ' está escribiendo…' : ''}</p>
  <form data-form="chat" class="chat-form"><input name="chat" type="text" maxlength="280" placeholder="${esc(placeholder)}" aria-label="${esc(placeholder)}" autocomplete="off" required><button class="primary" type="submit">${title === 'Intentos' ? 'Probar' : 'Enviar'}</button></form>
  <div class="reactions">${['😂','🔥','👏','🤔','👀'].map(face => `<button class="chip" data-do="reaction" data-id="${face}" aria-label="Enviar ${face}">${face}</button>`).join('')}</div>` : ''}</section>`;
}
function lobby() {
  const current = games[state.selected[0]];
  const min = minimumPlayers(state.selected[0],state.settings?.[state.selected[0]]);
  const max = maximumPlayers(state.selected[0]);
  return `<section class="room-top"><div><div class="kicker"><i></i> ${state.public ? 'SALA PÚBLICA' : 'SALA PRIVADA'}</div><h1>${esc(state.name)}</h1></div>
    <div class="actions">${codeBtn()}<button class="secondary" data-do="invite">Copiar invitación</button><button class="text-btn" data-do="leave">Salir</button></div></section>
  <div class="room-layout lobby-layout"><div class="stack">
    <section class="panel current-game" style="--accent:${current.color}">
      <div class="section-head compact"><h2>${state.mode === 'individual' ? 'Siguiente minijuego' : 'Orden de partida'}</h2><span class="pill">${esc(state.mode)}</span></div>
      <div class="selected-games">${state.selected.map(id => `<div class="selected-game" style="--accent:${games[id].color}">${cover(id)}<div><strong>${games[id].name}</strong><small>${minimumPlayers(id,state.settings?.[id])}–${maximumPlayers(id)} jugadores</small></div><button class="icon-btn" data-do="rules" data-id="${id}" aria-label="Reglas">?</button></div>`).join('')}</div>
      <div class="actions">${isHost() ? '<button data-do="configure" class="secondary">Configurar partida</button><button data-do="start" class="primary">Empezar partida</button>' : ''}<button data-do="ready" class="chip">${state.players.find(item => item.id === state.self)?.ready ? 'Quitar preparado' : 'Estoy preparado'}</button></div>
      ${state.players.length > max && state.mode === 'individual' ? `<p class="muted">Este minijuego admite hasta ${max} participantes.</p>` : ''}
      ${state.players.length < min && state.mode === 'individual' ? `<p class="muted">Faltan ${min - state.players.length} participantes para este minijuego.</p>` : ''}
    </section>
    ${playersPanel()}<section class="panel room-score"><h2>Marcador de sala</h2><p class="muted">Cada partida competitiva reparte hasta 100 puntos por jugador. El marcador se mantiene al cambiar de juego.</p>${scoreRows(state.roomScores ?? {}) || '<p>Aún no hay puntos.</p>'}</section></div><div class="stack">${chat(state.messages ?? [],!state.muted)}</div></div>`;
}

const phaseNames = {
  uno:'Mesa de cartas', intro:'Cómo jugar', prepare:'Preparación', frontier:'Campaña', bingo:'Bingo en juego', question:'Pregunta', answer:'Respuesta', result:'Resultados', debate:'Debate', vote:'Votación',
  clue:'Pistas', lastGuess:'Última oportunidad', word:'Elige una palabra', drawing:'Dibujo en directo', statements:'Preparación',
  merge:'Comparar respuestas', case:'Preparar juicio', trialIntro:'Presentación del caso', testimony:'Juicio', verdict:'Votación del jurado', judgeTie:'Desempate del juez',
  awards:'Premios del juicio', summary:'Clasificación',
};
function field(label,key,placeholder,max = 180,kind = 'input') {
  const value = drafts.get(key) ?? '';
  const attributes = `name="${key}" maxlength="${max}" placeholder="${esc(placeholder)}" required autocomplete="off"`;
  return `<label class="field"><span>${esc(label)}</span>${kind === 'textarea' ?
    `<textarea rows="2" ${attributes}>${esc(value)}</textarea>` : `<input ${attributes} value="${esc(value)}">`}</label>`;
}
function wrapForm(contents, submit = 'Confirmar', kind = 'submit') {
  return `<form class="play-form" data-form="${kind}">${contents}<button type="submit" class="primary">${submit}</button></form>`;
}
function waiting(g, detail) {
  return `<div class="waiting"><strong>${g.done ? 'Confirmado' : esc(detail || 'Esperando al resto…')}</strong>
  ${g.total ? `<p>${g.progress} de ${g.total} han respondido</p><progress value="${g.progress}" max="${g.total}"></progress><small>${g.pending.length ? 'Pendientes: ' + g.pending.map(id => esc(name(id))).join(', ') : ''}</small>` : ''}</div>`;
}
function question(g) {
  return g.question ? `<h2 class="question">${esc(g.question)}</h2>` : '';
}
function choiceGroup(values, key = 'choice') {
  return `<div class="choices">${values.map(({ value, label, player }) => `<label class="choice"><input type="radio" name="${key}" value="${esc(value)}"${checked(String(drafts.get(key) ?? '') === String(value))} required>
    <span>${player ? avatar(person(player)) : ''}${esc(label)}</span></label>`).join('')}</div>`;
}
function percentageForm(g) {
  const value = Number(drafts.get('percent') ?? 50);
  return question(g) + (g.canAct ? wrapForm(`<div class="percent-card"><output id="percent-value" for="percent">${value}<span>%</span></output><input type="range" id="percent" name="percent" min="0" max="100" step="1" value="${value}" style="--value:${value}%" aria-label="Porcentaje"><div class="scale-labels"><span>0 %</span><span>50 %</span><span>100 %</span></div></div>`) : waiting(g));
}
function prepareForm(g) {
  if (g.game === 'bingo') return bingoSetup(g);
  if (!g.canAct) return waiting(g);
  if (['media','infiltrado','conexion'].includes(g.game)) return wrapForm(field('Propón una pregunta','question',g.game === 'conexion' ? 'Di algo que encontrarías en una cocina…' : '¿Qué probabilidad hay de que…?',180,'textarea'),'Enviar pregunta');
  return wrapForm(Array.from({ length:g.questionCount },(_,index) => {
    const n = index + 1;
    if (g.game === 'bingo') return field('Casilla ' + n,'w' + index,'Escribe una palabra',36);
    if (g.game === 'dibujo') return field('Palabra ' + n,'w' + index,'Algo que se pueda dibujar',64);
    if (g.game === 'prefieres') return `<fieldset><legend>Dilema ${n}</legend>${field('Opción A','a' + index,'Poder teletransportarte',120)}${field('Opción B','b' + index,'Poder viajar en el tiempo',120)}</fieldset>`;
    if (g.game === 'verdades') return `<fieldset><legend>Turno ${n}</legend>${truthFields(index)}</fieldset>`;
    return `<fieldset><legend>Pregunta ${n}</legend>${field('Escribe la pregunta','q' + index,'¿Quién es más probable que…?',170)}
      <label class="field"><span>Categoría</span><select name="category${index}">${categories.map(item => option(item,item,drafts.get('category' + index))).join('')}</select></label></fieldset>`;
  }).join(''),'Guardar');
}
function truthFields(index) {
  return field('Primera verdad','t' + index + 'a','Algo que hayas hecho')
    + field('Segunda verdad','t' + index + 'b','Otro hecho sobre ti')
    + field('Mentira','t' + index + 'c','Una historia que parezca real');
}
function trialResults(data) {
  return data?.exhibits?.length ? `<details class="history"><summary>Pruebas del caso</summary>${data.exhibits.map(item=>`<p><b>${esc(item.title)}</b> · ${esc(item.status)} · ${esc(item.note)}</p>`).join('')}</details>` : '';
}
function resultArea(data) {
  if (!data) return '';
  const { rows = [], media, winners, question:prompt } = data;
  return `<section class="result-content"><h2>${esc(data.title)}</h2>${prompt && prompt !== state.game?.question ? `<p class="result-question">${esc(prompt)}</p>` : ''}
    ${Number.isFinite(media) ? `<div class="media-display"><strong>${fmt(media)}<small>%</small></strong><div class="media-track"><i style="left:${media}%"></i>${rows.map((row,i) => `<span style="left:${row.value}%;--reveal:${i}" title="${esc(name(row.player))}: ${fmt(row.value)} %">${esc(person(row.player)?.avatar ?? '•')}</span>`).join('')}</div><div class="scale-labels"><span>0 %</span><span>100 %</span></div></div>` : ''}
    ${data.counts ? `<div class="counts">${Object.entries(data.counts).map(([id,count]) => `<span class="pill">${esc(person(id)?.name ?? id)} · ${count}</span>`).join('')}</div>` : ''}
    ${rows.length ? `<div class="results-list">${rows.map((row,i) => `<div class="result-row" style="--reveal:${i}">
      ${row.player ? avatar(person(row.player)) : ''}<div><strong>${esc(row.label ?? name(row.player))}</strong>
      ${row.players?.length ? `<small>${row.players.map(id => `<span class="answer-avatar">${avatar(person(id))}${esc(name(id))}</span>`).join('')}</small>` : ''}
      ${row.target ? `<small>Votó a ${esc(name(row.target))}</small>` : ''}
      ${Number.isFinite(row.percent) ? `<progress value="${row.percent}" max="100"></progress>` : ''}
      ${Number.isFinite(row.delta) ? `<small>A ${fmt(row.delta)} puntos porcentuales de la media</small>` : ''}</div>
      ${Number.isFinite(row.value) ? `<strong>${fmt(row.percent ?? row.value)}${row.percent !== undefined || media !== undefined ? ' %' : row.unit ? ' ' + esc(row.unit) : ''}</strong>` : ''}
      ${row.points !== undefined ? `<span class="points">+${nf(Array.isArray(row.points) ? Math.max(...row.points) : row.points)} pts${Array.isArray(row.points) ? ' máx.' : ''}</span>` : ''}
      </div>`).join('')}</div>` : ''}
    ${data.guess ? `<p>Último intento: <strong>${esc(data.guess)}</strong> · ${data.guessed ? 'Acierto' : 'Fallo'}</p>` : ''}
    ${data.sentence ? `<p class="sentence">${esc(data.sentence)}</p>` : ''}
    ${data.impostors?.length ? `<p>Identidad revelada: ${data.impostors.map(id => esc(name(id))).join(', ')}.</p>` : ''}
    ${winners?.length ? `<p class="winner-label">${winners.length === 1 ? '★ ' : '★ '} ${winners.map(id => esc(name(id))).join(', ')}</p>` : ''}</section>`;
}
function socialForm(g) {
  const plays = g.game === 'prefieres' ? g.options.map((label,index) => ({ label, value:String(index) })) :
    state.players.filter(player => !g.eliminated.includes(player.id)).map(player => ({ label:player.name, player:player.id, value:player.id }));
  const options = g.canVoteSelf === false ? plays.filter(item => item.value !== state.self) : plays;
  return question(g) + (g.canAct ? wrapForm(choiceGroup(options) +
    (g.scoring === 'predicción' ? '<fieldset><legend>¿Cuál crees que será la opción más votada?</legend>' + choiceGroup(plays,'predict') + '</fieldset>' : '')) : waiting(g));
}
const trialPhases = ['Presentación del caso','Acusación del fiscal','Defensa del abogado','Declaración del acusado','Testigos e interrogatorio','Argumentos finales','Votación del jurado','Veredicto'];
const trialRoleText = {
  Acusado:'Cuenta tu versión de lo ocurrido y aclara las dudas sobre los hechos.',
  Fiscalía:'Convence al jurado de que el acusado es culpable. Puedes presentar pruebas y hacer una pregunta.',
  Defensa:'Defiende al acusado. Presenta tu versión, cuestiona las pruebas y busca un veredicto de inocencia.',
  Juez:'Vigila el procedimiento, resuelve las objeciones y desempata si se te pide.',
  Jurado:'Escucha a ambas partes y vota culpable o inocente según lo que te convenza.',
  'Testigo de la defensa':'Cuenta lo que viste desde el punto de vista de la defensa y responde si te preguntan.',
  'Testigo de la fiscalía':'Cuenta lo que viste desde el punto de vista de la fiscalía y responde si te preguntan.',
};
const trialRoleOf = (g,id) => Object.entries(g.roles).find(([,ids])=>Array.isArray(ids)?ids.includes(id):ids===id)?.[0] ?? 'Tribunal';
function trialCourt(g) {
  const coordinates = {'Juez':[50,31],'Fiscalía':[26,57],'Defensa':[74,57],'Acusado':[50,71],'Testigo de la defensa':[63,43],'Testigo de la fiscalía':[38,43],'Jurado':[17,85]};
  const speaker = g.caseFile?.objection ? g.moderator : g.speakers?.[0];
  const focus = coordinates[trialRoleOf(g,speaker)] ?? [50,50];
  return `<div class="court court-scene ${speaker?'court-focus':''} ${g.revealed?'court-reveal':''}" style="--camera-x:${focus[0]}%;--camera-y:${focus[1]}%">${cover('tribunal','court-background')}
    <div class="court-actors">${Object.entries(g.roles).flatMap(([role,ids]) => (Array.isArray(ids) ? ids : [ids]).map((id,index) => {
      const [x,y] = coordinates[role];
      return `<div class="court-actor ${id===speaker || g.revealed && id===g.moderator ? 'speaks' : ''}" style="--x:${x + index % 12 * 6}%;--y:${y + Math.floor(index / 12) * 7}%">${avatar(person(id))}
        <span><b>${esc(name(id))}</b><small>${esc(role)}</small></span></div>`;
    })).join('')}</div>${g.revealed ? '<span class="gavel" aria-hidden="true"></span>' : ''}</div>`;
}
function trialLine(g,line) {
  const role = trialRoleOf(g,line.by);
  const color = ({Fiscalía:'#ff9c8b',Defensa:'#9ccafd',Acusado:'#ffe19b',Juez:'#d6acee'})[role] ?? '#b3e1d0';
  return `<article class="trial-line" style="--speaker:${color}">${avatar(person(line.by))}<div><strong>${esc(name(line.by))} <small>${esc(role)}</small></strong><div class="trial-kind">${esc(line.kind)}${line.target ? ' · a ' + esc(name(line.target)) : ''}</div><p>${esc(line.text)}</p></div></article>`;
}
function trialExperience(g) {
  const key = g.trialKey ?? '';
  const step = ['verdict','judgeTie'].includes(g.phase) ? 6 : ['awards','result'].includes(g.phase) ? 7 :
    g.phase!=='testimony' ? 0 : ['fiscal','pruebaFiscal'].includes(key) ? 1 : ['defensa','pruebaDefensa'].includes(key) ? 2 :
    key==='acusado' ? 3 : key.startsWith('cierre') ? 5 : 4;
  const header = `<div class="trial-context"><header class="trial-case"><small>CASO DEL DÍA · ACUSADO</small><span>${esc(name(g.roles.Acusado))}${g.deadline ? ' <output id="clock" class="clock trial-clock" role="timer" aria-label="Tiempo de intervención"></output>' : ''}</span><h2>${esc(g.question ?? 'Se está redactando la acusación')}</h2></header>
    <ol class="trial-progress" aria-label="Fases del juicio">${trialPhases.map((label,i)=>`<li ${i===step?'aria-current="step"':''}><b>${i+1}</b><span>${label}</span></li>`).join('')}</ol></div>`;
  const previous = g.trialRecord.at(-1);
  const history = previous ? `<details class="history trial-transcript"><summary>Acta de declaraciones (${g.trialRecord.length})</summary>${g.trialRecord.slice().reverse().map(line=>trialLine(g,line)).join('')}</details>` : '';
  let scene = '';
  if (g.phase==='case') {
    scene = g.canAct ? wrapForm(field('Escribe la acusación','case','Se comió las patatas y escondió la bolsa…',220,'textarea'),'Abrir el juicio') : waiting(g,'Se está preparando el caso');
  } else if (g.phase==='trialIntro') {
    scene = `<div class="trial-instruction"><small>TU PAPEL</small><h2>${esc(g.role ?? 'Espectador')}</h2><p>${esc(trialRoleText[g.role] ?? 'Escucha las declaraciones.')}</p>
      <p>La fiscalía argumenta primero. La defensa replica, el acusado y los testigos declaran, y las partes hacen preguntas. Al final el jurado decide.</p></div>
      <ul class="trial-cast">${Object.entries(g.roles).flatMap(([role,ids])=>(Array.isArray(ids)?ids:[ids]).map(id=>`<li>${avatar(person(id))}<strong>${esc(name(id))}</strong><span>${esc(role)}</span></li>`)).join('')}</ul>
      ${g.canAct?wrapForm('','Estoy listo'):waiting(g,'Esperando a que todos lean su papel')}`;
  } else if (g.phase==='testimony') {
    const id = g.speakers[0];
    const yours = id === state.self && !g.caseFile?.objection;
    const asking = g.trialTargets.length>0;
    const prompt = g.trialPrompt;
    const instruction = g.caseFile?.objection ? 'El tribunal debe resolver una objeción antes de que siga la intervención.' :
      prompt ? 'Responde a la pregunta indicada. Puedes enviar varios mensajes.' :
      key.startsWith('pregunta') ? 'Formula una pregunta y elige a quién va dirigida. Esa persona tendrá el siguiente turno.' :
      step===5 ? 'Resume tu mejor argumento y pide al jurado el veredicto que defiendes.' : trialRoleText[trialRoleOf(g,id)];
    scene = `<section class="trial-instruction ${yours?'your-turn':''}"><small>${esc(g.trialSection ?? trialPhases[step])}</small>
      <h2>${yours?'¡Es tu turno!':esc(name(g.caseFile?.objection ? g.moderator : id))+' tiene la palabra'}</h2><p>${esc(instruction)}${yours?'':' Escucha y consulta el acta mientras esperas.'}</p></section>
      ${prompt ? trialLine(g,{...prompt,kind:'pregunta'}) : ''}
      ${previous && (!prompt || previous.kind!=='pregunta') ? `<div aria-live="polite">${trialLine(g,previous)}</div>` : ''}
      ${yours?`<form data-form="trial-speak" class="play-form">
        ${asking?`<label class="field"><span>Pregunta dirigida a</span><select name="trialTarget" required>${g.trialTargets.map(id=>option(id,name(id),drafts.get('trialTarget'))).join('')}</select></label>`:''}
        ${field(asking?'Tu pregunta':prompt?'Tu respuesta':'Tu intervención','trialSpeech','Escribe tu mensaje…',400,'textarea')}
        <div class="actions"><button type="submit" class="primary">${asking?'Hacer pregunta':'Enviar mensaje'}</button><button type="button" class="secondary" data-do="skip">Finalizar intervención</button></div></form>`:''}
      <details class="history" ${g.caseFile?.objection?'open':''}><summary>Expediente y pruebas</summary>${trialFolder(g)}</details>`;
  } else if (step===6) {
    const choices = [{label:'Culpable',value:'culpable'},{label:'Inocente',value:'inocente'}];
    scene = `<div class="trial-instruction"><h2>${g.phase==='judgeTie'?'El juez desempata':'El jurado vota'}</h2><p>${g.canAct?'Lee el acta si quieres repasar las declaraciones. Tu voto es privado hasta el veredicto.':'Espera mientras el tribunal decide.'}</p></div>` +
      (g.canAct ? wrapForm(choiceGroup(choices) + (g.predict && g.phase==='verdict' ? '<fieldset><legend>Predice el veredicto</legend>'+choiceGroup(choices,'predict')+'</fieldset>' : ''),'Confirmar voto') : waiting(g));
  } else if (g.phase==='awards') {
    scene = `<section class="trial-reveal"><small>EL TRIBUNAL HA DECIDIDO</small><h2>${esc(g.revealed)}</h2><p>${esc(g.sentence ?? '')}</p><p>${g.trialTally?.culpable ?? 0} votos de culpable · ${g.trialTally?.inocente ?? 0} votos de inocente</p></section><h2>Premios de interpretación</h2>` +
      (g.canAct ? wrapForm(g.awards.map((award,i) => `<label class="field"><span>${esc(award)}</span><select name="award${i}"><option value="">Sin voto</option>
       ${state.players.filter(player => player.id !== state.self).map(player => option(player.id,player.name,drafts.get('award'+i))).join('')}</select></label>`).join(''),'Votar premios') : waiting(g));
  } else {
    scene = '<div class="trial-reveal">'+resultArea(g.result)+trialResults(g.result)+'</div>';
  }
  return header + trialCourt(g) + scene + history;
}
function scoreRows(scores) {
  const sorted = Object.entries(scores).sort((a,b) => b[1] - a[1]);
  return sorted.map(([id,score]) =>
    `<div class="score-row"><span>${sorted.findIndex(([,points]) => points === score) + 1}</span>${avatar(person(id))}<strong>${esc(name(id))}</strong><span class="points">${nf(score)} pts</span></div>`).join('');
}
function summary(g) {
  const voteRounds = g.history?.filter(row => row.totalVotes) ?? [];
  const sortedConsensus = [...voteRounds].sort((a,b) => b.consensus - a.consensus);
  const raw = Object.entries(g.score).sort((a,b) => b[1] - a[1]);
  const final = !g.next && state.plan.length > 1;
  const finalists = final ? Object.entries(g.tournament).sort((a,b) => b[1] - a[1]) : raw;
  const scored = finalists.some(([,score]) => score > 0) && !g.cancelled;
  const podium = scored ? finalists.slice(0,3) : [];
  const glow = podium.length ? '<div class="confetti" aria-hidden="true">' + Array.from({ length:20 },(_,i) => `<i style="--n:${i};--c:${colors[i % colors.length]}"></i>`).join('') + '</div>' : '';
  return `<div class="summary">${glow}<h2>${g.cancelled ? 'Partida interrumpida' : final ? 'Clasificación del torneo' : podium.length ? 'Podio de la partida' : 'Partida terminada'}</h2>
  ${g.cancelled ? `<p>${esc(g.cancelled)}</p>` : ''}
  ${podium.length ? `<div class="podium">${podium.map(([id,n],i) =>
    `<div style="--place:${i}">${avatar(person(id),i === 0 ? 'celebra-' + (person(id)?.celebration ?? 'salto') : '')}<strong>${esc(name(id))}</strong><span>${nf(n)} pts</span><b>${i+1}</b></div>`).join('')}</div>` : ''}
  ${g.bingo?.winner ? `<p class="bingo-final">¡Bingo de ${esc(name(g.bingo.winner))}!</p>` : ''}
  ${Object.values(g.normal ?? {}).some(Boolean) ? `<details class="history" open><summary>Puntos añadidos a la sala</summary>${scoreRows(g.normal)}</details>` : ''}
  ${!g.social || final ? `<section class="score-list">${scoreRows(final ? g.tournament : g.score)}</section>` : ''}
  ${state.plan.length > 1 ? `<details class="history"><summary>Puntos por minijuego</summary>${g.tournamentRounds.map(row => `<h3>${games[row.game].name}</h3>${Object.keys(row.raw).map(id => `<p>${esc(name(id))} · ${nf(row.raw[id])} del juego · ${row.points[id] ?? 0} de sala</p>`).join('')}`).join('')}</details>` : ''}
  ${g.game === 'probable' ? `<details class="history"><summary>Estadísticas del grupo</summary>
    ${sortedConsensus.length ? `<p><strong>Mayor consenso</strong> · ${esc(sortedConsensus[0].question)}</p><p><strong>Más dividida</strong> · ${esc(sortedConsensus.at(-1).question)}</p>` : ''}
    ${state.players.map(player => {
    const wins = g.history.filter(row => row.winners?.includes(player.id));
    const received = g.history.reduce((total,row) => total + (row.rows?.find(item => item.player === player.id)?.value ?? 0),0);
    const highlights = [...new Set(wins.map(row => row.category).filter(Boolean))].join(', ');
    return `<p><strong>${esc(player.name)}</strong> · ${received} votos recibidos ${wins.length ? '· Ganó en ' + wins.map(row => esc(row.question)).join(' / ') : ''}${highlights ? ' · Destacó en ' + esc(highlights) : ''}</p>`;
  }).join('')}</details>` : ''}
  ${g.hiddenHistory?.length ? `<details class="history"><summary>Así engañó el infiltrado</summary>
    ${g.hiddenHistory.map(row => `<section><h3>Partida ${row.stage}, ronda ${row.round}</h3><p>${esc(row.question)}</p><p>Pista: <strong>${esc(row.hint)}</strong></p><p>Media: ${fmt(row.media)} % · Eliminado: ${esc(name(row.eliminated))}</p>
    ${row.impostors ? `<p>Infiltrado: ${row.impostors.map(id => esc(name(id))).join(', ')}</p>` : ''}
    <p>${row.rows.map(answer => esc(name(answer.player)) + ' ' + answer.value + ' %').join(' · ')}</p>${row.votes.map(vote => `<p>${Object.entries(vote.votes).map(([id,target]) => esc(name(id)) + ' votó a ' + esc(name(target))).join(' · ')}</p>`).join('')}</section>`).join('')}
    </details>` : ''}
  ${g.history?.length ? `<details class="history"><summary>Historial de rondas</summary>${g.history.map(row => `<details class="history"><summary>${esc(row.title)}</summary>${resultArea(row)}</details>`).join('')}</details>` : ''}
  ${isHost() ? `<div class="actions summary-actions">${g.next ? `<button class="primary" data-do="next-game">Jugar a ${esc(games[g.next].name)}</button>` : '<button class="primary" data-do="replay">Volver a jugar</button>'}<button class="secondary" data-do="lobby">Volver a la sala</button></div>` : '<p class="muted">El anfitrión elige la siguiente partida.</p>'}</div>`;
}
const bingoSlots = [[0,2,4,6,8],[0,1,3,5,7],[1,2,4,5,8]];
function bingoGrid(render) {
  return `<div class="bingo-ticket">${bingoSlots.map((row,i)=>`<div class="bingo-row">${Array.from({length:9},(_,j)=>{
    const col = row.indexOf(j);
    return col < 0 ? '<span aria-hidden="true" class="bingo-blank"></span>' : render(i*5+col);
  }).join('')}</div>`).join('')}</div>`;
}
function bingoSetup(g) {
  if (!g.canAct) return waiting(g,'Esperando a que todos completen su cartón.');
  return '<h2>Rellena tu cartón</h2><p>Escribe 15 palabras distintas que creas que vas a escuchar.</p>' + wrapForm(bingoGrid(index=>
    `<input name="w${index}" value="${esc(drafts.get('w'+index) ?? '')}" aria-label="Casilla ${index+1}" placeholder="${index+1}" maxlength="36" required>`),'Guardar cartón');
}
function bingoBoard(g) {
  const b = g.bingo;
  const pending = b.checks.some(check=>check.player===state.self);
  const notices = b.checks.filter(check=>check.canVote).map(check=>`<article class="bingo-check"><strong>¿Se ha dicho «${esc(check.word)}»?</strong><small>Lo ha marcado ${esc(name(check.player))}</small>
    <div class="actions"><button class="primary" data-do="bingo-vote" data-vote="yes" data-id="${check.id}">Verdad</button>
    <button class="secondary" data-do="bingo-vote" data-vote="no" data-id="${check.id}">Mentira</button>
    <button class="chip" data-do="bingo-vote" data-vote="abstain" data-id="${check.id}">No sé</button></div></article>`).join('');
  return `<div class="bingo-table">${notices}
    ${b.notice ? `<p class="bingo-status" role="status">${b.notice.kind === 'line' ? esc(name(b.notice.player)) + ' ha cantado línea (+40).' : '«' + esc(b.notice.word) + '» · ' + (b.notice.accepted ? 'Confirmada' : 'Sin mayoría. La casilla sigue abierta.')}</p>` : ''}
    ${b.card ? bingoGrid(index=>{
      const marked = b.marks.includes(index);
      return `<button data-do="bingo-mark" data-id="${index}" class="bingo-square ${marked?'marked':''}" ${marked||pending?'disabled':''}>${esc(b.card[index])}</button>`;
    }) : '<p>Estás viendo el bingo como espectador.</p>'}
    ${b.card ? `<div class="actions bingo-controls">
      <button class="secondary" data-do="bingo-line" ${b.canLine?'':'disabled'}>Cantar línea · 40 pts</button>
      <button class="primary" data-do="bingo-win" ${b.canBingo?'':'disabled'}>Cantar bingo · 60 pts</button>
      <span class="pill">${b.marks.length}/15</span>
      ${pending ? '<small>Esperando la votación de tu casilla…</small>' : ''}
      </div>` : ''}</div>`;
}
function waitingControls(g) {
  if (!isHost() || (g.deadline || !g.pending.length && !['bingo','frontier','uno'].includes(g.phase))) return '';
  const pending = g.phase === 'uno' ? [g.uno.turn] : g.phase === 'frontier' ? [g.frontier.turn] : g.phase === 'bingo' ? state.players.map(player=>player.id) : g.pending;
  const names = pending.filter(id=>id && id!==state.self);
  return names.length ? `<section class="panel"><h2>${g.phase === 'bingo'?'Jugadores':['frontier','uno'].includes(g.phase)?'Turno en curso':'Pendientes de enviar'}</h2>${names.map(id=>
    `<div class="player-row">${avatar(person(id))}<strong>${esc(name(id))}</strong><button class="chip" data-do="dismiss" data-id="${esc(id)}">Retirar de la partida</button></div>`).join('')}</section>` : '';
}
const frontierSteps = { setup:'Despliegue inicial',reinforce:'Refuerzos',attack:'Ataque',fortify:'Fortificación',spoils:'Canje tras la conquista' };
const frontierGlyphs = ['◆','♞','✹','✦'];
function frontierSelection(board) {
  const turn = board.turn === state.self;
  const from = drafts.has('frontierFrom') ? Number(drafts.get('frontierFrom')) : null;
  const to = drafts.has('frontierTo') ? Number(drafts.get('frontierTo')) : null;
  const owned = board.tiles[from]?.owner === state.self;
  if (!turn || !owned) return {turn,from:null,to:null};
  return {turn,from,to:frontierMap(board.map).adjacent(from,to) ? to : null};
}
function selectFrontierTile(index) {
  const board = state.game?.frontier;
  if (!board || !Number.isInteger(index) || !board.tiles[index]) return;
  const {turn,from} = frontierSelection(board);
  if (!turn || board.occupation) return;
  if ((board.step==='attack' || board.step==='fortify') && from!==null && frontierMap(board.map).adjacent(from,index) &&
      (board.step==='attack' ? board.tiles[index].owner!==state.self : board.tiles[index].owner===state.self)) {
    drafts.set('frontierTo',index);
  } else if (board.tiles[index].owner===state.self) {
    drafts.set('frontierFrom',index);
    drafts.delete('frontierTo');
  }
  drafts.delete('frontierAmount');
  draw();
}
const dieDots={1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
function dieFace(n){return `<b class="die-face" aria-label="${n}">${Array.from({length:9},(_,i)=>`<i class="${dieDots[n].includes(i)?'dot':''}"></i>`).join('')}</b>`;}
let battleShown='';let battleTimer;
function showBattleOverlay(){
 const g=state?.game,b=g?.frontier,r=b?.roll;if(g?.phase!=='frontier'||!r)return;
 const key=state.code+':'+g.serial+':'+r.revision;if(key===battleShown)return;battleShown=key;
 const old=document.querySelector('.battle-overlay');old?.remove();clearTimeout(battleTimer);
 const map=frontierMap(b.map),el=document.createElement('div');el.className='battle-overlay';el.setAttribute('role','status');el.innerHTML=`<div class="battle-modal"><span class="battle-kicker">⚔ ENFRENTAMIENTO</span><h2>${esc(map.territories[r.from].name)} <span>vs.</span> ${esc(map.territories[r.to].name)}</h2><div class="battle-sides"><div><small>ATACANTE</small><div class="dice-group attack-dice">${r.attacker.map(dieFace).join('')}</div><strong>−${r.lostAttack??0} tropas</strong></div><i>VS</i><div><small>DEFENSOR</small><div class="dice-group defense-dice">${r.defender.map(dieFace).join('')}</div><strong>−${r.lostDefense??0} tropas</strong></div></div><p>${r.rolls??1} ${r.rolls===1?'tirada':'tiradas'} · ${b.occupation?'¡Territorio conquistado!':'Resultado del combate'}</p></div>`;
 document.body.append(el);battleTimer=setTimeout(()=>el.remove(),2600);el.addEventListener('click',()=>el.remove());
}
const unoPalette=['rojo','amarillo','verde','azul'];
const unoCardLabel=c=>({salto:'⊘',giro:'↻',comodín:'✦'}[c.value]??c.value);
function unoCard(c,active=false,interactive=false){const label=unoCardLabel(c);return `<${interactive?'button':'div'} class="uno-card ${c.color} ${active?'playable':''}" ${interactive?`data-do="uno-card" data-id="${c.id}" ${active?'':'disabled'}`:''} aria-label="${esc(c.color+' '+c.value)}"><span>${esc(label)}</span><b>${esc(label)}</b><span>${esc(label)}</span></${interactive?'button':'div'}>`;}
function unoBoard(u){const turn=u.turn===state.self,hand=u.hand;const controls=turn?(u.chooseStart?`<div class="uno-colors">${unoPalette.map(c=>`<button class="uno-color ${c}" data-do="uno-move" data-id="color" data-color="${c}">${c}</button>`).join('')}</div>`:u.challenge?`<div class="actions"><button class="primary" data-do="uno-move" data-id="accept">Robar 4</button><button class="secondary" data-do="uno-move" data-id="challenge">Impugnar +4</button></div>`:`<div class="actions"><button class="primary" data-do="uno-move" data-id="draw" ${u.drawn!==null?'disabled':''}>Robar carta</button><button class="secondary" data-do="uno-move" data-id="pass" ${u.drawn===null?'disabled':''}>Pasar</button>${hand.length===2?`<button class="uno-call" data-do="uno-move" data-id="declare" ${u.declared===state.self?'disabled':''}>¡UNO!</button>`:''}</div>`):'';
 return `<div class="uno-table"><div class="uno-opponents">${u.players.map(id=>`<div class="uno-player ${id===u.turn?'current':''}">${avatar(person(id))}<strong>${id===state.self?'Tú':esc(name(id))}</strong><span>▰ ${u.counts[id]}</span></div>`).join('')}</div><div class="uno-center"><div><div class="uno-back"><b>UNO</b></div><small>${u.deckCount} en mazo</small></div><div><div class="uno-discard">${unoCard(u.top)}</div><small>Descarte</small></div><div class="uno-turn"><span class="turn-light"></span><strong>${turn?'¡Tu turno!':esc(name(u.turn))+' juega'}</strong><span>${u.direction===1?'↻':'↺'} Sentido ${u.direction===1?'horario':'antihorario'}</span><span class="uno-active ${u.color??''}">Color: ${u.color??'por elegir'}</span></div></div><div class="uno-notice" role="status">${esc(u.notice)}</div><div class="uno-controls">${controls}${u.catchable===state.self?'<button class="uno-call" data-do="uno-move" data-id="declare">¡UNO!</button>':u.catchable?'<button class="secondary" data-do="uno-move" data-id="catch">Denunciar UNO olvidado</button>':''}</div><div class="uno-hand-title"><strong>Tu mano · ${hand.length}</strong><small>${turn?'Las cartas disponibles brillan':'Esperando tu turno'}</small></div><div class="uno-hand">${hand.map(c=>unoCard(c,u.playable.includes(c.id),true)).join('')}</div></div>`;
}
function frontierBoard(board) {
  const {territories:frontierTerritories,regions:frontierRegions,bridges:frontierBridges,adjacent:frontierAdjacent,viewBox}=frontierMap(board.map);
  const spain=board.map==='españa';
  const { turn,from,to } = frontierSelection(board);
  const occ = board.occupation;
  const deploying = ['setup','reinforce','spoils'].includes(board.step);
  const origin = occ?.from ?? from;
  const target = occ?.to ?? to;
  const tile = frontierTerritories[deploying ? from : target];
  const territoryColor = id => frontierColors[board.roster.indexOf(id)] ?? '#657474';
  const tileName = index => frontierTerritories[index]?.name ?? 'Pendiente';
  const max = occ ? board.tiles[occ.from].units-1 : deploying ? board.reserve : from===null ? 0 :
    Math.min(board.step==='attack'?3:Infinity,board.tiles[from].units-1);
  const min = occ?.min ?? 1;
  const choose = board.step==='attack' ? 'Elige una frontera rival vecina.' : 'Elige un destino aliado vecino.';
  const deployHint = 'Elige un territorio propio para colocar tropas.';
  const phaseLabel = occ ? 'Ocupación' : frontierSteps[board.step];
  const tileMarkup = frontierTerritories.map(({id,name:place,x,y,path,region})=>{
    const hex = board.tiles[id];
    const isTarget = id===target;
    const legal = turn && origin!==null && board.tiles[origin].units>1 && frontierAdjacent(origin,id) && (board.step==='attack' ? hex.owner!==state.self : board.step==='fortify' && hex.owner===state.self);
    const struck = board.roll?.to===id;
    const occupied = struck && hex.owner===board.turn && !occ;
    return `<g class="territory${id===origin?' source':''}${isTarget?' target':''}${legal?' legal':''}${occupied?' captured':''}" data-do="frontier-tile" data-id="${id}" tabindex="0" role="button" aria-label="${esc(place+' · '+(hex.owner ? name(hex.owner) : 'Neutral')+' · '+hex.units+' tropas')}">
      <title>${esc(place+' · '+(hex.owner?name(hex.owner):'Neutral'))}</title>
      <path d="${path}" fill="${territoryColor(hex.owner)}" class="territory-shape" fill-rule="evenodd"/>
      </g>`;
  }).join('');
  // Render labels after every territory shape; reserve non-overlapping rectangles.
  const labels=[];
  const [,,mapWidth,mapHeight]=viewBox.split(' ').map(Number);
  const labelMarkup=frontierTerritories.map(({id,name:place,x,y,region})=>{
    const hex=board.tiles[id], text=String(hex.units);
    const words=place.split(' '), lines=[]; let current='';
    for(const word of words){if(current && (current+' '+word).length>15){lines.push(current);current=word;}else current+=(current?' ':'')+word;}if(current)lines.push(current);
    const w=Math.max(36,...lines.map(line=>line.length*6.2+12),text.length*8+16),h=29+lines.length*12;
    const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
    const offsets=[[0,0]];for(let r=16;r<=144;r+=16)for(let a=0;a<8;a++)offsets.push([Math.cos(a*Math.PI/4)*r,Math.sin(a*Math.PI/4)*r]);
    let best=null,score=Infinity;
    for(const [dx,dy] of offsets){const cx=clamp(x+dx,w/2+4,mapWidth-w/2-4),cy=clamp(y+dy,h/2+4,mapHeight-h/2-4);const b={l:cx-w/2,r:cx+w/2,t:cy-h/2,b:cy+h/2};const overlap=labels.reduce((n,a)=>n+Math.max(0,Math.min(a.r,b.r)-Math.max(a.l,b.l)+3)*Math.max(0,Math.min(a.b,b.b)-Math.max(a.t,b.t)+3),0);const cost=overlap*50+Math.hypot(cx-x,cy-y);if(cost<score){score=cost;best={...b,cx,cy};}if(cost===0)break;}
    labels.push(best);const {cx,cy}=best;
    return `<g class="territory-marker" data-do="frontier-tile" data-id="${id}" aria-hidden="true"><line x1="${x}" y1="${y}" x2="${cx}" y2="${cy}" class="marker-leader"/><g transform="translate(${cx} ${cy-h/2})"><rect x="${-w/2}" y="0" width="${w}" height="${h}" rx="7" fill="#112734" stroke="${territoryColor(hex.owner)}" stroke-width="2"/><rect x="${-w/2+3}" y="3" width="${w-6}" height="20" rx="5" fill="${territoryColor(hex.owner)}"/><text y="17" class="marker-units">${text}</text>${lines.map((line,i)=>`<text class="marker-name" y="${33+i*12}">${esc(line)}</text>`).join('')}</g></g>`;
  }).join('');
  const links = frontierBridges.map(([, ,p,q])=>`<line x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`).join('');
  const attackPath = board.roll ? frontierBridges.find(([a,b])=>a===board.roll.from&&b===board.roll.to || b===board.roll.from&&a===board.roll.to) : null;
  const attackLine = board.roll ? (() => {
    const [from,to] = [board.roll.from,board.roll.to].map(id=>frontierTerritories[id]);
    const [p,q] = attackPath ? attackPath.slice(2) : [[from.x,from.y],[to.x,to.y]];
    return `<line id="strike-${board.roll.revision}" class="world-strike" x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`;
  })() : '';
  const motion = board.motion && board.motion.revision === board.revision-1 ? board.motion : null;
  const motionMarkup = motion ? (() => {
    const end = frontierTerritories[motion.to];
    const start = frontierTerritories[motion.from] ?? end;
    return `<g id="motion-${motion.revision}" class="world-motion" aria-hidden="true" style="--dx:${start.x-end.x}px;--dy:${start.y-end.y}px"><circle cx="${end.x}" cy="${end.y}" r="16"/><text x="${end.x}" y="${end.y-17}">+${motion.amount}</text></g>`;
  })() : '';
  const ready = turn && max>=min && (occ || deploying && from!==null || !deploying && from!==null && to!==null);
  const move = occ?'occupy':deploying?'deploy':board.step==='attack'?'attack':'fortify';
  const amountLabel = board.step==='attack'&&!occ?'Dados':'Tropas';
  const actionTitle = ({occupy:'Ocupar',deploy:'Desplegar',attack:'Tirar dados',fortify:'Fortificar'})[move];
  const hint = occ ? `Mueve al menos ${occ.min} tropas a ${tileName(occ.to)}.` : deploying ? deployHint : from===null ? 'Elige un territorio de origen.' : choose;
  const advanceLabel = ({setup:'Confirmar despliegue',reinforce:'Empezar ataque',spoils:'Volver al ataque',attack:'Terminar ataques',fortify:'Ceder turno'})[board.step];
  const forceTrade = ['reinforce','spoils'].includes(board.step) && board.cards.length>=5;
  return `<div class="frontier"><header class="frontier-command">
    <div><small>${spain?'ESPAÑA · 50 PROVINCIAS':'MUNDO · 42 TERRITORIOS'} · ${board.round ? 'Ronda ' + board.round : 'Preparación de campaña'}</small><strong>${phaseLabel}</strong></div>
    <div>${avatar(person(board.turn))}<span>${turn ? 'Tu turno' : esc(name(board.turn))}</span></div>
    ${deploying ? `<span class="pill">${board.reserve} tropas disponibles</span>` : ''}</header>
    <div class="world-toolbar"><div class="actions">
      <button class="secondary" data-do="world-zoom" data-id="-1" aria-label="Alejar mapa">−</button>
      <button class="secondary" data-do="world-zoom" data-id="1" aria-label="Acercar mapa">+</button>
      <button class="secondary" data-do="world-zoom" data-id="0">Restablecer mapa</button>
      <button class="secondary" data-do="world-fullscreen">Mapa grande</button>
    </div><span>${spain?'Mapa esquemático · rutas marítimas punteadas':'Desliza para recorrer el mapa al acercarlo.'}</span></div>
    <div class="frontier-map-scroll" tabindex="0" aria-label="Mapamundi desplazable"><svg class="frontier-map" style="--world-scale:${(drafts.get('worldZoom') ?? 100)/100}" viewBox="${viewBox}" aria-label="${spain?'España · 50 provincias':'Mundo · 42 territorios'}">
      <defs><pattern id="grid-world" width="118.2" height="62.25" patternUnits="userSpaceOnUse"><path d="M118 0H0V62" fill="none" stroke="#8ed0e4" stroke-opacity=".22"/></pattern></defs>
      <rect width="100%" height="100%" fill="#14333d"/><rect width="100%" height="100%" fill="url(#grid-world)"/>
      <g class="ocean-label">${spain?'<text x="20" y="680">ATLÁNTICO</text><text x="1050" y="720">MEDITERRÁNEO</text>':'<text x="135" y="346">PACÍFICO</text><text x="488" y="322">ATLÁNTICO</text><text x="1003" y="494">ÍNDICO</text>'}</g>
      <g class="frontier-bridges">${links}</g>${tileMarkup}${attackLine}${motionMarkup}<g class="map-markers">${labelMarkup}</g>
      </svg></div>
    <details class="world-info"><summary>${spain?'Comunidades autónomas':'Continentes'} · Refuerzos y jugadores</summary><div class="world-continents" aria-label="Refuerzos por continente">${frontierRegions.map(region=>`<span style="--land:${region.color}">${esc(region.name)} +${region.bonus}</span>`).join('')}</div>
    <div class="frontier-roster">${board.roster.map(id=>{
      const owned=board.tiles.filter(t=>t.owner===id);
      return `<span style="--f-owner:${territoryColor(id)}"><i></i>${esc(name(id))}<small>${owned.length} territorios · ${owned.reduce((sum,t)=>sum+t.units,0)} tropas · ${board.counts[id]??0} cartas</small><small>${(board.continents?.[id] ?? []).map(i=>frontierRegions[i].name).join(', ') || (owned.length?'Sin continentes completos':'Eliminado')}</small></span>`;
    }).join('')}</div>
    </details>${board.roll ? `<div class="frontier-battle" id="battle-${board.roll.revision}"><strong>${esc(tileName(board.roll.from))} → ${esc(tileName(board.roll.to))}</strong><span>Ataque ${board.roll.attacker.map(die=>dieFace(die)).join('')}</span><span>Defensa ${board.roll.defender.map(die=>dieFace(die)).join('')}</span><span>${board.roll.rolls ?? 1} tiradas · bajas ${board.roll.lostAttack ?? 0} / ${board.roll.lostDefense ?? 0}</span></div>` : ''}
    ${turn ? `<div class="frontier-tools"><p>${esc(hint)}${tile ? ' · ' + esc(tile.name) : ''}</p>
      ${ready && !forceTrade ? `<form data-form="frontier"><label>${amountLabel} <input name="frontierAmount" type="number" min="${min}" max="${max}" value="${drafts.get('frontierAmount') ?? max}" required></label> <button class="primary" type="submit" value="${move}">${actionTitle}</button>${move==='attack'?'<button class="secondary" type="submit" value="blitz" title="Repite las tiradas hasta conquistar, quedarte con una tropa o alcanzar el límite por acción">Ataque rápido</button>':''}</form>` : ''}
      ${!occ ? `<button class="secondary" data-do="frontier-advance" ${(deploying&&board.reserve>0)||forceTrade?'disabled':''}>${advanceLabel}</button>` : ''}
    </div>` : ''}
    ${board.mission ? `<div class="frontier-mission"><span class="pill">Carta privada</span> <strong>Tu misión</strong><p>${board.mission.regions ? 'Controla ' + board.mission.regions.map(i=>esc(frontierRegions[i].name)).join(' y ') + ' y ocupa al menos ' + board.mission.size + ' territorios.' : 'Controla ' + board.mission.size + ' territorios y conserva al menos dos tropas en ' + board.mission.fortified + ' de ellos.'}</p></div>` : ''}
    <details class="frontier-hand" ${forceTrade?'open':''}><summary>Tus cartas · ${board.cards.length}</summary><div><h3>Tus cartas</h3><small>${forceTrade?'Canje obligatorio antes de continuar.':'Canjea tres iguales o tres diferentes durante los refuerzos.'}</small></div>
      ${board.cards.length ? `<form data-form="frontier-cards" class="play-form"><div class="frontier-cards">${board.cards.map(card=>`<label class="frontier-card"><input type="checkbox" name="frontierCard" value="${card}" ${drafts.get('frontierCard-'+card)?'checked':''} ${!turn||!['reinforce','spoils'].includes(board.step)?'disabled':''}><b>${frontierGlyphs[card<frontierTerritories.length?card%3:3]}</b><span>${frontierSymbols[card<frontierTerritories.length?card%3:3]}</span><small>${esc(frontierTerritories[card]?.name ?? 'Cualquier cuerpo')}</small></label>`).join('')}</div>
      ${turn&&['reinforce','spoils'].includes(board.step)&&board.cards.length>=3 ? '<button class="primary" type="submit">Canjear tres cartas</button>' : ''}</form>` : '<p>Todavía no tienes cartas. Conquista al menos un territorio durante tu turno para ganar una.</p>'}
    </details>
    ${board.log.length ? `<details class="history"><summary>Crónica de la campaña</summary><ul>${board.log.slice(-12).reverse().map(entry=>`<li>${esc(name(entry.by))} · ${esc(entry.text)}</li>`).join('')}</ul></details>` : ''}
    </div>`;
}

function trialFolder(g) {
  const file = g.caseFile;
  if (!file) return '';
  const disputed = file.exhibits.find(item=>item.card===file.objection?.card);
  return `<div class="trial-folder">
    <div class="trial-docket"><div><small>TRIBUNAL · ACTA ${g.trialChapter}/${g.trialLength}</small><strong>${esc(g.trialSection)}</strong></div><progress max="${g.trialLength}" value="${g.trialChapter}"></progress></div>
    ${file.objection ? `<div class="trial-objection" role="status"><strong>¡Objeción! · ${esc(file.objection.reason)}</strong><p>${esc(name(file.objection.by))} impugna «${esc(disputed?.title)}».</p>
      ${file.moderates ? '<div class="actions"><button class="primary" data-do="trial-ruling" data-id="excluida">Aceptar y excluir</button><button class="secondary" data-do="trial-ruling" data-id="admitida">Desestimar</button></div>' : '<p>Se espera la decisión del tribunal.</p>'}</div>` : ''}
    ${file.own.length ? `<section class="trial-private"><h3>Tus pruebas privadas</h3><div class="trial-papers">${file.own.map(item=>`<article><b>${esc(item.title)}</b><p>${esc(item.hook)}</p></article>`).join('')}</div>
      ${file.canPresent ? `<form data-form="trial-evidence" class="play-form"><label>Prueba <select name="evidence">${file.own.map(item=>option(String(item.card),item.title,drafts.get('evidence'))).join('')}</select></label>
       ${field('Explica qué demuestra','trialNote','Relaciona la prueba con el caso',180,'textarea')}<button class="primary" type="submit">Presentar prueba</button></form>` : '<small>Podrás presentar pruebas en la fase de pruebas de tu equipo.</small>'}
    </section>` : ''}
    <div><h3>Expediente público</h3>${file.left ? `<small>Objeciones disponibles: ${file.left}</small>` : ''}
    ${file.exhibits.length ? `<div class="trial-papers">${file.exhibits.map(item=>`<article class="trial-evidence ${item.status==='excluida'?'excluded':''}"><span class="pill">${esc(item.status)}</span><b>${esc(item.title)}</b><p>${esc(item.note)}</p><small>${esc(name(item.by))}${item.reason?' · '+esc(item.reason):''}</small>
      ${item.canObject ? `<div class="actions">${file.reasons.map(reason=>`<button class="chip" data-do="trial-object" data-id="${item.card}" data-reason="${esc(reason)}">${esc(reason)}</button>`).join('')}</div>` : ''}</article>`).join('')}</div>` : '<p class="muted">Aún no se ha presentado ninguna prueba.</p>'}</div>
    </div>`;
}
function playContent(g) {
  if ((g.notPlaying || ['infiltrado','impostor'].includes(g.game) && g.eliminated.includes(state.self)) && !['summary','frontier','result','lastGuess'].includes(g.phase)) return '<p>Podrás jugar en la próxima partida de esta sala.</p>';
  switch (g.phase) {
    case 'intro': return `<div class="game-intro"><span>${cover(g.game)}</span><h2>${games[g.game].name}</h2><p>${games[g.game].rules}</p></div>`;
    case 'prepare': return prepareForm(g);
    case 'bingo': return bingoBoard(g);
    case 'frontier': return frontierBoard(g.frontier);
    case 'uno': return unoBoard(g.uno);
    case 'question':
      if (!g.canAct) return waiting(g,name(g.author) + ' está escribiendo la pregunta');
      return wrapForm(field('Escribe la pregunta','question',g.game === 'conexion' ? 'Di algo que encontrarías en una cocina…' : '¿Qué probabilidad hay de que…?',180,'textarea'),'Enviar pregunta');
    case 'answer':
      if (['media','infiltrado'].includes(g.game)) return percentageForm(g);
      if (g.game === 'conexion') return question(g) + (g.pair ? `<p class="role">Tu pareja es ${(g.partners ?? [g.pair]).map(id=>esc(name(id))).join(' y ')}</p>` : '') +
        (g.canAct ? wrapForm(field('Tu respuesta','answer','Escribe lo primero que pensarían tus amigos',120)) : waiting(g));
      return socialForm(g);
    case 'debate':
      if (g.game === 'infiltrado') return question(g) + resultArea({ title:'Defiende tu porcentaje',...g.percentage });
      if (g.game === 'verdades') return '<h2 class="question">Interroga a ' + esc(name(g.author)) + '</h2><ol class="statements">' +
        g.statements.map(text => '<li>' + esc(text) + '</li>').join('') + '</ol>';
      return question(g) + '<h2>¿Quién está improvisando la pista?</h2>' + clues(g);
    case 'vote':
      if (!g.canAct) return waiting(g);
      if (g.game === 'verdades') return '<h2>¿Cuál es la mentira?</h2>' + wrapForm(choiceGroup(g.statements.map((label,value) => ({label,value}))));
      return question(g) + '<h2>¿Quién es el impostor?</h2>' + wrapForm(choiceGroup((g.candidates ?? []).map(id => ({ label:name(id),value:id,player:id }))));
    case 'clue':
      return question(g) + clues(g) + (g.canAct ? wrapForm(field('Escribe una pista','clue','Tu pista',120),'Enviar pista') : waiting(g,name(g.speaker) + ' está preparando su pista'));
    case 'lastGuess':
      return '<h2>Última oportunidad</h2>' + (g.canAct ? wrapForm(field('¿Cuál era la palabra secreta?','lastGuess','Tu intento',120),'Adivinar') : waiting(g,name(g.speaker) + ' intenta adivinar la palabra'));
    case 'word':
      return g.canAct ? '<h2>¿Qué vas a dibujar?</h2>' + wrapForm(g.customDrawing ? field('Palabra o frase secreta','customDrawing','Escríbela aquí',64) + (g.choices.length?`<div class="drawing-suggestions"><small>O elige una sugerencia:</small>${g.choices.map(value=>`<button type="button" class="chip" data-do="drawing-choice" data-id="${esc(value)}">${esc(value)}</button>`).join('')}</div>`:'') : choiceGroup(g.choices.map(value => ({label:value,value}))), 'Empezar a dibujar') : waiting(g,name(g.author) + ' está eligiendo la palabra');
    case 'drawing':
      return `<div class="drawing-top"><strong>${esc(name(g.author))} dibuja</strong><span class="draw-hint">${esc(g.question)}</span></div><div id="board-slot"></div><p class="muted">${g.guessed.length} ${g.guessed.length === 1 ? 'persona ha acertado' : 'personas han acertado'}.</p>`;
    case 'statements':
      return g.canAct ? wrapForm(truthFields(0),'Guardar afirmaciones') : waiting(g,name(g.author) + ' está preparando sus afirmaciones');
    case 'merge':
      return question(g) + '<h2>¿Significan lo mismo?</h2>' + (g.canAct ? wrapForm(g.mergeOptions.map(([a,b],index) =>
        `<label class="check-line"><input type="checkbox" name="merge${index}"${checked(drafts.get('merge' + index))}> «${esc(a)}» y «${esc(b)}» coinciden</label>`).join(''),'Confirmar equivalencias') : waiting(g));
    case 'case':
    case 'trialIntro':
    case 'testimony':
    case 'verdict':
    case 'judgeTie':
    case 'awards': return trialExperience(g);
    case 'result': return g.game==='juicio' && g.roles?.Acusado ? trialExperience(g) : (g.game === 'dibujo' ? '<div id="board-slot"></div>' : '') + resultArea(g.result);
    case 'summary': return summary(g);
    default: return '';
  }
}
function clues(g) {
  return `<div class="clue-list">${(g.clues ?? []).map(clue => `<div>${avatar(person(clue.player))}<span><small>${esc(name(clue.player))}</small><strong>${esc(clue.text)}</strong></span></div>`).join('')}</div>`;
}
function play() {
  const g = state.game;
  const item = games[g.game];
  const allowChat = g.channel && !state.muted && !g.muted && (g.channel !== 'guess' || g.canGuess);
  const title = g.channel === 'guess' ? 'Intentos' : g.channel === 'spectator' ? 'Chat de espectadores' : g.channel === 'general' ? 'Chat de sala' : 'Debate';
  const skipActive = isHost() && g.phase !== 'testimony';
  const skip = skipActive && !g.caseFile?.objection && ['intro','debate','result','testimony'].includes(g.phase);
  return `<section class="room-top play-top" style="--accent:${item.color}"><div><div class="kicker"><i></i> ${esc(state.name)}</div><h1>${item.name}</h1></div>
    <div class="actions"><button class="secondary" data-do="rules" data-id="${g.game}">Cómo jugar</button><button class="secondary mobile-sidebar-toggle" data-do="play-sidebar" aria-expanded="false">Chat y puntos</button>${codeBtn()}<button class="text-btn" data-do="leave">Salir</button></div></section>
  <div class="room-layout play-layout ${g.phase==='frontier'?'world-layout':g.phase==='uno'?'uno-layout':''}"><div class="stack"><section data-scene="${g.game}" class="panel stage ${g.phase === 'summary' ? 'final-stage' : ''}" style="--accent:${item.color}">
  <div class="stage-head"><div class="stage-marquee" aria-hidden="true"><i></i><i></i><i></i></div>${cover(g.game,'stage-cover')}<div class="phase"><strong>${phaseNames[g.phase]}</strong>${g.round && g.phase !== 'summary' ? '<span>Ronda ' + g.round + (g.stage ? ' · Partida ' + g.stage : '') + '</span>' : ''}</div>
  ${g.role ? `<div class="role">Tu papel · ${esc(g.role)}</div>` : ''}${g.deadline && g.game!=='juicio' ? '<div id="clock" class="clock" role="timer"></div>' : ''}</div>
  ${g.deadline && g.game!=='juicio' ? '<div class="time-track"><i id="timebar"></i></div>' : ''}
  ${(g.sittingOut || g.notPlaying || g.eliminated.includes(state.self)) && g.phase !== 'lastGuess' ? '<p class="spectator">Estás viendo la partida como espectador.</p>' : ''}
  <div class="stage-body" style="--elapsed:${-Math.max(0,Date.now()-(g.phaseAt ?? Date.now()))}ms">${playContent(g)}</div>
  ${skip ? `<div class="stage-foot"><button class="secondary" data-do="skip">${g.phase === 'testimony' ? 'Cerrar intervención' : 'Continuar'}</button></div>` : ''}
  </section></div>
  <div class="stack play-sidebar"><button class="secondary mobile-sidebar-close" data-do="play-sidebar">Volver al juego ×</button>${g.channel || g.messages.length ? chat(g.messages ?? [],allowChat,title,g.channel === 'guess' ? 'Intenta adivinar la palabra…' : 'Escribe un mensaje…') : ''}
  ${waitingControls(g)}
  <details class="panel compact-score"><summary>Marcador de sala</summary><div class="score-list">${scoreRows(state.roomScores ?? {}) || '<p>Aún no hay puntos.</p>'}</div></details>
  <details class="panel compact-score"><summary>${g.game === 'bingo'?'Puntos de este cartón':'Puntos del minijuego'}</summary><div class="score-list">${scoreRows(g.score)}</div></details></div></div>`;
}
let clockKey = null;
let initialTime = 1;
function clock() {
  const deadline = state?.game?.deadline;
  const display = $('#clock');
  if (!deadline || !display) return;
  const remaining = Math.max(0,deadline - Date.now());
  const seconds = Math.ceil(remaining / 1000);
  display.textContent = Math.floor(seconds/60) + ':' + String(seconds % 60).padStart(2,'0');
  if (clockKey !== state.game.serial) {
    clockKey = state.game.serial;
    initialTime = Math.max(remaining,1);
  }
  display.classList.toggle('urgent',seconds <= 5);
  $('#timebar')?.style.setProperty('width',Math.min(100,remaining / initialTime * 100) + '%');
}
setInterval(clock,185);
function patchChildren(parent,next) {
  const incoming = [...next.childNodes];
  for (let i=0;i<incoming.length;i++) {
    const old = parent.childNodes[i];
    const fresh = incoming[i];
    if (!old) { parent.append(fresh.cloneNode(true)); continue; }
    if (old.nodeName !== fresh.nodeName || old.id !== fresh.id) { old.replaceWith(fresh.cloneNode(true)); continue; }
    if (old.nodeType === 3) { if (old.nodeValue !== fresh.nodeValue) old.nodeValue = fresh.nodeValue; continue; }
    if (old.nodeType !== 1 || ['board-slot','clock','timebar','typing'].includes(old.id)) continue;
    if (old.matches('input,textarea,select') && old.name === fresh.name) {
      old.disabled = fresh.disabled; old.required = fresh.required;
      if (['radio','checkbox'].includes(old.type)) {if(old.value!==fresh.value){old.replaceWith(fresh.cloneNode(true));continue;} if(document.activeElement!==old)old.checked=fresh.checked;}
      if (old.name === 'frontierAmount') {
        old.max = fresh.max;
        old.min = fresh.min;
        if (Number(old.value)>Number(fresh.max) || Number(old.value)<Number(fresh.min)) old.value = fresh.value;
      }
      if (old.name === 'frontierCard') {
        if (old.value !== fresh.value) old.replaceWith(fresh.cloneNode(true));
        else old.disabled = fresh.disabled;
      }
      continue;
    }
    for (const attr of [...old.attributes]) if (!fresh.hasAttribute(attr.name) && attr.name !== 'open') old.removeAttribute(attr.name);
    for (const attr of fresh.attributes) if (old.getAttribute(attr.name) !== attr.value && !(attr.name === 'style' && old.classList.contains('stage-body'))) old.setAttribute(attr.name,attr.value);
    patchChildren(old,fresh);
  }
  while (parent.childNodes.length > incoming.length) parent.lastChild.remove();
}
function draw() {
  document.body.dataset.screen=state?.game?'play':state?'lobby':'home';
  if(!state?.game)document.body.classList.remove('play-sidebar-open');
  const focused = app.contains(document.activeElement) ? document.activeElement : null;
  const focusKey = focused?.name;
  const cursorStart = focused?.selectionStart;
  const cursorEnd = focused?.selectionEnd;
  const oldMessages = $('#messages');
  const messageScroll = oldMessages ? oldMessages.scrollTop : 0;
  const end = !oldMessages || oldMessages.scrollHeight - oldMessages.scrollTop - oldMessages.clientHeight < 60;
  const preserve = board && (state?.game?.phase === 'drawing' && state.game.serial === boardPhase || state?.game?.game === 'dibujo' && state.game.phase === 'result' && state.game.serial === boardPhase + 1);
  if (preserve && board.holding()) {
    deferredDraw = true;
    return;
  }
  deferredDraw = false;
  drawHeader();
  if (!preserve) {
    board?.close();
    board = null;
    boardPhase = null;
  }
  const mainHTML = !state ? (room ? '<div class="panel waiting"><h2>Conectando con la sala…</h2></div>' : home()) : state.game ? play() : lobby();
  const markup = (connection ? `<div class="connection" role="status">${esc(connection)}</div>` : '') + mainHTML;
  const nextPhase = state?.game?.serial ?? (state ? state.code : room ? 'loading' : 'home');
  if (renderedPhase !== nextPhase) { app.innerHTML = markup; renderedPhase = nextPhase; }
  else {
    const next = document.createElement('template');
    next.innerHTML = markup;
    patchChildren(app,next.content);
  }
  if (state?.game?.game === 'dibujo' && state.game.phase === 'result' && state.game.drawingPhase) {
    if (!board) {
      boardPhase = state.game.drawingPhase;
      board = makeBoard(false,()=>{},false,boardPhase,()=>{});
    }
    board.close();
    board.root.classList.add('finished-board');
    const slot = $('#board-slot');
    if (slot && board.root.parentNode !== slot) slot.append(board.root);
  }
  if (state?.game?.phase === 'drawing') {
    if (!board) {
      boardPhase = state.game.serial;
      board = makeBoard(state.game.author === state.self,body => action('draw',body),state.game.advanced,boardPhase,() => { if (deferredDraw) draw(); });
    }
    const slot = $('#board-slot');
    if (slot && board.root.parentNode !== slot) slot.append(board.root);
  }
  const messages = $('#messages');
  const saved = drafts.get('chat');
  if (messages) messages.scrollTop = end ? messages.scrollHeight : messageScroll;
  if (saved && $('input[name="chat"]',app)) $('input[name="chat"]',app).value = saved;
  if (focusKey) {
    const replacement = [...app.querySelectorAll('input,textarea,select')].find(input => input.name === focusKey && (focused?.type !== 'radio' || focused.value === input.value));
    if (replacement && replacement !== focused) {
      replacement.focus({ preventScroll:true });
      if (cursorStart !== null && cursorStart !== undefined) {try{replacement.setSelectionRange?.(cursorStart,cursorEnd);}catch{}};
    }
  }
  clock();
  if(document.body.classList.contains('play-sidebar-open'))$('.mobile-sidebar-toggle')?.setAttribute('aria-expanded','true');
  showBattleOverlay();
}
function modal(kind,title,body) {
  modalKind = kind;
  dialog.innerHTML = `<div class="dialog-shell"><div class="section-head compact"><h2>${esc(title)}</h2><button class="icon-btn" data-do="close" aria-label="Cerrar">×</button></div><p id="dialog-status" class="dialog-status" role="alert" hidden></p>${body}</div>`;
  if (!dialog.open) dialog.showModal();
}
const line = (label,key,value = '',placeholder = '',type = 'text',optional = false,limit = 64) =>
  `<label class="field"><span>${esc(label)}</span><input name="${key}" type="${type}" value="${esc(value)}" placeholder="${esc(placeholder)}" maxlength="${limit}" ${optional ? '' : 'required'}></label>`;
const option = (value,label,prev) => `<option value="${esc(value)}"${selected(value,prev)}>${esc(label)}</option>`;
function showCreate(game = launchChoice) {
  launchChoice = game;
  modal('create','Crear sala',`<form data-form="create" class="play-form">
    ${line('Tu nombre','name',profile.name,'¿Cómo te llamas?','text',false,22)}
    ${line('Nombre de la sala','roomName','','Sala de ' + (profile.name || 'amigos'),'text',true,38)}
    <fieldset><legend>Primer minijuego</legend>${gameCards('first',game)}</fieldset>
    <label class="check-line"><input type="checkbox" name="public"> Mostrar en salas públicas</label>
    ${line('Contraseña opcional','password','','Sin contraseña','password',true)}
    <button class="primary" type="submit">Crear y entrar</button>
    </form>`);
}
function showJoin(code = '', protectedRoom = false) {
  modal('join','Unirme a una sala',`<form data-form="join" class="play-form">
    ${line('Tu nombre','name',profile.name,'¿Cómo te llamas?','text',false,22)}
    ${line('Código de sala','code',code,'ABC234','text',false,6)}
    ${line(protectedRoom ? 'Contraseña de la sala' : 'Contraseña, si la sala tiene una','password','','','password',!protectedRoom)}
    <button class="primary" type="submit">Entrar en la sala</button></form>`);
}
async function showPublic() {
  modal('public','Salas públicas','<p class="muted">Buscando salas disponibles…</p>');
  const list = await safe(() => request('rooms'));
  if (!dialog.open || modalKind !== 'public') return;
  recentPublic = list ?? [];
  const entries = recentPublic.map(item => `<div class="listed-room"><div><strong>${esc(item.name)}</strong><small>${item.count}/16 · ${item.selected.map(id => games[id].name).join(', ')}${item.protected ? ' · Con contraseña' : ''}</small></div>
    <button class="primary" data-do="join-public" data-id="${item.code}">Unirme</button></div>`).join('');
  modal('public','Salas públicas',(entries || '<div class="waiting"><strong>No hay salas públicas disponibles</strong><p>Puedes crear una e invitar a tu grupo.</p></div>')
    + '<div class="actions"><button class="secondary" data-do="public">Actualizar</button><button class="primary" data-do="create">Crear sala</button></div>');
}
function showRules(id) {
  const item = games[id];
  modal('rules',item.name,`<div class="rule-card" style="--accent:${item.color}"><span>${cover(id)}</span><div><small>${item.tag} · ${item.min}–${maximumPlayers(id)} jugadores</small><p>${item.rules}</p></div></div>
  ${!state ? `<button class="primary" data-do="create" data-id="${id}">Crear una sala para jugar</button>` : ''}`);
}
function showProfile(p = profile) {
  photoEdit = null;
  modal('profile','Tu perfil',`<form data-form="avatar" class="play-form">
    <div class="profile-preview" id="profile-preview">${avatar(p,'avatar-big')}</div>
    <label class="field"><span>Foto desde tu dispositivo</span><input type="file" id="photo-source" accept="image/*"></label>
    <div id="photo-controls" hidden><label class="field"><span>Zoom</span><input id="photo-zoom" type="range" min="1" max="3" step=".05" value="1"></label>
    <label class="field"><span>Horizontal</span><input id="photo-x" type="range" min="-1" max="1" step=".05" value="0"></label>
    <label class="field"><span>Vertical</span><input id="photo-y" type="range" min="-1" max="1" step=".05" value="0"></label></div>
    <button class="secondary" type="button" data-do="remove-photo">Volver a mi avatar</button>
    ${line('Nombre de jugador','name',p.name,'¿Cómo te llamas?','text',false,22)}
    <fieldset><legend>Cara</legend><div class="avatar-choices">${faces.map(face => `<label><input type="radio" name="avatar" value="${face}"${checked(face === p.avatar)}><span>${face}</span></label>`).join('')}</div></fieldset>
    <fieldset><legend>Color</legend><div class="avatar-choices">${colors.map(color => `<label><input type="radio" name="color" value="${color}"${checked(color === p.color)}><span class="color-choice" style="--color:${color}"></span></label>`).join('')}</div></fieldset>
    <label class="field"><span>Accesorio</span><select name="accessory">${option('','Sin accesorio',p.accessory)}${accessories.map((ac,i) =>
      `<option value="${ac}"${selected(p.accessory,ac)} ${(p.played ?? 0) <= i ? 'disabled' : ''}>${ac} · ${i+1} ${i === 0 ? 'partida' : 'partidas'}</option>`).join('')}</select></label>
    <div class="form-grid">
    <label class="field"><span>Forma</span><select name="shape">${shapes.map(shape => option(shape,shape,p.shape)).join('')}</select></label>
    <label class="field"><span>Marco</span><select name="frame">${frames.map((frame,i) => `<option value="${frame}"${selected(p.frame,frame)} ${(p.played ?? 0) < i*2 ? 'disabled' : ''}>${frame}${i ? ' · ' + i*2 + ' partidas' : ''}</option>`).join('')}</select></label>
    <label class="field"><span>Celebración</span><select name="celebration">${celebrations.map((motion,i) => `<option value="${motion}"${selected(p.celebration,motion)} ${(p.wins ?? 0) < i ? 'disabled' : ''}>${motion}${i ? ' · ' + i + (i === 1 ? ' victoria' : ' victorias') : ''}</option>`).join('')}</select></label>
    </div>
    <div class="actions"><button class="primary" type="submit">Guardar perfil</button><button class="secondary" type="button" data-do="stats">Estadísticas</button>${token ? '<button class="secondary" type="button" data-do="copy-profile">Copiar clave de mi perfil</button>' : ''}</div></form>
    <details class="history"><summary>Recuperar perfil en otro dispositivo</summary><p>Pega tu clave personal para retomar la sala y recuperar tus estadísticas.</p><form class="play-form" data-form="restore">${line('Clave del perfil','key','','Pega tu clave','password',false,43)}<button class="secondary">Recuperar perfil</button></form></details>`);
}
async function showStats() {
  const p = token ? await safe(() => request('profile')) : profile;
  const stats = Object.entries(p?.byGame ?? {});
  modal('stats','Tus estadísticas',`<div class="stats-bar"><div><strong>${p?.played ?? 0}</strong><span>Partidas jugadas</span></div><div><strong>${p?.wins ?? 0}</strong><span>Victorias</span></div></div>
    ${stats.map(([id,n]) => `<div class="listed-room"><div><strong>${games[id].icon} ${games[id].name}</strong><small>${n.played} jugadas · ${n.wins} ganadas</small></div><span class="points">Récord: ${nf(n.best)} pts</span></div>`).join('')}
    ${p?.recent?.length ? '<details class="history"><summary>Últimas partidas</summary>' + p.recent.map(item => `<p>${games[item.game].name} · ${nf(item.score)} pts${item.win ? ' · Victoria' : ''}</p>`).join('') + '</details>' : ''}`);
}
function showPreferences() {
  modal('preferences','Ajustes',`<form data-form="preferences" class="play-form">
    ${Object.entries({sound:'Efectos de sonido',music:'Música de fondo',reduce:'Reducir movimiento',detail:'Efectos visuales de fondo'}).map(([key,title]) =>
      `<label class="check-line"><input type="checkbox" name="${key}"${checked(preferences[key])}> ${title}</label>`).join('')}
    <div class="actions"><button class="primary" type="submit">Guardar ajustes</button>${document.fullscreenEnabled ? '<button class="secondary" type="button" data-do="fullscreen">Pantalla completa</button>' : ''}</div></form>`);
}
function rulesForm() {
  const draft = editSettings;
  if (!isHost() || !draft) return;
  const tab=draft.tab??'sala';
  const fields = gameSettings[draft.edit].map(key => {
    const [baseLabel,base,min,max] = settings[key];
    const label = key !== 'rounds' ? baseLabel : ({ infiltrado:'Partidas completas',impostor:'Partidas completas',dibujo:'Turnos por dibujante',verdades:'Turnos por persona',juicio:'Número de juicios' })[draft.edit] ?? 'Número de rondas';
    const value = draft.rules[draft.edit][key];
    if (typeof base === 'boolean') return `<label class="check-line"><input type="checkbox" data-setting="${key}"${checked(value)}> ${label}</label>`;
    if (Array.isArray(min)) {
      let options = min;
      if (key === 'scoring' && draft.edit === 'probable') options = min.filter(value => value !== 'minoría');
      return `<label class="field"><span>${label}</span><select data-setting="${key}">${options.map(x => option(x,x === 'mayoría' && draft.edit === 'probable' ? 'consenso' : x,value)).join('')}</select></label>`;
    }
    const type = typeof base === 'number' ? 'number' : 'text';
    return `<label class="field"><span>${label}</span><input type="${type}" data-setting="${key}" value="${esc(value)}" ${type === 'number' ? `min="${min}" max="${max}" step="1" required` : 'maxlength="1600"'}></label>`;
  });
  const sequence = draft.selected.map((id,i) => `<div class="playlist-row"><span>${games[id].icon} ${games[id].name}</span>
    ${draft.mode === 'personalizado' ? `<button class="chip" type="button" data-do="up" data-id="${i}" aria-label="Subir ${games[id].name}">↑</button><button class="chip" type="button" data-do="down" data-id="${i}" aria-label="Bajar ${games[id].name}">↓</button>` : ''}
    <button class="chip" type="button" data-do="remove-game" data-id="${i}" aria-label="Quitar ${games[id].name}">×</button></div>`).join('');
  modal('configure','Configurar partida',`<form class="play-form" data-form="configure">
    <nav class="config-tabs" aria-label="Secciones de configuración">${[['sala','1 · Sala'],['juegos','2 · Juegos'],['reglas','3 · Reglas']].map(([key,label])=>`<button type="button" class="${tab===key?'primary':'secondary'}" data-do="config-tab" data-id="${key}" aria-pressed="${tab===key}">${label}</button>`).join('')}</nav>
    <section class="config-section" ${tab==='sala'?'':'hidden'}><div class="form-grid">${line('Nombre de la sala','roomName',draft.name,'','text',false,38)}
    <label class="field"><span>Modo</span><select name="mode">${['individual','torneo','aleatorio','personalizado'].map(mode => option(mode,mode,draft.mode)).join('')}</select></label></div>
    <label class="check-line"><input type="checkbox" name="public"${checked(draft.public)}> Sala pública</label>
    <div class="form-grid">${line('Cambiar contraseña','password',draft.password ?? '',state.protected ? 'Contraseña activa' : 'Sin contraseña','password',true)}
    <label class="field"><span>Plazo de reconexión (s)</span><input type="number" min="15" max="360" name="grace" value="${draft.grace}" required></label></div>
    ${state.protected ? '<label class="check-line"><input type="checkbox" name="removePassword"' + checked(draft.removePassword) + '> Quitar contraseña</label>' : ''}
    </section><section class="config-section" ${tab==='juegos'?'':'hidden'}><fieldset><legend>Minijuegos elegidos</legend>
      <div class="playlist">${sequence}</div>
      <div class="actions">${gameCards('newGame',draft.newGame,draft.rules)}<button class="secondary" type="button" data-do="add-game">Añadir</button></div>
    </fieldset>
    </section><section class="config-section" ${tab==='reglas'?'':'hidden'}><fieldset><legend>Reglas del minijuego</legend><label class="field"><span>Editar reglas de</span><select name="editGame">${Object.entries(games).map(([id,item]) => option(id,item.name,draft.edit)).join('')}</select></label>
    <div class="form-grid">${fields.join('')||'<p class="muted">Reglas clásicas, sin variantes.</p>'}</div></fieldset></section>
    <button class="primary" type="submit">Guardar configuración</button>
    </form>`);
}
async function copy(text,note) {
  try {
    await navigator.clipboard.writeText(text);
    toast(note);
  } catch {
    modal('copy',note,`<label class="field"><span>Selecciona y copia</span><input value="${esc(text)}" readonly></label>`);
    $('input',dialog)?.select();
  }
}
function setDraftInput(element) {
  if (modalKind === 'configure' && editSettings && dialog.contains(element)) {
    const key = element.dataset.setting;
    if (key) {
      const current = editSettings.rules[editSettings.edit][key];
      const raw = element.type === 'checkbox' ? element.checked : typeof current === 'number' ? Number(element.value) : element.value;
      editSettings.rules[editSettings.edit][key] = raw;
      const min = dialog.querySelector('[data-game-min="' + editSettings.edit + '"]');
      if (min) min.textContent = minimumPlayers(editSettings.edit,editSettings.rules[editSettings.edit]) + '–' + maximumPlayers(editSettings.edit) + ' jugadores';
    } else {
      const attrs = { roomName:'name', mode:'mode', public:'public', grace:'grace', password:'password', newGame:'newGame', removePassword:'removePassword' };
      if (attrs[element.name]) editSettings[attrs[element.name]] = element.type === 'checkbox' ? element.checked : element.type === 'number' ? Number(element.value) : element.value;
    }
  } else if (app.contains(element) && element.name) {
    drafts.set(element.name,element.type === 'checkbox' ? element.checked : element.value);
    if (element.id === 'percent') {
      $('#percent-value').innerHTML = esc(element.value) + '<span>%</span>';
      element.style.setProperty('--value',element.value + '%');
    }
    if (element.name === 'chat' && element.value && Date.now() - lastTyping > 2600) {
      lastTyping = Date.now();
      action('typing');
    }
  }
}
function refreshPhoto() {
  const target = $('#profile-preview');
  if (!target) return;
  const fields = Object.fromEntries(new FormData(target.closest('form')));
  if (photoEdit?.image) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 112;
    const source = photoEdit.image;
    const ratio = 112 / Math.min(source.width,source.height) * Number($('#photo-zoom').value);
    const w = source.width * ratio, h = source.height * ratio;
    canvas.getContext('2d').drawImage(source,(112-w)*(1+Number($('#photo-x').value))/2,(112-h)*(1+Number($('#photo-y').value))/2,w,h);
    photoEdit.photo = canvas.toDataURL('image/jpeg',.65);
    if (photoEdit.photo.length >= 12500) photoEdit.photo = canvas.toDataURL('image/jpeg',.35);
  }
  target.innerHTML = avatar({ ...fields,photo:photoEdit?.photo ?? profile.photo },'avatar-big');
}
async function loadPhoto(file) {
  if (!file) return;
  if (file.size > 20000000) return toast('Elige una imagen de menos de 20 MB.',true);
  const object = URL.createObjectURL(file);
  const image = new Image();
  image.src = object;
  try {
    await image.decode();
    if (modalKind !== 'profile') return;
    photoEdit = { image };
    $('#photo-controls').hidden = false;
    refreshPhoto();
  } catch { toast('Esta imagen no se puede abrir. Prueba con JPEG o PNG.',true); }
  finally { URL.revokeObjectURL(object); }
}
document.addEventListener('input',event => {
  if (event.target.name === 'frontierCard') drafts.set('frontierCard-'+event.target.value,event.target.checked);
  setDraftInput(event.target);
  if (['photo-zoom','photo-x','photo-y'].includes(event.target.id)) refreshPhoto();
});
document.addEventListener('change',event => {
  const element = event.target;
  setDraftInput(element);
  if (!dialog.contains(element)) return;
  if (element.id === 'photo-source') return void loadPhoto(element.files[0]);
  if (modalKind === 'profile' && ['avatar','color','accessory','shape','frame'].includes(element.name)) {
    refreshPhoto();
  }
  if (modalKind !== 'configure' || !editSettings) return;
  if (element.name === 'editGame') {
    editSettings.edit = element.value;
    rulesForm();
  }
  if (element.name === 'mode') {
    if (element.value === 'individual') editSettings.selected = editSettings.selected.slice(0,1);
    rulesForm();
  }
});

document.addEventListener('click',async event => {
  const button = event.target.closest('[data-do]');
  if (!button) return;
  const id = button.dataset.id;
  const cmd = button.dataset.do;
  switch (cmd) {
    case 'play-sidebar': {const opened=document.body.classList.toggle('play-sidebar-open');$('.mobile-sidebar-toggle')?.setAttribute('aria-expanded',String(opened));return;}
    case 'catalog-page': drafts.set('catalogPage',Math.max(0,Number(drafts.get('catalogPage')??0)+Number(id)));draw();return;
    case 'home':
      if (state) return window.scrollTo({ top:0,behavior:'smooth' });
      if (connection) return resetRoom();
      return window.scrollTo({ top:0,behavior:'smooth' });
    case 'games':
      if (!state) return $('#games')?.scrollIntoView({ behavior:'smooth' });
      return modal('games','Minijuegos',`<div class="tile-grid modal-games">${Object.keys(games).map(tile).join('')}</div>`);
    case 'create': return showCreate(id);
    case 'join': return showJoin();
    case 'public': return showPublic();
    case 'join-public': return showJoin(id,recentPublic.find(item => item.code === id)?.protected);
    case 'rules': return showRules(id);
    case 'profile': return showProfile();
    case 'remove-photo':
      photoEdit = { photo:'' };
      $('#photo-controls').hidden = true;
      $('#photo-source').value = '';
      return refreshPhoto();
    case 'stats': return showStats();
    case 'preferences': return showPreferences();
    case 'fullscreen':
      return safe(async () => { if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen(); });
    case 'close': return dialog.close();
    case 'copy-code': return copy(state.code,'Código copiado');
    case 'copy-profile': return copy(token,'Clave de perfil copiada. Compártela solo con tus dispositivos.');
    case 'invite': return copy(location.origin + '/?sala=' + state.code,'Enlace de invitación copiado');
    case 'ready': case 'skip': return action(cmd);
    case 'start': return action('start');
    case 'reaction': return action('chat',{text:id});
    case 'leave':
      return modal('leave','Salir de la sala',`<p>${state?.game && state.game.phase !== 'summary' ? 'Tu salida puede terminar el minijuego si tienes un papel necesario.' : 'Puedes volver a entrar con el código mientras la sala siga abierta.'}</p><div class="actions"><button class="secondary" data-do="close">Seguir aquí</button><button class="primary" data-do="confirm-leave">Salir de la sala</button></div>`);
    case 'confirm-leave': {
      const result = await action('leave');
      if (result && room) resetRoom();
      return;
    }
    case 'lobby': return action('lobby');
    case 'next-game': return action('next');
    case 'replay':
      if (await action('lobby')) return action('start');
      return;
    case 'mute': return action('mute',{ target:id });
    case 'trial-ruling': return action('trial',{move:'ruling',status:id});
    case 'trial-object': return action('trial',{move:'object',card:Number(id),reason:button.dataset.reason});
    case 'world-fullscreen': { const pane=$('.frontier-map-scroll');if(document.fullscreenElement){await document.exitFullscreen?.();return;}if(pane?.requestFullscreen){try{await pane.requestFullscreen();return;}catch{}}toast('Tu navegador no admite el mapa a pantalla completa. Usa los botones de zoom.');return;}
    case 'world-zoom': {
      const pane = $('.frontier-map-scroll');
      const map = $('.frontier-map');
      const x = (pane.scrollLeft+pane.clientWidth/2)/map.clientWidth;
      const y = (pane.scrollTop+pane.clientHeight/2)/map.clientHeight;
      const zoom = Number(id) ? Math.min(350,Math.max(100,(drafts.get('worldZoom') ?? 100)+Number(id)*40)) : 100;
      drafts.set('worldZoom',zoom);
      map.style.setProperty('--world-scale',zoom/100);
      pane.scrollTo(zoom===100?0:x*map.clientWidth-pane.clientWidth/2,zoom===100?0:y*map.clientHeight-pane.clientHeight/2);
      return;
    }
    case 'frontier-tile': return selectFrontierTile(Number(id));
    case 'uno-move': return action('uno',{move:id,color:button.dataset.color});
    case 'uno-card': {const card=state.game.uno.hand.find(c=>c.id===Number(id));if(!card)return;if(card.color==='comodín')return modal('uno-color','Elige un color',`<div class="uno-colors">${unoPalette.map(c=>`<button class="uno-color ${c}" data-do="uno-color" data-id="${id}" data-color="${c}">${c}</button>`).join('')}</div>`);return action('uno',{move:'play',card:Number(id)});}
    case 'uno-color': if(await action('uno',{move:'play',card:Number(id),color:button.dataset.color}))dialog.close();return;
    case 'drawing-choice': {const el=$('input[name=customDrawing]',app);if(el){el.value=id;drafts.set('customDrawing',id);el.focus();}return;}
    case 'frontier-advance': return action('frontier',{move:'advance'});
    case 'bingo-mark': return action('bingo',{ move:'mark',index:Number(id) });
    case 'bingo-vote': return action('bingo',{ move:'vote',check:Number(id),vote:button.dataset.vote });
    case 'bingo-line': return action('bingo',{ move:'line' });
    case 'bingo-win': return action('bingo',{ move:'bingo' });
    case 'dismiss': return modal('dismiss','Retirar de la partida',`<p>${esc(name(id))} podrá volver con el código de la sala.</p><div class="actions"><button class="secondary" data-do="close">Cancelar</button><button class="primary" data-do="confirm-dismiss" data-id="${esc(id)}">Retirar</button></div>`);
    case 'confirm-dismiss':
      if (await action('dismiss',{target:id})) dialog.close();
      return;
    case 'kick': return modal('kick','Expulsar jugador',`<p>${esc(name(id))} saldrá de esta sala.</p><div class="actions"><button class="secondary" data-do="close">Cancelar</button><button class="primary" data-do="confirm-kick" data-id="${id}">Expulsar</button></div>`);
    case 'confirm-kick':
      if (await action('kick',{target:id})) dialog.close();
      return;
    case 'configure':
      editSettings = {
        name:state.name, mode:state.mode,public:state.public,grace:state.grace,selected:[...state.selected],
        tab:'juegos',edit:state.selected[0],newGame:state.selected[0],rules:structuredClone(state.settings),
      };
      return rulesForm();
    case 'config-tab': if(editSettings){editSettings.tab=id;return rulesForm();}return;
    case 'add-game': {
      const draft = editSettings;
      if (draft.mode === 'individual') {draft.selected = [draft.newGame];draft.edit=draft.newGame;}
      else if ((draft.mode === 'personalizado' || !draft.selected.includes(draft.newGame)) && draft.selected.length < 18) draft.selected.push(draft.newGame);
      return rulesForm();
    }
    case 'remove-game':
      editSettings.selected.splice(Number(id),1);
      return rulesForm();
    case 'up':
    case 'down': {
      const queue = editSettings.selected;
      const from = Number(id);
      const to = from + (cmd === 'up' ? -1 : 1);
      if (to >= 0 && to < queue.length) [queue[from],queue[to]] = [queue[to],queue[from]];
      return rulesForm();
    }
    default: return;
  }
});
document.addEventListener('keydown',event=>{
  if (!['Enter',' '].includes(event.key)) return;
  const tile=event.target.closest?.('[data-do="frontier-tile"]');
  if (tile) { event.preventDefault(); selectFrontierTile(Number(tile.dataset.id)); }
});
function parseAnswer(data,g) {
  const text = key => data.get(key);
  const values = (n,callback) => Array.from({ length:n },(_,i) => callback(i));
  const truth = i => [text('t' + i + 'a'),text('t' + i + 'b'),text('t' + i + 'c')];
  switch (g.phase) {
    case 'prepare':
      if (['media','infiltrado','conexion'].includes(g.game)) return text('question');
      if (g.game === 'verdades') return values(g.questionCount,truth);
      if (g.game === 'bingo') return values(15,i=>text('w' + i));
      if (g.game === 'dibujo') return values(g.questionCount,i=>text('w' + i));
      return values(g.questionCount,i => g.game === 'prefieres' ? [text('a' + i),text('b' + i)] : ({text:text('q' + i),category:text('category' + i)}));
    case 'question': return text('question');
    case 'answer':
      if (['infiltrado','media'].includes(g.game)) return Number(text('percent'));
      if (g.game === 'conexion') return text('answer');
      return { choice:text('choice'),predict:text('predict') };
    case 'clue': return text('clue');
    case 'lastGuess': return text('lastGuess');
    case 'word': return g.customDrawing ? text('customDrawing') : text('choice');
    case 'judgeTie': return text('choice');
    case 'vote': return g.game === 'verdades' ? Number(text('choice')) : text('choice');
    case 'merge': return values(g.mergeOptions.length,i => data.has('merge' + i));
    case 'statements': return truth(0);
    case 'case': return text('case');
    case 'verdict': return {choice:text('choice'),predict:text('predict')};
    case 'awards': return values(g.awards.length,i => text('award' + i));
    default: return null;
  }
}
document.addEventListener('submit',async event => {
  const form = event.target;
  const kind = form.dataset.form;
  if (!kind) return;
  event.preventDefault();
  const status = $('#dialog-status',dialog);
  if (status) { status.hidden = true; status.textContent = ''; }
  const data = new FormData(form);
  if (kind === 'trial-speak') {
    if (await action('trial',{move:'speak',text:data.get('trialSpeech'),target:data.get('trialTarget')})) {
      drafts.delete('trialSpeech');
      form.reset();
    }
    return;
  }
  if (kind === 'trial-evidence') {
    if (await action('trial',{move:'exhibit',card:Number(data.get('evidence')),note:data.get('trialNote')})) {
      drafts.delete('trialNote'); form.reset();
    }
    return;
  }
  if (kind === 'frontier' || kind === 'frontier-cards') {
    const board = state.game.frontier;
    const {from,to} = frontierSelection(board);
    const move = kind === 'frontier-cards' ? 'exchange' : event.submitter?.value;
    if (kind === 'frontier-cards') {
      const cards = data.getAll('frontierCard').map(Number);
      if (await action('frontier',{move,cards})) for (const card of cards) drafts.delete('frontierCard-'+card);
    } else await action('frontier',{move,from,to:move==='deploy'?from:to,amount:Number(data.get('frontierAmount'))});
    return;
  }
  const values = Object.fromEntries(data);
  const submitter = event.submitter;
  if (submitter) submitter.disabled = true;
  try {
    switch (kind) {
      case 'create':
      case 'join': {
        const result = await safe(async () => {
          await updateProfile({ name:values.name,avatar:profile.avatar,color:profile.color });
          return kind === 'create'
            ? request('create',{ name:values.roomName, password:values.password,public:data.has('public'),selected:[values.first] })
            : request('join',{ code:values.code, password:values.password });
        });
        if (result) {
          dialog.close();
          connect(result.code);
          window.scrollTo(0,0);
        }
        break;
      }
      case 'avatar':
        if (await safe(() => updateProfile({ ...values,...(photoEdit ? {photo:photoEdit.photo} : {}) }))) { dialog.close(); draw(); }
        break;
      case 'restore': {
        const key = values.key.trim();
        if (!profileToken.test(key)) { toast('La clave no tiene el formato esperado.',true); break; }
        const item = await safe(() => request('profile',undefined,undefined,key));
        if (!item) break;
        token = key;
        profile = item;
        remember('token',key);
        for (const [field,value] of Object.entries(item)) if (['name','avatar','color','accessory','shape','frame','celebration'].includes(field)) remember(field,value);
        dialog.close();
        draw();
        if (invite || room) {
          const code = invite || room;
          const joined = await safe(() => request('join',{code}));
          if (joined) connect(joined.code);
        } else toast('Perfil recuperado. Abre tu invitación para retomar la sala.');
        break;
      }
      case 'preferences':
        for (const key of Object.keys(preferences)) {
          preferences[key] = data.has(key);
          remember(key,preferences[key] ? '1' : '0');
        }
        applyPreferences();
        dialog.close();
        break;
      case 'configure': {
        const draft = editSettings;
        const { name,mode,public:listed,grace,selected,rules } = draft;
        const password = draft.removePassword ? '' : draft.password || undefined;
        if (await action('settings',{ name,mode,public:listed,grace,selected,rules,password })) {
          editSettings = null;
          dialog.close();
        }
        break;
      }
      case 'chat': {
        const text = values.chat;
        if (!text?.trim()) break;
        drafts.delete('chat');
        form.reset();
        if (!await action('chat',{text})) {
          drafts.set('chat',text);
          const input = $('input[name="chat"]',app);
          if (input) input.value = text;
        }
        break;
      }
      case 'submit': {
        const g = state?.game;
        if (!g?.canAct) break;
        await action('submit',{ value:parseAnswer(data,g) });
        break;
      }
    }
  } finally { if (submitter) submitter.disabled = false; }
});
dialog.addEventListener('close',() => { modalKind = ''; });
let beganOutside = false;
function outsideDialog(event) {
  const box = dialog.getBoundingClientRect();
  return event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
}
dialog.addEventListener('pointerdown',event => { beganOutside = event.target === dialog && outsideDialog(event); });
dialog.addEventListener('click',event => {
  if (beganOutside && event.target === dialog && outsideDialog(event)) dialog.close();
  beganOutside = false;
});

applyPreferences();
draw();
if (token) request('profile').then(item => { profile = { ...profile,...item }; drawHeader(); }).catch(()=>{});
if (token && room && (!invite || invite === room)) connect(room);
else if (invite) showJoin(invite);
