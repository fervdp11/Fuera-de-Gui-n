import { startUno, moveUno, unoView, quitUno } from './uno.js';
import { startFrontier, moveFrontier, quitFrontier, frontierView, frontierMissionWon } from './frontier.js';
import { maximumPlayers } from './public/catalog.js';
import { randomInt } from './random.js';
import { games, defaults, categories, minimumPlayers } from './public/catalog.js';
import { words, cases, sentences, trialExhibits } from './content.js';

export function rule(condition, message = 'Esta acción no está disponible.') {
  if (!condition) throw new Error(message);
}
export function clean(value, max = 180, min = 1) {
  rule(typeof value === 'string', 'Escribe un texto válido.');
  const result = value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').trim().slice(0, max);
  rule(result.length >= min, 'Completa el texto antes de continuar.');
  return result;
}
export const norm = value => value.toLocaleLowerCase('es').replaceAll('ñ', '¤').normalize('NFD')
  .replace(/\p{M}/gu, '').replaceAll('¤','ñ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const tokens = value => norm(value).split(' ').filter(Boolean);
const pick = arr => arr.length ? arr[randomInt(arr.length)] : undefined;
export function shuffle(input) {
  const values = [...input];
  for (let position = values.length - 1; position > 0; position--) {
    const other = randomInt(position + 1);
    [values[position], values[other]] = [values[other], values[position]];
  }
  return values;
}
const from = (ids, value) => Object.fromEntries(ids.map(id => [id, value]));
const entries = obj => Object.entries(obj);
const sum = arr => arr.reduce((total, x) => total + x, 0);
const majority = counts => Object.keys(counts).filter(key => counts[key] === Math.max(...Object.values(counts)));
const tally = arr => {
  const counts = Object.create(null);
  for (const value of arr) counts[value] = (counts[value] ?? 0) + 1;
  return counts;
};
const STOP_WORDS = new Set('que de el la las los un una para por sin con del hay es son se lo te tu y o en al no qué cuál como cómo si sí'.split(' '));
export function maskQuestion(question, percent) {
  const chunks = question.match(/\p{L}+|[^\p{L}]+/gu) ?? [];
  const significant = chunks.map((word, i) => ({ word, i })).filter(({ word }) => /^\p{L}{4,}$/u.test(word) && !STOP_WORDS.has(word.toLowerCase()));
  const main = pick(significant)?.i;
  const remaining = chunks.flatMap((word, index) => /^\p{L}+$/u.test(word) && index !== main ? [...word].map((_, letter) => index + ':' + letter) : []);
  const visible = new Set(shuffle(remaining).slice(0, Math.round(remaining.length * percent / 100)));
  return chunks.map((word, index) => {
    if (!/^\p{L}+$/u.test(word)) return word.replace(/\p{N}/gu, '_');
    const letters = [...word];
    const missing = index === main ? Math.max(1, Math.floor(letters.length / 5)) : 1;
    const visibility = index === main
      ? shuffle(letters.map((_, letter) => letter)).slice(missing)
      : letters.map((_, letter) => letter).filter(letter => visible.has(index + ':' + letter)).slice(0, letters.length - 1);
    return letters.map((letter, position) => visibility.includes(position) ? letter : '_').join('');
  }).join('');
}
export const mediaPoints = distance => Math.round(1000 * (1 - distance / 100) ** 3);
export function distance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1] + 1, prev[j] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}
export function revealsQuestion(message, question) {
  const whole = norm(question);
  const text = norm(message);
  if (!text || !whole) return false;
  if (text.includes(whole) || whole.length >= 14 && text.replaceAll(' ','').includes(whole.replaceAll(' ',''))) return true;
  const keyWords = [...new Set(tokens(whole).filter(word => word.length > 3 && !STOP_WORDS.has(word)))];
  const chatWords = new Set(tokens(text));
  return keyWords.length >= 3 && keyWords.filter(word => chatWords.has(word)).length >= Math.max(3, Math.ceil(keyWords.length * .8));
}
const ANSWER_GAMES = new Set(['media', 'infiltrado', 'conexion']);
const SECRET_GAMES = new Set(['infiltrado', 'impostor', 'dibujo', 'verdades']);
const MAX_CHAT = 100;
const roleLabels = { acusado: 'Acusado', defensa: 'Defensa', fiscal: 'Fiscalía', juez: 'Juez', jurado: 'Jurado', testigoDef: 'Testigo de la defensa', testigoFiscal: 'Testigo de la fiscalía' };
const trialProcedure = {
  fiscal:['Alegato de la fiscalía','fiscal'],
  defensa:['Alegato de la defensa','defensa'], pruebaFiscal:['Pruebas de la acusación','fiscal'],
  pruebaDefensa:['Pruebas de la defensa','defensa'], acusado:['Declaración del acusado','acusado'],
  testigoDef:['Testimonio de la defensa','testigoDef'], testigoFiscal:['Testimonio de la fiscalía','testigoFiscal'],
  preguntaFiscal:['Interrogatorio de la fiscalía','fiscal'], preguntaDefensa:['Interrogatorio de la defensa','defensa'],
  cierreFiscal:['Conclusiones de la fiscalía','fiscal'], cierreDefensa:['Conclusiones de la defensa','defensa'],
};
const trialEvidenceSections = new Set(['pruebaFiscal','pruebaDefensa']);
const trialObjectionReasons = ['Irrelevante','Contradictoria','Sin autenticar'];
const trialModerator = (room,g) => g.roles?.juez ?? g.roles?.jurado?.[0] ?? room.host;
const customCase = 'Encontraron al acusado intentando venderle entradas al espejo.';
const active = g => g.ids.filter(id => !g.eliminated.includes(id));
const others = (g, id) => active(g).filter(member => member !== id);
const setting = (g, key) => g.cfg[key] ?? defaults(g.id)[key] ?? ({ prepare: 45, reveal: 9, write: 35, debate: 25, vote: 20, multiplier: 1 })[key];
const stageChat = (g, id) => {
  if (!g.ids.includes(id) || g.eliminated.includes(id) || g.roundSpectators?.includes(id)) return 'spectator';
  if (g.phase === 'drawing') return 'guess';
  if (['frontier','uno'].includes(g.phase)) return 'general';
  if (['debate','result'].includes(g.phase)) return 'debate';
  if (g.phase === 'summary') return 'general';
  return null;
};

function advanceWhenReady(room) {
  const g = room.game;
  if (g.expected.length && g.expected.every(id => Object.hasOwn(g.inputs,id))) advance(room);
}

const GROUP_QUESTIONS = new Set(['media','infiltrado','conexion']);
export const gameDeadline = g => g?.id === 'dibujo' && g.phase === 'drawing' || g?.id === 'juicio' && g.phase === 'testimony' ? g.deadline : null;
export const canDismiss = (g,id) => g && (g.phase === 'bingo' || g.phase === 'uno' && g.uno?.turn === id || g.phase === 'frontier' && g.frontier?.turn === id || (g.expected.includes(id) && !Object.hasOwn(g.inputs,id) && !gameDeadline(g)));
function drawTurn(g,eligible) {
  g.turnCounts ??= {};
  const fewest = Math.min(...eligible.map(id=>g.turnCounts[id] ?? 0));
  const options = eligible.filter(id=>(g.turnCounts[id] ?? 0) === fewest);
  const id = pick(options.filter(id=>id!==g.lastTurn)) ?? pick(options);
  if (id) {
    g.turnCounts[id] = (g.turnCounts[id] ?? 0) + 1;
    g.lastTurn = id;
  }
  return id;
}
export function shuffledCycle(ids,previous) {
  const order = shuffle(ids);
  if (order.length > 1 && order[0] === previous) {
    const swap = 1 + randomInt(order.length - 1);
    [order[0],order[swap]] = [order[swap],order[0]];
  }
  return order;
}

function phase(room, name, seconds, expected = []) {
  const g = room.game;
  g.phase = name;
  g.phaseAt = Date.now();
  g.serial = ++room.sequence;
  g.expected = expected;
  g.inputs = Object.create(null);
  g.deadline = (g.id === 'dibujo' && name === 'drawing' || g.id === 'juicio' && name === 'testimony') && seconds ? g.phaseAt + seconds * 1000 : null;
}

export function startGame(room, plan) {
  rule(!room.game, 'La partida ya ha empezado.');
  rule(plan.length && plan.every(id => minimumPlayers(id,room.rules[id]) <= room.players.size && room.players.size <= maximumPlayers(id)), 'Faltan jugadores para la selección.');
  room.roomScores ??= { ...room.tournament };
  room.plan = [...plan];
  room.position = 0;
  room.tournament = from([...room.players.keys()], 0);
  room.tournamentRounds = [];
  beginGame(room);
}

