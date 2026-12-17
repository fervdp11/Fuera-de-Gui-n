import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeBoard } from '../public/canvas.js';

test('El lápiz y limpiar pintan localmente con la confirmación de red pendiente', async () => {
  const events = [];
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.classList = { add() {}, toggle() {} };
      this.style = { setProperty() {} };
      this.ctx = {
        beginPath() {}, moveTo() {}, lineTo() {}, arc() {},
        fill:()=>events.push([this,'dot']),stroke:()=>events.push([this,'line']),
        fillRect:()=>events.push([this,'clear']),clearRect:()=>events.push([this,'remove-preview']),
      };
    }
    getContext() { return this.ctx; }
    append(...children) { this.children.push(...children); }
    prepend(child) { this.children.unshift(child); }
    setAttribute() {}
    setPointerCapture() {}
    getBoundingClientRect() { return { left:0,top:0,width:400,height:250 }; }
    addEventListener(name,fn) { this['on'+name] = fn; }
    querySelector() { return this; }
    querySelectorAll() { return []; }
  }
  globalThis.document = { createElement:tag=>new Element(tag) };
  const requests = [];
  const replies = [];
  const board = makeBoard(true,packet => {
    requests.push(packet);
    return new Promise(resolve=>replies.push(resolve));
  },true,46,()=>{});
  const [tools,stack] = board.root.children;
  const [saved,overlay] = stack.children;
  const point = (x,y) => ({isPrimary:true,button:0,pointerId:1,clientX:x,clientY:y,preventDefault(){}});
  overlay.onpointerdown(point(30,40));
  overlay.onpointermove(point(100,110));
  assert.ok(events.some(([el,action])=>el===overlay && action==='line'));
  overlay.onpointerup();
  assert.ok(events.some(([el,action])=>el===saved && action==='line'));
  assert.equal(requests.length,1);
  tools.onclick({target:{dataset:{tool:'clear'}}});
  assert.equal(events.at(-1)[1],'clear');
  assert.equal(requests.length,1);

  await new Promise(resolve=>setTimeout(resolve,170));
  const [stroke] = requests[0].ops;
  replies[0]({drawState:[{phase:46,cursor:1,op:stroke.op,entry:{ ...stroke,type:'stroke' }}]});
  await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(requests.length,2);
  assert.equal(requests[1].ops[0].tool,'clear');
  replies[1]({drawState:[{phase:46,cursor:2,op:requests[1].ops[0].op,entry:{type:'clear'}}]});
  board.close();
  delete globalThis.document;
});
