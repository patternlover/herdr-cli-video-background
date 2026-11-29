import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, CHOICES } from '../lib/config.mjs';
import { initialState, rows, reduce, render } from '../lib/menu-model.mjs';
const at = (id='preset:p0', n=5) => {
  const s=initialState({...DEFAULTS,last:'https://youtu.be/0',presets:Object.fromEntries(Array.from({length:n},(_,i)=>[`p${i}`,`https://youtu.be/${i}`]))});
  s.cursor=rows(s).findIndex(r=>r.id===id); return s;
};
const key=(s,k)=>reduce(s,k).state;
export const action=(s,index)=>{s=key(s,'enter');for(let i=0;i<index;i++)s=key(s,'right');return key(s,'enter');};
test('single frame content starts with status, has padding and caps at 64',()=>{
  for(const width of [36,64,68,100]) {
    const out=render(at(),{width,height:24,color:false});
    assert.doesNotMatch(out,/[╭╰│]|Video background/);
    assert.match(out.split('\n').find(Boolean),/^ +○ Stopped/);
    for(const line of out.split('\n').filter(Boolean)) assert.equal([...line].length,Math.min(width,64)+Math.max(0,Math.floor((width-64)/2)));
  }
});
test('removed shortcuts have no effects or state changes',()=>{
  for(const id of ['preset:p0','blur'])for(const k of ['j','k','h','l','J','K','shift+up','shift+down','r','u','d','1','9','s','q']) {
    const s=at(id); const r=reduce(s,k); assert.deepEqual(r.state,s,k);assert.deepEqual(r.effects,[],k);
  }
});
test('LOOK clamps and Enter is inert, with no redundant restart at limits',()=>{
  for(const [id,c] of Object.entries(CHOICES)) {
    const s=at(id);s.cfg[c.key]=c.values[0];assert.deepEqual(reduce(s,'left').effects,[]);
    assert.equal(key(s,'left').cfg[c.key],c.values[0]);assert.deepEqual(reduce(s,'enter').effects,[]);
    s.cfg[c.key]=c.values.at(-1);assert.equal(key(s,'right').cfg[c.key],c.values.at(-1));
  }
});
test('preset Enter opens Play, second Enter plays, Escape backs out',()=>{
  const s=at();const opened=key(s,'enter');assert.equal(opened.action.name,'p0');assert.equal(opened.action.index,0);
  assert.deepEqual(reduce(opened,'enter').effects,[{type:'play',input:'p0'}]);
  assert.equal(key(opened,'escape').action,null);assert.deepEqual(reduce(opened,'up').state,opened);
});
test('actions skip disabled edges and move follows preset with bar open',()=>{
  let s=key(at(),'enter');for(let i=0;i<3;i++)s=key(s,'right');assert.equal(s.action.index,4);
  s=key(s,'enter');assert.equal(rows(s)[s.cursor].name,'p0');assert.equal(s.cfg.presetOrder[1],'p0');assert.equal(s.action.index,4);
  s=key(s,'left');assert.equal(s.action.index,3);s=key(s,'enter');assert.equal(s.cfg.presetOrder[0],'p0');assert.equal(s.action.index,4);
  let last=key(at('preset:p4'),'enter');for(let i=0;i<4;i++)last=key(last,'right');assert.equal(last.action.index,5);
});
test('rename and URL inputs are prefilled, validation retained, Escape returns to bar',()=>{
  for(const [index,kind,text] of [[1,'rename','p0'],[2,'preset-url','https://youtu.be/0']]) {
    let s=action(at(),index);assert.equal(s.input.kind,kind);assert.equal(s.input.text,text);
    assert.ok(key(s,'escape').action);s.input.text='';s=key(s,'enter');assert.equal(s.error,true);assert.ok(s.input);
  }
  let s=action(at(),1);s.input.text='new';s=key(s,'enter');assert.equal(s.action.name,'new');assert.equal(rows(s)[s.cursor].name,'new');
});
test('delete chooses Cancel first, arrows choose Delete, Enter deletes',()=>{
  const s=action(at(),4);assert.equal(s.action.confirm,true);assert.equal(s.action.index,0);
  assert.ok(key(s,'enter').cfg.presets.p0);assert.equal(key(s,'escape').action.confirm,false);
  const result=reduce(key(s,'right'),'enter');assert.equal(result.state.cfg.presets.p0,undefined);assert.equal(result.state.action,null);assert.equal(result.effects[0].type,'save-config');
});
test('action bars fit 36 and 64 columns and stay directly below selected preset while scrolling',()=>{
  for(const width of [36,64])for(const height of [14,20,24,38])for(const index of [0,10,19]) {
    const s=key(at(`preset:p${index}`,20),'enter');const lines=render(s,{width,height,color:false}).split('\n');
    assert.ok(lines.length<=height);const row=lines.findIndex(l=>l.includes(`▸ p${index} `));assert.ok(row>=0);
    assert.match(lines[row+1],/Play +Rename/);assert.match(lines[row+1],/Delete/);
    assert.ok(lines.every(l=>l.length<=width));
    const color=render(s,{width,height,color:true});assert.match(color,/48;2;58;48;85;38;2;167;152;215mPlay/);
  }
});
test('concurrently removed preset cancels both its editor and action bar',()=>{
  const s=action(at(),1);delete s.cfg.presets.p0;
  const result=reduce(s,'enter');assert.equal(result.state.input,null);assert.equal(result.state.action,null);
  assert.equal(result.state.message,'Preset no longer exists');assert.deepEqual(result.effects,[]);
});
test('footer is identical on every row and submode only changes close to back',()=>{
  const footer=s=>render(s,{width:64,height:24,color:false}).split('\n').at(-1).trim();
  for(const id of ['last','blur','preset:p0'])assert.equal(footer(at(id)),'↑↓ move   ←→ change   ⏎ select   esc close');
  assert.equal(footer(key(at(),'enter')),'↑↓ move   ←→ change   ⏎ select   esc back');
});