function beginGame(room) {
  const id = room.plan[room.position];
  const ids = [...room.players.keys()];
  if (!id) return;
  if (ids.length < minimumPlayers(id,room.rules[id]) || ids.length > maximumPlayers(id)) {
    room.plan.splice(room.position, 1);
    return beginGame(room);
  }
  const cfg = { ...defaults(id), ...room.rules[id] };
  const g = room.game = {
    id, ids, cfg, round: 0, stage: 0, score: from(ids, 0), history: [], prepared: {},
    pool: [], used: new Set(), eliminated: [], stageEliminated: [], turns: shuffle(ids),
    wordsUsed: new Set(), votes: [], viewResult: null, chat: [],
    roleHistory: {}, strikes: {}, silenced: new Set(), emptyVotes: 0, 
  };
  phase(room,'intro',7);
}

function enterGame(room) {
  const { id,cfg,ids } = room.game;
  if (id === 'frontera') {
    room.game.frontier = startFrontier(ids,shuffledCycle,cfg.frontierGoal,cfg.frontierMapMode);
    return phase(room,'frontier',null);
  }
  if (id === 'uno') { room.game.uno = startUno(ids,shuffle); return phase(room,'uno',null); }
  if (id === 'bingo' || GROUP_QUESTIONS.has(id)) return phase(room,'prepare',null,ids);
  if (id === 'dibujo' && cfg.wordMode === 'jugadores') {
    room.game.wordCount = cfg.wordCount || (ids.length <= 4 ? 3 : ids.length <= 6 ? 2 : 1);
    return phase(room,'prepare',null,ids);
  }
  if (['prefieres','probable'].includes(id) || id === 'verdades') {
    phase(room, 'prepare', null, ids);
  } else {
    nextRound(room);
  }
}

function wordOptions(g, count) {
  const pack = g.cfg.category === 'todos' ? Object.values(words).join(',') : words[g.cfg.category];
  const wordBank = pack.split(',').map(word => word.trim());
  const byDifficulty = wordBank.filter(word => g.cfg.wordDifficulty === 'fácil' ? word.length <= 8 : g.cfg.wordDifficulty === 'difícil' ? word.length >= 9 : true);
  const custom = [...new Set(g.cfg.customWords.split(',').map(word => word.trim()).filter(word => norm(word)))];
  const base = [...new Set([...(custom.length >= count ? [] : (byDifficulty.length >= count ? byDifficulty : wordBank)), ...custom])];
  let unused = base.filter(word => !g.wordsUsed.has(norm(word)));
  if (unused.length < count) {
    g.wordsUsed.clear();
    unused = base;
  }
  const selection = shuffle(unused).slice(0, count);
  for (const word of selection) g.wordsUsed.add(norm(word));
  return selection;
}

function openQuestion(room,question) {
  const g = room.game;
  g.question = question;
  if (g.id === 'infiltrado') {
    g.mask = maskQuestion(question,g.cfg.masking);
    g.percentage = null;
    g.infiltratedHistory = null;
  }
  if (g.id === 'conexion' && g.cfg.pairing !== 'individual') {
    if (g.cfg.pairing === 'fijas') g.paired ??= shuffledCycle(g.ids);
    const pool = g.cfg.pairing === 'fijas' ? g.paired.filter(member => active(g).includes(member)) : shuffle(active(g));
    g.pairs = [];
    while (pool.length) g.pairs.push(pool.splice(0,pool.length === 3 ? 3 : 2));
  }
  phase(room,'answer',null,active(g));
}
function chooseCollectiveQuestion(room) {
  const g = room.game;
  const authors = Object.keys(g.prepared).filter(id=>active(g).includes(id));
  if (g.id === 'infiltrado') {
    if (!g.author) {
      if (++g.stage > g.cfg.rounds) return finishGame(room);
      g.round = 1;
      g.eliminated = [];
      g.author = drawTurn(g,authors);
      g.impostors = [pick(others(g,g.author))];
      g.survived = 0;
    }
  } else {
    g.author = drawTurn(g,authors);
  }
  const question = g.prepared[g.author];
  delete g.prepared[g.author];
  if (!question) return phase(room,'prepare',null,active(g));
  return openQuestion(room,question);
}

function nextRound(room) {
  const g = room.game;
  const { id, cfg } = g;
  g.round += 1;
  g.viewResult = null;
  g.chat = [];
  g.winners = [];
  g.silenced.clear();
  g.strikes = {};
  if (id === 'media' || id === 'conexion') {
    if (g.round > cfg.rounds) return finishGame(room);
    if (!Object.keys(g.prepared).length) return phase(room,'prepare',null,active(g));
    return chooseCollectiveQuestion(room);
  }
  if (id === 'infiltrado') {
    g.question = null;
    g.percentage = null;
    g.infiltratedHistory = null;
    if (!g.author && g.stage >= cfg.rounds) return finishGame(room);
    if (!g.author) { g.eliminated = []; g.impostors = null; }
    return phase(room,'prepare',null,active(g));
  }
  if (id === 'impostor') {
    if (!g.word) {
      if (++g.stage > cfg.rounds) return finishGame(room);
      g.round = 1;
      g.eliminated = [];
      g.word = wordOptions(g,1)[0];
      g.impostors = shuffle(g.ids).slice(0, Math.min(cfg.impostors, Math.floor((g.ids.length - 1) / 2)));
      g.clueLog = [];
    }
    g.clueQueue = [];
    for (let cycle=0;cycle<cfg.clueTurns;cycle++) g.clueQueue.push(...shuffledCycle(active(g),g.clueQueue.at(-1) ?? g.lastClue));
    phase(room, 'clue', cfg.write, [g.clueQueue.shift()]);
    return;
  }
  if (id === 'dibujo') {
    if (g.round > cfg.rounds * g.ids.length) return finishGame(room);
    g.roundSpectators = [];
    if (cfg.wordMode === 'jugadores') {
      g.drawTurns ??= {};
      const ordered = g.turns;
      const pool = g.playerWords.filter(entry => !g.wordsUsed.has(norm(entry.word)) && active(g).filter(id => !entry.authors.includes(id)).length >= 2);
      g.author = drawTurn(g,ordered.filter(id => pool.some(entry => !entry.authors.includes(id))));
      if (!g.author) return finishGame(room);
      g.choices = shuffle(pool.filter(entry => !entry.authors.includes(g.author))).slice(0,3).map(entry => entry.word);
      g.drawTurns[g.author] = (g.drawTurns[g.author] ?? 0) + 1;
    } else {
      g.author = drawTurn(g,active(g));
      g.choices = cfg.wordMode === 'personalizada' ? [] : wordOptions(g,3);
    }
    g.word = null;
    g.guessed = {};
    g.drawing = { commands: [], cursor: 0 };
    g.drawVersion = 0;
    phase(room, 'word', setting(g,'write'), [g.author]);
    return;
  }
  if (id === 'prefieres' || id === 'probable') {
    g.question = g.pool[g.round - 1];
    if (!g.question) return finishGame(room);
    phase(room, 'answer', id === 'prefieres' ? cfg.answer : cfg.vote, active(g));
    return;
  }
  if (id === 'verdades') {
    const pool = active(g).filter(id=>g.prepared[id]?.length);
    if (!pool.length) return finishGame(room);
    g.author = drawTurn(g,pool);
    return setStatements(room,g.prepared[g.author].shift());
  }
  if (id === 'juicio') {
    if (g.round > cfg.rounds) return finishGame(room);
    startTrial(room);
  }
}

function setStatements(room, statements) {
  const g = room.game;
  if (!g.lieSlots?.length) g.lieSlots = shuffledCycle([0,1,2],g.lastLieSlot);
  g.lastLieSlot = g.lieSlots.shift();
  g.statements = shuffle(statements.slice(0,2).map((label,index)=>({label,index})));
  g.statements.splice(g.lastLieSlot,0,{label:statements[2],index:2});
  const voters = others(g, g.author);
  if (g.cfg.debate) phase(room, 'debate', g.cfg.debate);
  else phase(room, 'vote', g.cfg.vote, voters);
}

