import { maximumPlayers } from './public/catalog.js';
import { games, settings, gameSettings, faces, colors, accessories, shapes, frames, celebrations, defaults, minimumPlayers } from './public/catalog.js';
import { rule, clean, shuffle, gameView } from './engine.js';

export function updateProfile(profile,body) {
  if (body.photo !== undefined) {
    rule(body.photo === '' || typeof body.photo === 'string' && body.photo.length < 12500 &&
      /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(body.photo),'La foto debe estar comprimida en JPEG.');
    profile.photo = body.photo;
  }
  if (body.name !== undefined) profile.name = clean(body.name,22);
  if (faces.includes(body.avatar)) profile.avatar = body.avatar;
  if (colors.includes(body.color)) profile.color = body.color;
  if (shapes.includes(body.shape)) profile.shape = body.shape;
  if (frames.includes(body.frame) && profile.played >= frames.indexOf(body.frame) * 2) profile.frame = body.frame;
  if (celebrations.includes(body.celebration) && profile.wins >= celebrations.indexOf(body.celebration)) profile.celebration = body.celebration;
  if (body.accessory === '' || accessories.includes(body.accessory) && profile.played >= accessories.indexOf(body.accessory) + 1) profile.accessory = body.accessory;
}
export function guest(profile) {
  return { id:profile.id,photo:profile.photo ?? '',name:profile.name,avatar:profile.avatar,color:profile.color,accessory:profile.accessory,shape:profile.shape ?? shapes[0],frame:profile.frame ?? frames[0],celebration:profile.celebration ?? celebrations[0] };
}
export function returnProfile(profile, includeToken = false) {
  return { ...guest(profile),played:profile.played,wins:profile.wins,byGame:profile.byGame,recent:profile.recent,...(includeToken ? {token:profile.token} : {}) };
}
export function view(room,id) {
  const isHost = room.host === id;
  return {
    code:room.code,name:room.name,host:room.host,public:room.public,protected:Boolean(room.password),self:id,grace:room.grace, seq:room.seq,
    players:[...room.players.values()].map(item => ({ ...guest(item.profile),ready:item.ready,online:room.streams.has(item.profile.id),muted:item.muted })),
    roomScores:room.roomScores ?? room.tournament ?? {},
    roster:room.roster, muted:room.players.get(id)?.muted,
    selected:room.selected,mode:room.mode,settings: !room.game ? Object.fromEntries(Object.keys(games).map(key => {
      const cfg = { ...defaults(key), ...room.rules[key] };
      if (!isHost) delete cfg.customWords;
      return [key,cfg];
    })) : undefined,
    messages:!room.game ? room.chat : undefined,
    game:gameView(room,id), plan:room.plan, position:room.position,
  };
}
export function roomSettings(room,body) {
  rule(!room.game,'Los ajustes se cambian antes de jugar.');
  const name = body.name === undefined ? room.name : clean(body.name,38);
  const mode = ['individual','torneo','aleatorio','personalizado'].includes(body.mode) ? body.mode : room.mode;
  const selected = Array.isArray(body.selected) ? body.selected : room.selected;
  rule(selected.length > 0 && selected.length <= 18 && selected.every(key => Object.hasOwn(games,key)), 'Selecciona minijuegos válidos.');
  const rules = {};
  for (const key of Object.keys(games)) {
    const config = {};
    for (const field of gameSettings[key]) {
      const [,base,low,high] = settings[field];
      const input = body.rules?.[key]?.[field];
      if (typeof input !== typeof base) continue;
      if (typeof base === 'number' && Number.isInteger(input) && input >= low && input <= high) config[field] = input;
      if (typeof base === 'boolean') config[field] = input;
      if (typeof base === 'string' && Array.isArray(low) && low.includes(input)) config[field] = input;
      if (typeof base === 'string' && !low) config[field] = input ? clean(input,1600) : '';
    }
    rules[key] = { ...room.rules[key], ...config };
  }
  Object.assign(room,{ name,mode,selected,rules });
  if (Number.isInteger(body.grace) && body.grace >= 15 && body.grace <= 360) room.grace = body.grace;
  if (typeof body.public === 'boolean') room.public = body.public;
}
export function buildPlan(room) {
  const available = room.selected.filter(key => minimumPlayers(key,room.rules[key]) <= room.players.size && room.players.size <= maximumPlayers(key));
  rule(available.length,'Ningún juego seleccionado admite el número actual de jugadores.');
  if (room.mode === 'aleatorio') return shuffle([...new Set(available)]);
  if (room.mode === 'individual') {
    rule(available.includes(room.selected[0]),'El número de jugadores no encaja en el juego seleccionado.');
    return room.selected.slice(0,1);
  }
  rule(available.length === room.selected.length,'Algún minijuego necesita más jugadores.');
  return room.mode === 'torneo' ? [...new Set(available)] : available;
}

