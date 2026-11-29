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
test('five actions clamp at Play and Delete, with Move available at either edge',()=>{
  for(const id of ['preset:p0','preset:p4']) {
    let s=key(at(id),'enter');s=key(s,'left');assert.equal(s.action.index,0);
    for(let i=1;i<=4;i++) {s=key(s,'right');assert.equal(s.action.index,i);}
    assert.equal(key(s,'right').action.index,4);
  }
});
test('Move previews live, clamps at edges, saves only on Enter and follows the preset',()=>{
  const original=at();let s=action(original,3);assert.ok(s.action.move);
  const snapshot=structuredClone(s);
  assert.deepEqual(reduce(s,'up').effects,[]);
  const moved=reduce(s,'down');assert.deepEqual(s,snapshot);s=moved.state;
  assert.deepEqual(moved.effects,[]);assert.deepEqual(original.cfg,s.cfg);
  assert.deepEqual(rows(s).filter(r=>r.name).map(r=>r.name),['p1','p0','p2','p3','p4']);
  assert.equal(rows(s)[s.cursor].name,'p0');
  for(const k of ['left','right','q','shift+down']) assert.deepEqual(reduce(s,k),{state:s,effects:[]});
  for(let i=0;i<6;i++)s=key(s,'down');
  assert.equal(rows(s).filter(r=>r.name).at(-1).name,'p0');
  const done=reduce(s,'enter');assert.equal(done.state.action.move,undefined);
  assert.deepEqual(done.state.cfg.presetOrder,['p1','p2','p3','p4','p0']);
  assert.equal(done.effects.length,1);assert.equal(done.effects[0].type,'save-config');
  assert.equal(rows(done.state)[done.state.cursor].name,'p0');
});
test('Escape restores the original order and selection without saving or closing',()=>{
  const original=at('preset:p2');let s=action(original,3);
  s=key(key(key(s,'up'),'up'),'down');
  const cancelled=reduce(s,'escape');assert.deepEqual(cancelled.effects,[]);
  assert.deepEqual(cancelled.state.cfg,original.cfg);
  assert.equal(rows(cancelled.state)[cancelled.state.cursor].name,'p2');
  assert.equal(cancelled.state.action.index,3);assert.equal(cancelled.state.action.move,undefined);
});
test('single-preset move is safe and Enter without a change does not save',()=>{
  let s=action(at('preset:p0',1),3);
  s=key(key(s,'up'),'down');assert.deepEqual(reduce(s,'enter').effects,[]);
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
    assert.match(lines[row+1],/Play +(?:Rename|Name)/);assert.match(lines[row+1],/Delete/);
    assert.ok(lines.every(l=>l.length<=width));
    const color=render(s,{width,height,color:true});assert.match(color,/48;2;167;152;215;38;2;23;19;31m Play /);
  }
});
test('Move keeps the selected preset and its single detail row visible while scrolling',()=>{
  for(const width of [36,64])for(const height of [14,20,24,38]) {
    let s=action(at('preset:p0',30),3);
    for(let i=0;i<30;i++) {
      const lines=render(s,{width,height,color:false}).split('\n');
      assert.ok(lines.length<=height);
      const selected=lines.findIndex(l=>l.includes('↕ p0 '));assert.ok(selected>=0);
      assert.match(lines[selected+1],new RegExp(`└ Position ${i+1} of 30`));
      assert.ok(lines.filter(Boolean).every(l=>l.length===width));
      s=key(s,'down');
    }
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