function startTrial(room) {
  const g = room.game;
  g.case = null;
  const available = shuffle(g.ids);
  const assign = role => {
    available.sort((a,b) => (g.roleHistory[a]?.[role] ?? 0) - (g.roleHistory[b]?.[role] ?? 0));
    const id = available.shift();
    g.roleHistory[id] ??= {};
    g.roleHistory[id][role] = (g.roleHistory[id][role] ?? 0) + 1;
    return id;
  };
  g.roles = { acusado: assign('acusado'), fiscal: assign('fiscal'), defensa: assign('defensa') };
  if (g.cfg.humanJudge && available.length >= 2) g.roles.juez = assign('juez');
  if (g.cfg.witnesses && available.length >= 2 && g.ids.length >= 6) {
    const witnessRoles = shuffle(['testigoDef','testigoFiscal']);
    for (const role of witnessRoles.slice(0,available.length-1)) g.roles[role] = assign(role);
  }
  g.roles.jurado = available;
  const witnesses = shuffle(['testigoDef','testigoFiscal'].filter(role=>g.roles[role]));
  const deck = shuffle(trialExhibits.map((_,index)=>index));
  g.trialFile = { hands:{[g.roles.fiscal]:deck.slice(0,3),[g.roles.defensa]:deck.slice(3,6)}, exhibited:[],
    left:{[g.roles.fiscal]:2,[g.roles.defensa]:2}, objection:null };
  g.trialSections = ['fiscal','pruebaFiscal','defensa','pruebaDefensa','acusado',...witnesses,
    ...shuffle(['preguntaFiscal','preguntaDefensa']),'cierreFiscal','cierreDefensa'];
  g.trialRecord = [];
  g.trialPrompt = null;
  g.trialChapter = 0;
  g.trialLength = g.trialSections.length;
  g.trialVotes = {};
  g.awardVotes = {};
  const rand = g.cfg.caseMode === 'aleatorio' || g.cfg.caseMode === 'mixto' && randomInt(2) === 0;
  if (rand) {
    g.case = pick(cases.filter(item => !g.history.some(row => row.question === item))) ?? pick(cases);
    return phase(room,'trialIntro',null,g.ids);
  }
  g.caseAuthor = drawTurn(g,g.ids);
  phase(room, 'case', g.cfg.write, [g.caseAuthor]);
}
function trialSection(room) {
  const g = room.game;
  const section = g.trialSections.shift();
  if (!section) return phase(room, 'verdict', g.cfg.vote, g.roles.jurado);
  g.trialSection = section;
  g.trialChapter++;
  g.trialPrompt = null;
  const questioner = { preguntaFiscal:g.roles.fiscal,preguntaDefensa:g.roles.defensa }[section];
  const role = trialProcedure[section]?.[1];
  g.speakers = [questioner ?? g.roles[role]].filter(member=>member && g.ids.includes(member));
  if (!g.speakers.length) return trialSection(room);
  phase(room,'testimony',section.startsWith('pregunta') ? 45 : 75);
}

const trialTargets = (g,id) => [g.roles.acusado,g.roles.testigoDef,g.roles.testigoFiscal].filter(member=>member && member!==id && g.ids.includes(member));

function trialAction(room,id,action) {
  const g = room.game;
  const file = g.trialFile;
  rule(g.id === 'juicio' && g.phase === 'testimony' && file && g.ids.includes(id),'El expediente no está abierto.');
  const opposing = id === g.roles.fiscal ? g.roles.defensa : id === g.roles.defensa ? g.roles.fiscal : null;
  if (action.move === 'speak') {
    rule(!file.objection && g.speakers.includes(id) && !room.players.get(id)?.muted,'Espera el turno para intervenir.');
    const text = clean(action.text,400);
    rule(g.trialRecord.length<240,'Se ha llenado el acta de este juicio.');
    const asking = g.trialSection?.startsWith('pregunta') && !g.trialPrompt;
    const target = asking ? action.target : g.trialPrompt?.by;
    if (asking) rule(trialTargets(g,id).includes(target),'Selecciona al acusado o a un testigo.');
    g.trialRecord.push({ by:id,text,target,kind:asking?'pregunta':g.trialPrompt?'respuesta':'declaración' });
    if (asking) {
      g.trialPrompt = { by:id,target,text };
      g.speakers = [target];
      phase(room,'testimony',60);
    }
    return;
  }
  if (action.move === 'exhibit') {
    rule(!file.objection && trialEvidenceSections.has(g.trialSection) && g.speakers.includes(id) && file.hands[id]?.includes(action.card),
      'No puedes presentar esa prueba ahora.');
    const note = clean(action.note,180,4);
    file.hands[id] = file.hands[id].filter(card=>card!==action.card);
    file.exhibited.push({ card:action.card,by:id,note,status:'admitida' });
    return;
  }
  if (action.move === 'object') {
    const target = file.exhibited.find(item=>item.card===action.card);
    rule(opposing && !file.objection && file.left[id]>0 && target?.by === opposing && !target.contested &&
      trialObjectionReasons.includes(action.reason),'No puedes objetar esta prueba.');
    file.left[id]--;
    target.contested = true;
    file.objection = { card:action.card,by:id,reason:action.reason };
    return;
  }
  if (action.move === 'ruling') {
    const objection = file.objection;
    rule(id === trialModerator(room,g) && objection && ['admitida','excluida'].includes(action.status),'El tribunal debe resolver la objeción.');
    const target = file.exhibited.find(item=>item.card===objection.card);
    Object.assign(target,{status:action.status,reason:objection.reason});
    file.objection = null;
    return;
  }
  throw new Error('Intervención no disponible.');
}

function award(g, id, amount) {
  if (id in g.score) g.score[id] += Math.round(amount * setting(g,'multiplier'));
}
function result(room, title, rows = [], extra = {}) {
  const g = room.game;
  g.viewResult = { title, rows, ...extra };
  g.history.push({ round: g.round, stage: g.stage, ...g.viewResult });
  phase(room, 'result', setting(g,'reveal'));
}
function questionResult(room) {
  const g = room.game;
  const answers = entries(g.inputs);
  if (!answers.length) return result(room, 'Nadie confirmó una respuesta');
  const media = sum(answers.map(([, value]) => value)) / answers.length;
  const rows = answers.map(([id,value]) => {
    const delta = Math.abs(value - media);
    const points = g.id === 'media' ? mediaPoints(delta) : 0;
    award(g,id,points);
    return { player: id, value, delta, points: points * setting(g,'multiplier') };
  }).sort((a,b) => a.delta - b.delta);
  const info = { media, rows };
  if (g.id === 'infiltrado') {
    g.percentage = info;
    g.infiltratedHistory = { question: g.question, hint: g.mask, ...info, votes: [] };
    const seconds = setting(g,'debate');
    if (seconds) phase(room, 'debate', seconds);
    else startVote(room);
    return;
  }
  result(room, 'La media real', rows, { media, question: g.question, winners: rows.filter(row => row.delta === rows[0].delta).map(row => row.player) });
}

const equivalents = new Map([
  ['ordenador','computadora'], ['pc','computadora'], ['movil','telefono'], ['celular','telefono'],
  ['auto','coche'], ['automovil','coche'], ['gafas','anteojos'], ['patatas','papas'],
]);
function connectionKey(text, g) {
  const value = norm(text);
  if (g.cfg.match === 'exacta') return value;
  const normalized = equivalents.get(value) ?? value;
  return normalized.replace(/\b([\p{L}]{4,}[aeiou])s\b/gu,'$1');
}
function connectionResult(room) {
  const g = room.game;
  const keys = new Map();
  for (const [id, text] of entries(g.connectionAnswers)) {
    const key = connectionKey(text, g);
    keys.set(key, [...(keys.get(key) ?? []), id]);
  }
  const groups = [...keys.values()];
  if (g.mergeOptions?.length) {
    for (const [index,[a,b]] of g.mergeOptions.entries()) {
      const votes = Object.values(g.inputs).map(value => value[index]);
      if (votes.filter(Boolean).length <= g.expected.length / 2) continue;
      const left = groups.find(group => group.includes(a));
      const right = groups.find(group => group.includes(b));
      if (left !== right) {
        left.push(...right);
        groups.splice(groups.indexOf(right),1);
      }
    }
  }
  const rows = groups.sort((a,b) => b.length - a.length).map(ids => ({
    label: g.connectionAnswers[ids[0]], players: ids, value: ids.length,
    points: ids.map(id => {
      const inPairs = g.cfg.pairing !== 'individual';
      const pair = g.pairs?.find(p => p.includes(id));
      const amount = inPairs ? (pair?.some(member => member !== id && ids.includes(member)) ? 100 : 0) : (ids.length - 1) * 100;
      const bonus = !inPairs && g.cfg.unanimous && ids.length === active(g).length ? 150 : 0;
      award(g,id,amount + bonus);
      return (amount + bonus) * setting(g,'multiplier');
    }),
  }));
  result(room,'Las coincidencias del grupo', rows, { question: g.question, answers: g.connectionAnswers });
}
function connectionAnswer(room) {
  const g = room.game;
  g.connectionAnswers = { ...g.inputs };
  g.mergeOptions = [];
  const answers = entries(g.inputs);
  if (g.cfg.match === 'flexible' && g.cfg.matchVote) {
    const seen = new Set();
    for (const [a,text] of answers) {
      const left = connectionKey(text, g);
      if (seen.has(left)) continue;
      for (const [b,other] of answers) {
        const right = connectionKey(other,g);
        if (!seen.has(right) && left !== right && left.length >= 5 && distance(left,right) === 1 && g.mergeOptions.length < 6) g.mergeOptions.push([a,b]);
      }
      seen.add(left);
    }
  }
  if (g.mergeOptions.length) return phase(room, 'merge', setting(g,'vote'), active(g));
  connectionResult(room);
}

