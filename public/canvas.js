const WIDTH = 800;
const HEIGHT = 500;

function flood(ctx, point, hex) {
  const x = Math.min(WIDTH - 1, Math.floor(point[0] * WIDTH));
  const y = Math.min(HEIGHT - 1, Math.floor(point[1] * HEIGHT));
  const image = ctx.getImageData(0,0,WIDTH,HEIGHT);
  const bytes = image.data;
  const start = (y * WIDTH + x) * 4;
  const [r,g,b] = [1,3,5].map(index => parseInt(hex.slice(index,index + 2),16));
  const sr = bytes[start], sg = bytes[start + 1], sb = bytes[start + 2];
  if (sr === r && sg === g && sb === b) return;
  const pending = new Int32Array(WIDTH * HEIGHT);
  let length = 0;
  let index = 0;
  function add(pixel) {
    const off = pixel * 4;
    if (bytes[off] !== sr || bytes[off + 1] !== sg || bytes[off + 2] !== sb) return;
    bytes[off] = r;
    bytes[off + 1] = g;
    bytes[off + 2] = b;
    pending[length++] = pixel;
  }
  add(y * WIDTH + x);
  while (index < length) {
    const pixel = pending[index++];
    if (pixel % WIDTH > 0) add(pixel - 1);
    if (pixel % WIDTH < WIDTH - 1) add(pixel + 1);
    if (pixel >= WIDTH) add(pixel - WIDTH);
    if (pixel < WIDTH * (HEIGHT - 1)) add(pixel + WIDTH);
  }
  ctx.putImageData(image,0,0);
}

function ink(ctx,entry) {
  if (entry.type === 'clear') {
    ctx.fillStyle = '#ffffff';
    return ctx.fillRect(0,0,WIDTH,HEIGHT);
  }
  if (entry.type === 'fill') return flood(ctx,entry.points[0],entry.color);
  if (!entry.points.length) return;
  ctx.lineWidth = entry.size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = ctx.fillStyle = entry.type === 'eraser' ? '#ffffff' : entry.color;
  ctx.beginPath();
  const [[x,y]] = entry.points;
  if (entry.points.length === 1) {
    ctx.arc(x * WIDTH,y * HEIGHT,entry.size / 2,0,Math.PI * 2);
    ctx.fill();
  } else {
    ctx.moveTo(x * WIDTH,y * HEIGHT);
    for (const [px,py] of entry.points.slice(1)) ctx.lineTo(px * WIDTH,py * HEIGHT);
    ctx.stroke();
  }
}