function socialResult(room) {
  const g = room.game;
  const answers = entries(g.inputs);
  const choices = g.id === 'prefieres' ? ['0','1'] : active(g);
  const counts = choices.map(choice => [choice, answers.filter(([,a]) => a.choice === choice).length]);
  const max = Math.max(...counts.map(([,n]) => n));
  const least = Math.min(...counts.filter(([,n]) => n).map(([,n]) => n));
  const high = counts.filter(([,n]) => n === max && n > 0).map(([choice]) => choice);
  const low = counts.filter(([,n]) => n === least && least !== max).map(([choice]) => choice);
  for (const [id, answer] of answers) {
    const earned = {
      mayoría: high.includes(answer.choice), minoría: low.includes(answer.choice), predicción: high.includes(answer.predict),
    };
    if (earned[g.cfg.scoring]) award(g,id,250);
  }
  const rows = counts.map(([choice, n]) => ({
    ...(g.id === 'prefieres' ? { label: g.question.options[Number(choice)] } : { player: choice }),
    value: n,
    percent: answers.length ? n / answers.length * 100 : 0,
    ...(g.cfg.anonymous ? {} : { players: answers.filter(([,a]) => a.choice === choice).map(([id]) => id) }),
  }));
  const title = g.id === 'prefieres' ? 'Así ha elegido la sala' : 'Estos son los elegidos';
  const orderedCounts = counts.map(([,n]) => n).sort((a,b) => b - a);
  const consensus = answers.length ? (orderedCounts[0] - (orderedCounts[1] ?? 0)) / answers.length : 0;
  const extra = { question: g.question.text, category: g.question.category, consensus, totalVotes:answers.length, author: g.cfg.author ? g.question.author : null, winners: g.id === 'probable' ? high : [] };
  result(room, title, rows, extra);

}

function startDrawing(room, word) {
  const g = room.game;
  g.word = word ?? g.choices[0] ?? wordOptions(g,1)[0] ?? 'casa';
  if (g.cfg.wordMode === 'jugadores') {
    g.roundSpectators = g.playerWords.find(entry => entry.word === g.word).authors;
    g.wordsUsed.add(norm(g.word));
  }
  g.hintOrder = shuffle([...g.word].map((letter,i) => /\p{L}/u.test(letter) ? i : -1).filter(i => i >= 0));
  g.drawStarted = Date.now();
  g.hintCount = 0;
  phase(room, 'drawing', g.cfg.drawTime);
  g.drawingPhase = g.serial;
}
export function drawHint(g) {
  const count = g.hintCount ?? 0;
  return [...g.word].map((letter,i) => !/\p{L}/u.test(letter) || g.hintOrder.slice(0,count).includes(i) ? letter : '_').join('');
}
export function updateDrawingHint(room, now) {
  const g = room.game;
  if (g?.phase !== 'drawing' || !g.cfg.hints) return false;
  const target = Math.min(Math.floor((now - g.drawStarted) / (g.cfg.hints * 1000)), Math.ceil(g.hintOrder.length / 2));
  if (target === g.hintCount) return false;
  g.hintCount = target;
  return true;
}
function drawingResult(room) {
  const g = room.game;
  award(g,g.author,Object.keys(g.guessed).length * 160);
  const rows = entries(g.guessed).map(([player,data]) => ({ player, value: (data.when - g.drawStarted) / 1000, unit:'s', points: data.points * setting(g,'multiplier') }));
  result(room, 'La palabra era «' + g.word + '»', rows, { question: g.word, winners: Object.keys(g.guessed).slice(0,1) });
}
function startVote(room, candidates = null) {
  const g = room.game;
  g.candidates = candidates ?? (g.id === 'infiltrado' ? others(g,g.author) : active(g));
  g.votePass = candidates ? g.votePass + 1 : 0;
  phase(room,'vote',setting(g,'vote'),active(g));
}
function voteElimination(room) {
  const g = room.game;
  const votes = { ...g.inputs };
  const counts = tally(Object.values(votes));
  const tied = majority(counts);
  const record = { votes, counts, round: g.round, stage: g.stage };
  g.votes.push(record);
  g.infiltratedHistory?.votes.push(record);
  if (!tied.length) {
    if (++g.emptyVotes >= 2) return cancelGame(room,'La partida terminó tras dos votaciones sin votos.');
    g.viewResult = { title: 'Votación sin votos', rows: [], repeatVote: true };
    return phase(room,'result',setting(g,'reveal'));
  }
  g.emptyVotes = 0;
  if (tied.length > 1 && g.votePass === 0) {
    g.viewResult = { title: 'Empate. Habrá una segunda votación', rows: voteRows(votes), runoff: tied };
    return phase(room,'result',setting(g,'reveal'));
  }
  if (tied.length > 1 && g.cfg.tie === 'repetir' && g.votePass < 3) {
    g.viewResult = { title: 'Sigue el empate. Volved a votar', rows: voteRows(votes), runoff: tied };
    return phase(room,'result',setting(g,'reveal'));
  }
  const eliminated = pick(tied);
  g.eliminated.push(eliminated);
  const caught = g.impostors.includes(eliminated);
  const name = room.names[eliminated];
  if (g.id === 'infiltrado') {
    const survivors = others(g,g.author);
    let winners = [];
    if (caught) {
      winners = g.ids.filter(id => !g.impostors.includes(id));
      for (const id of winners) award(g,id,Math.max(250,1100 - g.survived * 160));
      g.stageEnd = true;
    } else {
      award(g,g.impostors[0],100 * 2 ** g.survived++);
      if (survivors.length === 1) {
        winners = g.impostors;
        award(g,g.impostors[0],1600);
        g.stageEnd = true;
      }
    }
    g.hiddenHistory ??= [];
    g.hiddenHistory.push({ round: g.round, stage: g.stage, ...g.infiltratedHistory, eliminated, winners, ...(g.stageEnd ? { impostors: [...g.impostors] } : {}) });
    return result(room, caught ? name + ' era el infiltrado' : name + ' era inocente', voteRows(votes), {
      eliminated, winners, counts, caught,
      ...(g.stageEnd ? { impostors: [...g.impostors] } : {}),
    });
  }
  g.caught ??= [];
  if (caught) g.caught.push(eliminated);
  g.eliminationResult = { eliminated, caught, votes, counts, name };
  if (caught && g.cfg.lastGuess !== 'desactivada') return phase(room,'lastGuess',setting(g,'write'),[eliminated]);
  classicResult(room);
}
const voteRows = votes => entries(votes).map(([player,target]) => ({ player, target }));
function classicResult(room, guess) {
  const g = room.game;
  const { eliminated, caught, name, votes, counts } = g.eliminationResult;
  const right = guess && norm(guess) === norm(g.word);
  if (right && g.cfg.lastGuess === 'puntos') award(g,eliminated,450);
  const remaining = active(g).filter(id => g.impostors.includes(id));
  let winners = [];
  if (right && g.cfg.lastGuess === 'victoria') winners = g.impostors;
  else if (!remaining.length) winners = g.ids.filter(id => !g.impostors.includes(id));
  else if (remaining.length >= active(g).length - remaining.length) winners = g.impostors;
  g.stageEnd = winners.length > 0;
  for (const id of winners) award(g,id,900);
  result(room, name + (caught ? ' era impostor' : ' era inocente'), voteRows(votes), {
    eliminated, caught, counts, winners, ...(g.stageEnd ? { question: g.word, impostors: [...g.impostors] } : {}),
    ...(guess ? { guess, guessed: Boolean(right) } : {}),
  });
}
function truthResult(room) {
  const g = room.game;
  const lie = g.statements.findIndex(value => value.index === 2);
  const voters = entries(g.inputs);
  for (const [id,choice] of voters) award(g, choice === lie ? id : g.author, choice === lie ? 300 : 160);
  if (voters.length && voters.every(([,choice]) => choice !== lie)) award(g,g.author,350);
  result(room, 'La mentira era «' + g.statements[lie].label + '»', g.statements.map(({label},index) => ({
    label, value: voters.filter(([,choice]) => choice === index).length,
    ...(g.cfg.anonymous ? {} : { players: voters.filter(([,choice]) => choice === index).map(([id]) => id) }),
  })), { winners: voters.filter(([,choice]) => choice === lie).map(([id]) => id), lie });
}
const awardLabels = ['Mejor interpretación','Mejor argumento','Momento más gracioso','Mejor improvisación'];
function trialResult(room, verdict) {
  const g = room.game;
  const guilty = verdict === 'culpable';
  const wins = guilty ? [g.roles.fiscal] : [g.roles.acusado,g.roles.defensa];
  if (!g.cfg.socialTrial) {
    for (const id of wins) award(g,id,450);
    for (const [id,vote] of entries(g.trialVotes)) award(g,id,60 + (vote.predict === verdict ? 100 : 0));
    if (g.roles.juez) award(g,g.roles.juez,120);
  }
  g.verdict = verdict;
  g.trialWinner = wins;
  g.trialSentence = guilty ? pick(sentences) : null;
  if (g.cfg.awards) return phase(room,'awards',g.cfg.vote,active(g));
  completeTrial(room,[]);
}
function completeTrial(room, prizes) {
  const g = room.game;
  const counts = tally(Object.values(g.trialVotes).map(v => v.choice));
  const ballots = entries(g.trialVotes).map(([player,vote]) => ({ player,label:vote.choice }));
  result(room, g.verdict === 'culpable' ? 'Veredicto: culpable' : 'Veredicto: inocente', [...ballots,...prizes], {
    winners: g.trialWinner, counts, question: g.case, exhibits:g.trialFile?.exhibited.map(item=>({...item,...trialExhibits[item.card]})), sentence: g.trialSentence,
  });
}
function finishGame(room) {
  const g = room.game;
  const social = ['prefieres','probable'].includes(g.id) && g.cfg.scoring === 'social' || g.id === 'juicio' && g.cfg.socialTrial;
  const noContest = !Object.values(g.score).some(Boolean);
  const normal = from(g.ids,0);
  room.roomScores ??= { ...room.tournament };
  if (g.id === 'bingo' && !g.cancelled) Object.assign(normal,g.score);
  else if (!social && !noContest && !g.cancelled) {
    const raw = Object.values(g.score);
    for (const [id, score] of entries(g.score)) {
      const lower = raw.filter(value => score > value).length;
      const tied = raw.filter(value => score === value).length - 1;
      normal[id] = Math.round(100 * (lower + tied / 2) / Math.max(1,raw.length - 1));
    }
  }
  for (const [id,score] of entries(normal)) {
    room.tournament[id] = (room.tournament[id] ?? 0) + score;
    room.roomScores[id] = (room.roomScores[id] ?? 0) + score;
  }
  room.tournamentRounds.push({ game: g.id, raw: { ...g.score }, points: normal, social });
  g.normal = normal;
  g.social = social;
  g.winners = g.id === 'bingo' && g.bingo?.winner ? [g.bingo.winner] : !social && !noContest && !g.cancelled ? majority(g.score) : [];
  phase(room,'summary',null);
  room.onGameEnd(g);
}

export function advance(room) {
  const g = room.game;
  if (!g || g.phase === 'summary') return;
  const first = Object.values(g.inputs)[0];
  switch (g.phase) {
    case 'intro': return enterGame(room);
    case 'prepare': {
      g.prepared = { ...g.inputs };
      if (GROUP_QUESTIONS.has(g.id)) {
        if (g.round === 0) g.round = 1;
        return chooseCollectiveQuestion(room);
      }
      if (g.id === 'bingo') {
        g.bingo = { cards:g.prepared,marks:from(g.ids,null),checks:[],serial:0,line:null,winner:null,notice:null };
        return phase(room,'bingo',null);
      }
      if (g.id === 'dibujo') {
        const unique = new Map();
        for (const [author,items] of entries(g.inputs)) for (const word of items) {
          const key = norm(word);
          if (!unique.has(key)) unique.set(key,{word,authors:[]});
          if (!unique.get(key).authors.includes(author)) unique.get(key).authors.push(author);
        }
        g.playerWords = shuffle([...unique.values()]);
        return g.playerWords.length ? nextRound(room) : cancelGame(room,'No se enviaron palabras para dibujar.');
      }
      if (g.id !== 'verdades') {
        g.pool = shuffle(entries(g.inputs).flatMap(([author,qs]) => qs.map(q => ({ ...q, author }))));
        if (g.cfg.limit) g.pool = g.pool.slice(0,g.cfg.limit);
      }
      return nextRound(room);
    }
    case 'question':
      if (!first) {
        if (g.id === 'infiltrado') return cancelGame(room,'El creador no envió una pregunta.');
        return result(room,'Turno sin pregunta');
      }
      return openQuestion(room,first);
    case 'answer':
      if (g.id === 'conexion') return connectionAnswer(room);
      if (g.id === 'prefieres' || g.id === 'probable') return socialResult(room);
      return questionResult(room);
    case 'merge': return connectionResult(room);
    case 'debate':
      if (g.id === 'verdades') return phase(room,'vote',g.cfg.vote,others(g,g.author));
      return startVote(room);
    case 'vote':
      if (g.id === 'verdades') return truthResult(room);
      return voteElimination(room);
    case 'lastGuess': return classicResult(room,first);
    case 'clue': {
      const current = g.expected[0];
      g.lastClue = current;
      if (first) g.clueLog.push({ player: current, text: first });
      if (g.clueQueue.length) return phase(room,'clue',g.cfg.write,[g.clueQueue.shift()]);
      if (g.cfg.debate) return phase(room,'debate',g.cfg.debate);
      return startVote(room);
    }
    case 'word': return startDrawing(room,first);
    case 'drawing': return drawingResult(room);
    case 'statements':
      return first ? setStatements(room,first) : result(room,'Turno sin afirmaciones');
    case 'case':
      g.case = first ?? pick(cases) ?? customCase;
      return phase(room,'trialIntro',null,g.ids);
    case 'trialIntro': return trialSection(room);
    case 'testimony':
      if (g.trialFile?.objection) trialAction(room,trialModerator(room,g),{move:'ruling',status:'admitida'});
      return trialSection(room);
    case 'verdict': {
      g.trialVotes = { ...g.inputs };
      const votes = Object.values(g.inputs);
      const guilty = votes.filter(vote => vote.choice === 'culpable').length;
      const innocent = votes.length - guilty;
      if (guilty === innocent && votes.length && g.roles.juez && g.cfg.judgeTie) return phase(room,'judgeTie',g.cfg.vote,[g.roles.juez]);
      return trialResult(room,guilty > innocent ? 'culpable' : 'inocente');
    }
    case 'judgeTie': return trialResult(room,first ?? 'inocente');
    case 'awards': {
      const prizes = awardLabels.flatMap((label,index) => {
        const counts = tally(Object.values(g.inputs).map(votes => votes[index]).filter(Boolean));
        return majority(counts).map(player => {
          if (!g.cfg.socialTrial) award(g,player,150);
          return { label, player, value: counts[player] };
        });
      });
      return completeTrial(room,prizes);
    }
    case 'result':
      if (g.viewResult.runoff) return startVote(room,g.viewResult.runoff);
      if (g.viewResult.repeatVote) return startVote(room);
      if (g.stageEnd) {
        g.stageEnd = false;
        g.author = null;
        g.word = null;
        g.caught = [];
      }
      return nextRound(room);
    default: throw new Error('Fase desconocida.');
  }
}
export function retireObsoleteMatch(room) {
  const g = room.game;
  const oldWorld = g?.phase === 'frontier' && g.frontier.tiles.length === 36;
  const oldTrial = g?.id === 'juicio' && ['testimony','case'].includes(g.phase) && !g.trialRecord;
  if (!oldWorld && !oldTrial) return false;
  cancelGame(room,'Este minijuego se ha actualizado. Inicia una partida para usar la nueva versión.');
  return true;
}
function cancelGame(room, reason) {
  room.game.history.push({ title: reason });
  room.game.cancelled = reason;
  finishGame(room);
}