export function makeBoard(drawing, send, advanced, phase, afterStroke) {
  const root = document.createElement('div');
  root.className = 'canvas-wrap';
  const save = document.createElement('canvas');
  const overlay = document.createElement('canvas');
  for (const canvas of [save,overlay]) {
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
  }
  save.setAttribute('aria-label','Lienzo compartido');
  overlay.setAttribute('aria-hidden','true');
  const stack = document.createElement('div');
  stack.className = 'canvas-stack';
  stack.append(save,overlay);
  root.append(stack);
  const ctx = save.getContext('2d',{ alpha:false,willReadFrequently:true });
  const preview = overlay.getContext('2d');
  let commands = [];
  let cursor = 0;
  let tool = 'stroke';
  let color = '#29193f';
  let size = 6;
  let held = false;
  let group = 0;
  let pending = [];
  let last = null;
  let interval;
  let nextId = Date.now() * 1000;
  let queue = [];
  let inFlight = [];
  let sending = false;
  let closed = false;
  let confirmed = { commands:[],cursor:0 };
  const failed = new Set();
  function apply(model, action) {
    if (action.tool === 'undo' && model.cursor > 0) {
      const group = model.commands[--model.cursor]?.group;
      while (group != null && model.commands[model.cursor - 1]?.group === group) model.cursor--;
    } else if (action.tool === 'redo' && model.cursor < model.commands.length) {
      const group = model.commands[model.cursor++]?.group;
      while (group != null && model.commands[model.cursor]?.group === group) model.cursor++;
    } else if (!['undo','redo'].includes(action.tool)) {
      model.commands.splice(model.cursor++,Infinity,{ ...action,type:action.tool,group:action.tool === 'clear' ? null : action.group });
    }
  }
  function reset() {
    ink(ctx,{type:'clear'});
    for (const entry of commands.slice(0,cursor)) ink(ctx,entry);
  }
  function reconcile() {
    const model = { commands:[...confirmed.commands],cursor:confirmed.cursor };
    for (const action of [...inFlight,...queue]) if (!failed.has(action.op) && action.op > (confirmed.op ?? 0)) apply(model,action);
    commands = model.commands;
    cursor = model.cursor;
    reset();
  }
  async function transmit() {
    if (sending || closed || !queue.length) return;
    sending = true;
    inFlight = queue.splice(0,8);
    const packet = { type:'draw',phase,ops:inFlight };
    let response = await send(packet);
    if (!response && !closed) {
      await new Promise(resolve => setTimeout(resolve,200));
      if (!closed) response = await send(packet);
    }
    if (response?.drawState) for (const data of response.drawState) sync(data);
    else if (!response) {
      for (const op of inFlight) failed.add(op.op);
      inFlight = [];
      reconcile();
    }
    inFlight = [];
    sending = false;
    transmit();
  }
  const outgoing = body => {
    const action = { color,size,group,op:++nextId,...body };
    queue.push(action);
    const model = { commands,cursor };
    apply(model,action);
    cursor = model.cursor;
    if (['undo','redo'].includes(action.tool)) reset();
    else ink(ctx,{...action,type:action.tool});
    transmit();
  };
  function sync(data) {
    if (data.phase !== phase || data.commands && (data.op ?? 0) < (confirmed.op ?? 0)) return;
    if (data.op && data.op <= (confirmed.op ?? 0) && !data.commands) return;
    if (data.commands) confirmed.commands = data.commands;
    else if (data.entry) confirmed.commands.splice(data.cursor - 1,Infinity,data.entry);
    confirmed.cursor = data.cursor;
    confirmed.op = data.op ?? confirmed.op;
    if (!drawing) {
      commands = [...confirmed.commands];
      cursor = confirmed.cursor;
      if (data.entry) ink(ctx,data.entry); else reset();
    } else if (data.commands || failed.delete(data.op)) reconcile();
  }
  reset();
  if (drawing) {
    const bar = document.createElement('div');
    bar.className = 'tools';
    bar.innerHTML = '<button type="button" class="chip active" data-tool="stroke" title="Lápiz">Lápiz</button><button type="button" class="chip" data-tool="eraser">Goma</button>'
      + (advanced ? '<button type="button" class="chip" data-tool="brush">Pincel</button><button type="button" class="chip" data-tool="fill">Rellenar</button>' : '')
      + '<div class="palette" aria-label="Colores rápidos"></div><label class="picker">Color <input type="color" value="#29193f" aria-label="Color del trazo"></label><label class="picker">Grosor <input type="range" min="1" max="64" value="6" aria-label="Grosor del trazo"></label>'
      + (advanced ? '<button type="button" class="chip" data-tool="undo">Deshacer</button><button type="button" class="chip" data-tool="redo">Rehacer</button><button type="button" class="chip" data-tool="clear">Limpiar</button>' : '');
    for (const shade of ['#29193f','#ff4e7a','#ffc935','#4ccf76','#418bff','#9d65fb','#ffffff']) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch';
      button.style.setProperty('--swatch',shade);
      button.title = shade;
      button.setAttribute('aria-label','Color ' + shade);
      button.onclick = () => { color = shade; bar.querySelector('[type=color]').value = shade; };
      bar.querySelector('.palette').append(button);
    }
    bar.addEventListener('click',event => {
      const key = event.target.dataset.tool;
      if (!key) return;
      if (['undo','redo','clear'].includes(key)) return outgoing({ tool:key,points:[] });
      tool = key;
      for (const button of bar.querySelectorAll('[data-tool]')) button.classList.toggle('active',button === event.target);
    });
    bar.addEventListener('input',event => {
      if (event.target.type === 'color') color = event.target.value;
      if (event.target.type === 'range') size = Number(event.target.value);
    });
    root.prepend(bar);
    overlay.classList.add('drawable');
    function point(event) {
      const box = overlay.getBoundingClientRect();
      return [
        Math.min(1,Math.max(0,(event.clientX - box.left) / box.width)),
        Math.min(1,Math.max(0,(event.clientY - box.top) / box.height)),
      ];
    }
    function flush() {
      if (!pending.length) return;
      const points = last ? [last,...pending] : pending;
      last = points.at(-1);
      const effectiveSize = tool === 'brush' ? Math.min(64,size * 3) : size;
      outgoing({ tool:tool === 'brush' ? 'stroke' : tool,points,size:effectiveSize });
      pending = [];
      preview.clearRect(0,0,WIDTH,HEIGHT);
    }
    overlay.onpointerdown = event => {
      if (!event.isPrimary || event.button > 0) return;
      event.preventDefault();
      overlay.setPointerCapture(event.pointerId);
      const p = point(event);
      group = Date.now();
      if (tool === 'fill') return outgoing({ tool,points:[p] });
      held = true;
      ink(preview,{type:tool,color,size:tool === 'brush' ? Math.min(64,size * 3) : size,points:[p]});
      pending = [p];
      last = null;
      interval = setInterval(flush,42);
    };
    overlay.onpointermove = event => {
      if (!held || !event.isPrimary) return;
      event.preventDefault();
      const p = point(event);
      ink(preview,{ type:tool,color,size:tool === 'brush' ? Math.min(64,size * 3) : size,points:[pending.at(-1) ?? last ?? p,p] });
      pending.push(p);
      if (pending.length >= 100) flush();
    };
    const up = () => {
      if (!held) return;
      held = false;
      clearInterval(interval);
      flush();
      preview.clearRect(0,0,WIDTH,HEIGHT);
      afterStroke();
    };
    overlay.onpointerup = up;
    overlay.onpointercancel = up;
    overlay.onlostpointercapture = up;
  }
  return {
    root,
    sync,
    holding() { return held; },
    close() { closed = true; clearInterval(interval); },
  };
}