function list(value, limit, exact = true) {
  rule(Array.isArray(value) && (exact ? value.length === limit : value.length <= limit),'La lista está incompleta.');
  return value;
}
function truthList(value) {
  const assertions = list(value,3).map(text => clean(text,180,4));
  rule(new Set(assertions.map(norm)).size === 3,'Escribe tres afirmaciones distintas.');
  return assertions;
}
function validate(room, player, value) {
  const g = room.game;
  switch (g.phase) {
    case 'prepare':
      if (GROUP_QUESTIONS.has(g.id)) return clean(value,180,g.id === 'infiltrado' ? 12 : 4);
      if (g.id === 'bingo') {
        const card = list(value,15).map(word => clean(word,36,1));
        rule(card.every(word => norm(word)) && new Set(card.map(norm)).size === 15,'Escribe 15 palabras o expresiones distintas.');
        return card;
      }
      if (g.id === 'dibujo') return list(value,g.wordCount).map(word => clean(word,64,2));
      if (g.id === 'verdades') return list(value,g.cfg.rounds).map(truthList);
      return list(value,g.cfg.questions).map(q => {
        if (g.id === 'probable') {
          const text = clean(typeof q === 'string' ? q : q?.text,170,4);
          const category = categories.includes(q?.category) ? q.category : categories[0];
          return { text: text.includes('?') || /^qui[eé]n/i.test(text) ? text : '¿Quién es más probable que ' + text + '?', category };
        }
        const options = list(q,2).map(text => clean(text,120,2));
        rule(norm(options[0]) !== norm(options[1]),'Las opciones deben ser distintas.');
        return { text: '¿Qué prefieres?', options };
      });
    case 'question':
      return clean(value,180,g.id === 'infiltrado' ? 12 : 4);
    case 'word':
      if (g.cfg.wordMode !== 'jugadores') {
        const word = clean(value,64,2);
        rule(norm(word).length >= 2,'Escribe una palabra o frase reconocible.');
        return word;
      }
      rule(g.choices.includes(value),'Elige una de las palabras ofrecidas.');
      return value;
    case 'answer':
      if (ANSWER_GAMES.has(g.id)) {
        if (g.id === 'conexion') return clean(value,120);
        rule(Number.isInteger(value) && value >= 0 && value <= 100,'El porcentaje debe estar entre 0 y 100.');
        return value;
      }
      {
        const choices = g.id === 'prefieres' ? ['0','1'] : active(g).filter(id => g.cfg.selfVote || id !== player);
        rule(choices.includes(value?.choice),'Selecciona una opción.');
        if (g.cfg.scoring === 'predicción') rule((g.id === 'prefieres' ? choices : active(g)).includes(value.predict),'Selecciona una predicción.');
        return { choice: value.choice, predict: value.predict };
      }
    case 'clue': {
      const text = clean(value,120);
      const secret = ' ' + norm(g.word) + ' ';
      rule(!(' ' + norm(text) + ' ').includes(secret),'La pista contiene la palabra secreta.');
      rule(tokens(text).length <= g.cfg.clueWords,'La pista supera el número de palabras permitido.');
      return text;
    }
    case 'vote':
      if (g.id === 'verdades') {
        rule(Number.isInteger(value) && value >= 0 && value < 3,'Vota por una de las tres afirmaciones.');
      } else {
        rule(g.candidates.includes(value) && value !== player, 'Vota por otro jugador de la lista.');
      }
      return value;
    case 'lastGuess': return clean(value,120);
    case 'merge':
      return list(value,g.mergeOptions.length).map(choice => choice === true);
    case 'statements': return truthList(value);
    case 'case': return clean(value,220,8);
    case 'trialIntro': return true;
    case 'judgeTie':
      rule(['culpable','inocente'].includes(value),'Selecciona un veredicto.');
      return value;
    case 'verdict':
      rule(['culpable','inocente'].includes(value?.choice),'Selecciona un veredicto.');
      return { choice: value.choice, predict: g.cfg.prediction && ['culpable','inocente'].includes(value.predict) ? value.predict : null };
    case 'awards':
      return list(value,awardLabels.length).map(id => active(g).includes(id) && player !== id ? id : null);
    default: throw new Error('No hay respuestas en esta fase.');
  }
}

function hasBingoLine(marks) {
  return [0,5,10].some(start => Array.from({length:5},(_,i)=>start+i).every(index=>marks.includes(index)));
}
function resolveBingoChecks(g) {
  const b = g.bingo;
  for (const check of b.checks) {
    const voters = g.ids.filter(id=>id !== check.player);
    if (!voters.every(id=>Object.hasOwn(check.votes,id))) continue;
    const yes = voters.filter(id=>check.votes[id] === 'yes');
    const no = voters.filter(id=>check.votes[id] === 'no');
    if (yes.length > no.length) {
      (b.marks[check.player] ??= []).push(check.index);
      for (const id of no) g.score[id] -= 8;
    }
    b.notice = { word:check.word,accepted:yes.length > no.length,player:check.player };
    check.resolved = true;
  }
  b.checks = b.checks.filter(check=>!check.resolved);
}
function bingoAction(room,player,action) {
  const g = room.game;
  rule(g.id === 'bingo' && g.phase === 'bingo' && g.ids.includes(player),'El cartón no está activo.');
  const b = g.bingo;
  const marks = b.marks[player] ?? [];
  if (action.move === 'mark') {
    const index = action.index;
    rule(Number.isInteger(index) && index >= 0 && index < 15 && !marks.includes(index),'Casilla no disponible.');
    rule(!b.checks.some(check=>check.player === player),'Espera a que se compruebe tu palabra anterior.');
    b.checks.push({ id:++b.serial,index,player,word:b.cards[player][index],votes:{} });
    return;
  }
  if (action.move === 'vote') {
    const check = b.checks.find(item=>item.id === action.check);
    rule(check && check.player !== player && !Object.hasOwn(check.votes,player),'Esta palabra ya se ha votado.');
    rule(['yes','no','abstain'].includes(action.vote),'Selecciona una respuesta válida.');
    check.votes[player] = action.vote;
    return resolveBingoChecks(g);
  }
  if (action.move === 'line') {
    rule(!b.line && hasBingoLine(marks),'La línea requiere cinco palabras verificadas en la misma fila.');
    b.line = player;
    g.score[player] += 40;
    b.notice = { player,kind:'line' };
    return;
  }
  if (action.move === 'bingo') {
    rule(marks.length === 15,'El bingo requiere las 15 palabras verificadas.');
    if (!b.line) { b.line = player; g.score[player] += 40; }
    b.winner = player;
    g.score[player] += 60;
    return finishGame(room);
  }
  throw new Error('Acción de bingo desconocida.');
}

export function gameAction(room, player, command) {
  const g = room.game;
  rule(g && command.phase === g.serial,'La fase ha cambiado.');
  if (gameDeadline(g) && Date.now() >= g.deadline) {
    advance(room);
    return;
  }
  if (command.type === 'uno') {
    rule(g.phase==='uno' && g.ids.includes(player),'La partida de cartas no está activa.');
    moveUno(g.uno,player,command,shuffle);
    if(g.uno.winner) { g.score[g.uno.winner]=Math.max(1,g.uno.points); finishGame(room); }
    return;
  }
  if (command.type === 'frontier') {
    rule(g.phase === 'frontier' && g.ids.includes(player),'La campaña no está activa.');
    rule(command.revision === g.frontier.revision,'El tablero ya cambió. Confirma la jugada en la posición actual.');
    moveFrontier(g.frontier,player,command,shuffledCycle);
    g.frontier.revision++;
    if (!g.frontier.winner && ['deploy','occupy','fortify'].includes(command.move) && frontierMissionWon(g.frontier,player)) g.frontier.winner = player;
    if (g.frontier.winner) finishFrontier(room);
    return;
  }
  if (command.type === 'trial') return trialAction(room,player,command);
  if (command.type === 'bingo') return bingoAction(room,player,command);
  switch (command.type) {
    case 'submit':
      rule(g.expected.includes(player) && !Object.hasOwn(g.inputs,player),'Ya has confirmado o estás esperando tu turno.');
      g.inputs[player] = validate(room,player,command.value);
      advanceWhenReady(room);
      break;
    case 'skip':
      rule(!g.trialFile?.objection || g.phase !== 'testimony','Resuelve la objeción antes de cambiar de fase.');
      rule(!g.expected.includes(player),'Aún hay respuestas pendientes.');
      rule(g.phase === 'testimony' ? g.speakers.includes(player) : player === room.host,'Solo puede avanzar quien dirige esta fase.');
      rule(['intro','result','testimony','debate'].includes(g.phase),'Esta fase debe completarse.');
      advance(room);
      break;
    case 'next':
      rule(g.phase === 'summary' && player === room.host);
      if (room.plan.length > room.position + 1) {
        room.position++;
        beginGame(room);
        if (!room.plan[room.position]) room.position--;
      } else {
        room.game = null;
      }
      break;
    default: throw new Error('Acción desconocida.');
  }
}

function finishFrontier(room) {
  const g = room.game;
  for (const id of g.ids) g.score[id] = g.frontier.tiles.filter(tile=>tile.owner===id).length;
  g.score[g.frontier.winner] += g.frontier.tiles.length;
  finishGame(room);
}

export function departures(room, id) {
  const g = room.game;
  if (!g || !g.ids.includes(id) || g.phase === 'summary') return;
  if (g.phase === 'uno') {
    g.ids=g.ids.filter(member=>member!==id);
    quitUno(g.uno,id,shuffle);
    if(!g.ids.length) return cancelGame(room,'No quedan jugadores.');
    if(g.uno.winner) {g.score[g.uno.winner]=Math.max(1,g.uno.points);finishGame(room);}
    return;
  }
  if (g.phase === 'frontier') {
    g.eliminated.push(id);
    g.ids = g.ids.filter(member=>member!==id);
    if (!g.ids.length) return cancelGame(room,'La campaña se quedó sin jugadores.');
    quitFrontier(g.frontier,id,g.ids,shuffledCycle);
    g.frontier.revision++;
    if (g.frontier.winner) finishFrontier(room);
    return;
  }
  if (['prepare','bingo'].includes(g.phase)) {
    g.ids = g.ids.filter(member => member !== id);
    if (g.author === id) g.author = null;
    g.turns = g.turns.filter(member => member !== id);
    g.expected = g.expected.filter(member => member !== id);
    delete g.inputs[id];
    if (g.ids.length < minimumPlayers(g.id,g.cfg)) return cancelGame(room,'Ya no hay suficientes jugadores.');
    if (g.id === 'infiltrado' && g.impostors?.includes(id) && g.author) return cancelGame(room,'El infiltrado abandonó la partida.');
    if (g.bingo) {
      g.bingo.checks = g.bingo.checks.filter(check=>check.player !== id);
      resolveBingoChecks(g);
    }
    return advanceWhenReady(room);
  }
  if (g.phase === 'intro' && active(g).length - 1 < minimumPlayers(g.id,g.cfg)) return cancelGame(room,'Ya no hay suficientes jugadores.');
  if (active(g).filter(member => member !== id).length < (['infiltrado','impostor'].includes(g.id) ? 2 : games[g.id].min)
    || ['infiltrado','dibujo','media','verdades','conexion'].includes(g.id) && g.author === id
    || g.impostors?.includes(id) && !g.eliminated.includes(id)
    || g.id === 'juicio' && g.roles && [g.roles.acusado,g.roles.fiscal,g.roles.defensa].includes(id)) {
    return cancelGame(room, 'La partida terminó porque se fue una persona necesaria para continuar.');
  }
  if (!g.eliminated.includes(id)) g.eliminated.push(id);
  g.ids = g.ids.filter(member => member !== id);
  g.turns = g.turns.filter(member => member !== id);
  g.expected = g.expected.filter(member => member !== id);
  g.clueQueue = g.clueQueue?.filter(member => member !== id);
  g.candidates = g.candidates?.filter(member => member !== id);
  if (g.roles) {
    g.speakers = g.speakers?.filter(member=>member!==id);
    g.roles.jurado = g.roles.jurado.filter(member => member !== id);
    for (const role of ['juez','testigoDef','testigoFiscal']) {
      if (g.roles[role] === id) delete g.roles[role];
    }
    if (!g.roles.jurado.length && g.roles.juez) {
      g.roles.jurado.push(g.roles.juez);
      delete g.roles.juez;
    }
    if (!g.speakers?.length && g.phase === 'testimony' && !g.trialFile?.objection) return trialSection(room);
    g.trialSections = g.trialSections.filter(role => !role.startsWith('testigo') || g.roles[role]);
  }
  if (!g.expected.length && ['clue','case','judgeTie','verdict','lastGuess','awards'].includes(g.phase)) return advance(room);
  advanceWhenReady(room);
}

export function chatAction(room, id, raw) {
  const message = clean(raw,280);
  const g = room.game;
  const channel = !g ? 'general' : stageChat(g,id);
  rule(channel,'El chat se abre en una fase posterior.');
  rule(!room.players.get(id).muted,'El anfitrión ha silenciado tu chat.');
  if (!g || channel === 'general') {
    room.chat.push({ player: id, text: message, channel, at: Date.now() });
    room.chat = room.chat.slice(-MAX_CHAT);
    return;
  }
  if (channel === 'guess') {
    rule(id !== g.author && !g.guessed[id],'Quien dibuja o acierta espera a que acabe la ronda.');
    const answer = norm(message);
    const word = norm(g.word);
    if (answer === word) {
      const when = Date.now();
      const elapsed = (when - g.drawStarted) / (g.cfg.drawTime * 1000);
      const points = Math.max(100,Math.round(620 - elapsed * 380 - Object.keys(g.guessed).length * 45));
      g.guessed[id] = { when, points };
      award(g,id,points);
      g.chat.push({ player: id, text: '¡Ha acertado!', channel, system: true, at: when });
      if (others(g,g.author).filter(member => !g.roundSpectators?.includes(member)).every(member => g.guessed[member])) drawingResult(room);
      return;
    }
    if (g.cfg.closeGuess && word.length >= 5 && distance(answer,word) === 1) return '¡Casi!';
    rule(!(' ' + answer + ' ').includes(' ' + word + ' '),'Escribe la palabra sola para que cuente como acierto.');
  }
  if (g.id === 'infiltrado' && g.cfg.filter && g.question && ['debate','result'].includes(g.phase) && channel === 'debate') {
    rule(!g.silenced.has(id),'Has alcanzado el límite de avisos de esta ronda.');
    if (revealsQuestion(message,g.question)) {
      g.strikes[id] = (g.strikes[id] ?? 0) + 1;
      if (g.cfg.strikes && g.strikes[id] >= g.cfg.strikes) g.silenced.add(id);
      throw new Error('El mensaje revela demasiado de la pregunta. Reformula tu argumento.');
    }
  }
  if (g.id === 'impostor' && g.word && channel === 'debate' && !g.stageEnd) {
    rule(!(' ' + norm(message) + ' ').includes(' ' + norm(g.word) + ' '),'El mensaje contiene la palabra secreta.');
  }
  g.chat.push({ player: id, text: message, channel, at: Date.now() });
  g.chat = g.chat.slice(-MAX_CHAT);
}

export function drawingBatch(room,id,payload) {
  const ops = payload.ops ?? [payload];
  rule(Array.isArray(ops) && ops.length > 0 && ops.length <= 8,'Demasiados trazos en la solicitud.');
  const drawing = room.game?.drawing;
  const previous = drawing && { ...drawing,commands:[...drawing.commands] };
  try {
    return ops.flatMap(action => {
      const op = action.op;
      if (payload.ops) rule(Number.isSafeInteger(op) && op > 0,'Identificador de trazo inválido.');
      const event = drawingAction(room,id,{ ...action,phase:payload.phase });
      return event ? [event] : [];
    });
  } catch (error) {
    if (previous && room.game) room.game.drawing = previous;
    throw error;
  }
}

export function drawingAction(room, id, payload) {
  const g = room.game;
  rule(g?.phase === 'drawing' && id === g.author && g.serial === payload.phase && Date.now() < g.deadline,'No es tu turno de dibujar.');
  const d = g.drawing;
  const type = payload.tool;
  if (payload.op && payload.op <= (d.op ?? 0)) return null;
  if (payload.op) d.op = payload.op;
  if (type === 'undo') d.cursor = Math.max(0,d.cursor - 1);
  else if (type === 'redo') d.cursor = Math.min(d.commands.length,d.cursor + 1);
  else {
    rule(['stroke','eraser','fill','clear'].includes(type),'Herramienta desconocida.');
    rule(g.cfg.drawTools || type === 'stroke' || type === 'eraser','Herramienta desactivada.');
    rule(d.cursor < 2500,'El lienzo ha alcanzado el límite de trazos.');
    const entry = { type };
    if (type !== 'clear') {
      entry.points = list(payload.points,type === 'fill' ? 1 : 220,type === 'fill').map(point => {
        rule(Array.isArray(point) && point.length === 2 && point.every(v => Number.isFinite(v) && v >= 0 && v <= 1),'Coordenada inválida.');
        return point.map(v => Math.round(v * 10000) / 10000);
      });
      rule(entry.points.length,'Dibuja sobre el lienzo.');
      rule(/^#[0-9a-f]{6}$/i.test(payload.color),'Color inválido.');
      rule(Number.isFinite(payload.size) && payload.size >= 1 && payload.size <= 64,'Tamaño inválido.');
      entry.color = payload.color;
      entry.size = payload.size;
      entry.group = Number.isSafeInteger(payload.group) ? payload.group : null;
    }
    d.commands.splice(d.cursor, d.commands.length - d.cursor, entry);
    d.cursor++;
    return { entry,cursor: d.cursor,phase:g.serial,op:d.op };
  }
  if (type === 'undo') {
    const group = d.commands[d.cursor]?.group;
    while (group != null && d.commands[d.cursor - 1]?.group === group) d.cursor--;
  }
  if (type === 'redo') {
    const group = d.commands[d.cursor - 1]?.group;
    while (group != null && d.commands[d.cursor]?.group === group) d.cursor++;
  }
  return { cursor:d.cursor, phase:g.serial,op:d.op };
}

export function gameView(room, id) {
  const g = room.game;
  if (!g) return null;
  const isAuthor = g.author === id;
  const expected = g.expected.includes(id);
  const done = Object.hasOwn(g.inputs,id);
  const canAct = expected && !done;
  const channel = stageChat(g,id);
  const common = {
    notPlaying:!g.ids.includes(id), game: g.id, phase: g.phase, serial: g.serial, phaseAt:g.phaseAt, deadline: gameDeadline(g), round: g.round, stage: g.stage,
    author: g.author, score: g.score, expected, done, canAct, progress: Object.keys(g.inputs).length,
    total: g.expected.length, pending: g.expected.filter(member => !Object.hasOwn(g.inputs,member)), eliminated: g.eliminated, channel, muted: g.silenced.has(id),
    messages: (channel === 'general' ? room.chat : g.chat.filter(msg => msg.channel === channel || channel == null && ['debate','guess'].includes(msg.channel))).slice(-MAX_CHAT),
    result: g.viewResult, winners: g.winners, cancelled: g.cancelled,
  };
  if (g.id === 'uno' && g.uno) common.uno=unoView(g.uno,id);
  if (g.id === 'frontera' && g.frontier) common.frontier = frontierView(g.frontier,id);
  if (g.id === 'bingo' && g.bingo) {
    const b = g.bingo;
    const marks = b.marks[id] ?? [];
    common.bingo = { card:g.ids.includes(id) ? b.cards[id] : undefined,marks,line:b.line,winner:b.winner,notice:b.notice,
      canLine:!b.line && hasBingoLine(marks),canBingo:marks.length === 15,
      checks:b.checks.map(check=>({ id:check.id,player:check.player,word:check.word,
        canVote:check.player !== id && g.ids.includes(id) && !Object.hasOwn(check.votes,id) })) };
  }
  if ((common.notPlaying || g.eliminated.includes(id) && ['infiltrado','impostor'].includes(g.id)) && !['summary','result','lastGuess'].includes(g.phase)) return common;
  if (g.phase === 'summary') Object.assign(common, {
    history: g.history, hiddenHistory: g.hiddenHistory, normal: g.normal, social: g.social,
    next: room.plan[room.position + 1] ?? null, tournament: room.tournament, tournamentRounds: room.tournamentRounds,
  });
  if (g.id === 'infiltrado' && g.impostors && !['intro','summary'].includes(g.phase)) {
    common.role = isAuthor ? 'Creador' : g.impostors?.includes(id) ? 'Infiltrado' : 'Inocente';
    if (g.question) common.question = g.impostors.includes(id) ? g.mask : g.question;
    common.percentage = g.percentage;
  }
  if (g.id === 'impostor' && g.phase !== 'intro') {
    common.role = g.impostors?.includes(id) ? 'Impostor' : 'Inocente';
    if (!g.impostors?.includes(id) && g.ids.includes(id)) common.question = g.word;
    common.clues = g.clueLog;
    common.speaker = g.expected[0];
    if (g.phase === 'lastGuess') common.speaker = g.eliminationResult.eliminated;
  }
  if (g.id === 'media' || g.id === 'conexion') {
    common.question = g.question;
    if (g.pairs) {
      common.partners = g.pairs.find(pair => pair.includes(id))?.filter(member => member !== id);
      common.pair = common.partners?.[0];
    }
    if (g.phase === 'merge') common.mergeOptions = g.mergeOptions.map(pair => pair.map(member => g.connectionAnswers[member]));
  }
  if (g.id === 'dibujo') {
    common.questionCount = g.wordCount;
    common.sittingOut = g.roundSpectators?.includes(id);
    if (g.phase === 'result') common.drawingPhase = g.drawingPhase ?? g.serial - 1;
    if (g.phase === 'word' && isAuthor) { common.choices = g.choices; common.customDrawing = g.cfg.wordMode !== 'jugadores'; }
    if (g.phase === 'drawing') {
      common.question = isAuthor ? g.word : drawHint(g);
      common.advanced = g.cfg.drawTools;
      common.guessed = Object.keys(g.guessed);
      common.canGuess = !isAuthor && !common.sittingOut && !g.guessed[id] && g.ids.includes(id);
    }
  }
  if (['prefieres','probable'].includes(g.id)) {
    common.question = g.question?.text;
    common.options = g.question?.options;
    common.scoring = g.cfg.scoring;
    common.category = g.question?.category;
    common.canVoteSelf = g.cfg.selfVote;
    common.questionCount = g.cfg.questions;
    if (g.cfg.author) common.author = g.question?.author;
  }
  if (g.id === 'verdades') {
    common.statements = g.statements?.map(item => item.label);
    common.questionCount = g.cfg.rounds;
  }
  if (g.id === 'juicio') {
    common.question = g.case;
    common.roles = Object.fromEntries(entries(g.roles ?? {}).map(([role,players]) => [roleLabels[role],players]));
    common.role = entries(common.roles).find(([,ids]) => ids === id || Array.isArray(ids) && ids.includes(id))?.[0];
    common.trialSection = trialProcedure[g.trialSection]?.[0];
    common.trialChapter = g.trialChapter;
    common.trialLength = g.trialLength;
    if (g.trialFile && g.phase === 'testimony') {
      const file = g.trialFile;
      const opposing = id === g.roles.fiscal ? g.roles.defensa : id === g.roles.defensa ? g.roles.fiscal : null;
      common.caseFile = {
        canPresent:g.speakers.includes(id) && trialEvidenceSections.has(g.trialSection) && !file.objection,
        own:(file.hands[id] ?? []).map(card=>({card,...trialExhibits[card]})),
        exhibits:file.exhibited.map(item=>({...item,...trialExhibits[item.card],canObject:!file.objection && item.by===opposing && !item.contested && file.left[id]>0})),
        left:file.left[id] ?? 0,reasons:trialObjectionReasons,objection:file.objection,moderates:trialModerator(room,g)===id,
      };
    }
    common.speakers = g.phase === 'testimony' ? g.speakers : [];
    common.revealed = ['awards','result'].includes(g.phase) ? g.verdict : null;
    common.trialTally = common.revealed ? tally(Object.values(g.trialVotes ?? {}).map(vote=>vote.choice)) : null;
    common.sentence = common.revealed ? g.trialSentence : null;
    common.trialKey = g.trialSection;
    common.trialRecord = g.trialRecord ?? [];
    common.trialPrompt = g.trialPrompt;
    common.trialTargets = g.phase === 'testimony' && g.speakers.includes(id) && g.trialSection?.startsWith('pregunta') && !g.trialPrompt ? trialTargets(g,id) : [];
    common.moderator = trialModerator(room,g);
    common.predict = g.cfg.prediction;
    common.awards = awardLabels;
  }
  if (g.phase === 'vote') common.candidates = g.candidates?.filter(member => member !== id);
  return common;
}
