import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../lib/config.mjs';
import { initialState, reduce, render, rows } from '../lib/menu-model.mjs';
import { decodeKeys } from '../lib/keys.mjs';
const state = (n=3, index=0) => {
  const s = initialState({...DEFAULTS,last:'https://youtu.be/0',presets:Object.fromEntries(Array.from({length:n},(_,i)=>[`video${i}`,`https://youtu.be/${i}`]))},{playing:true});
  s.cursor = rows(s).findIndex(r=>r.name===`video${index}`); return s;
};
const open = (s,k) => {
  s=reduce(s,'enter').state;
  const target={r:1,u:2,J:3,K:3,d:4}[k];
  for(let i=0;i<target;i++) s=reduce(s,'right').state;
  s=reduce(s,'enter').state;
  if(k==='J' || k==='K') s=reduce(reduce(s,k==='J'?'down':'up').state,'enter').state;
  return s;
};
const edit = (s,k,text) => { const a=open(s,k); a.input.text=text; return reduce(a,'enter'); };
test('rename is prefilled, cancellable, trimmed, ordered and preserves playing labels by URL',()=>{
  const s=state(); const opened=open(s,'r');
  assert.equal(opened.input?.text,'video0');
  assert.equal(reduce(opened,'escape').state.input,null);
  const {state:a,effects}=edit(s,'r','  Nebula  ');
  assert.deepEqual(Object.keys(a.cfg.presets),['Nebula','video1','video2']);
  assert.equal(rows(a)[a.cursor].name,'Nebula');
  assert.equal(effects[0].type,'save-config');
  const out=render(a,{color:false});
  assert.match(out,/Nebula  ●/); assert.match(out,/Play last video +Nebula/);
  assert.match(out,/Playing Nebula/);
});
for(const text of ['', '   ', 'x'.repeat(25),'VIDEO1']) test(`rename rejects ${JSON.stringify(text)} without closing input`,()=>{
  const {state:s,effects}=edit(state(),'r',text);
  assert.ok(s.input); assert.equal(s.error,true); assert.ok(s.message); assert.deepEqual(effects,[]);
  assert.match(render(s,{color:false}),/Preset name:/);
  assert.ok(render(s,{color:false}).includes(s.message));
});
test('unchanged and case-only rename accepted; error clears on successful retry',()=>{
  for(const text of ['video0','VIDEO0']) assert.equal(edit(state(),'r',text).state.input,null);
  const legacy=state(); legacy.cfg.presets.VIDEO0='https://youtu.be/other';
  assert.equal(edit(legacy,'r','video0').state.input,null);
  let s=edit(state(),'r','VIDEO1').state; s.input.text='new'; s=reduce(s,'enter').state;
  assert.equal(s.error,false); assert.equal(s.input,null);
});
test('preset URL edit normalizes, validates, cancels and never restarts playback',()=>{
  const s=state(); const opened=open(s,'u');
  assert.equal(opened.input?.text,'https://youtu.be/0');
  assert.equal(reduce(opened,'escape').state.cfg.presets.video0,s.cfg.presets.video0);
  const changed=edit(s,'u',' youtu.be/new ');
  assert.equal(changed.state.cfg.presets.video0,'https://youtu.be/new');
  assert.equal(changed.state.message,'URL saved. Choose Play to start');
  assert.deepEqual(changed.effects.map(e=>e.type),['save-config']);
  for(const url of ['ftp://bad','video1','not a URL']) {
    const bad=edit(s,'u',url); assert.ok(bad.state.input); assert.equal(bad.state.error,true);
  }
});
test('action reorder follows cursor and modified arrows are ignored',()=>{
  assert.deepEqual(decodeKeys('\x1b[1;2B\x1b[1;2A'),[]);
  const moved=open(state(),'J');
  assert.deepEqual(moved.cfg.presetOrder,['video1','video0','video2']);
  assert.equal(rows(moved)[moved.cursor].name,'video0');
  assert.deepEqual(open(state(3,1),'K').cfg.presetOrder,['video1','video0','video2']);
});
test('preset footer uses the same accented keys as all other rows',()=>{
  const out=render(state(),{width:64,color:false});
  assert.match(out.split('\n').at(-1),/↑↓ move   ←→ change   ⏎ select   esc close/);
  assert.match(render(state(),{width:64,color:true}),/\x1b\[38;2;167;152;215m↑↓\x1b\[0m/);
});
test('popup height and render share row accounting for 0..30 presets',async()=>{
  const {menuHeight}=await import('../lib/layout.mjs');
  assert.equal(menuHeight(0),26); assert.equal(menuHeight(12),32); assert.equal(menuHeight(30),40);
  for(let n=0;n<=30;n++) {
    const h=menuHeight(n); const out=render(state(n),{width:70,height:h-2,color:false});
    assert.ok(out.split('\n').length<=h-2);
    if(n+20<=40) for(let i=0;i<n;i++) assert.match(out,new RegExp(`video${i} +`));
    assert.match(out,/VIDEO/); assert.match(out,/LOOK/); assert.match(out,/Frame rate/);
  }
});
test('only presets scroll; selected preset is visible at top, middle, bottom, after reorder/delete',()=>{
  for(const index of [0,6,11]) {
    let s=state(12,index);
    for(const action of [null,'J','delete']) {
      if(action==='J' && index<11) { s=open(s,'J'); s=reduce(s,'escape').state; }
      if(action==='delete') { s=open(s,'d'); s=reduce(reduce(s,'right').state,'enter').state; }
      const out=render(s,{width:70,height:24,color:false});
      assert.ok(out.split('\n').length<=24);
      for(const fixed of ['VIDEO','Play last video','Play YouTube','Stop','PRESETS','Save current','LOOK','Quality','Blur','Brightness','Frame rate']) assert.ok(out.includes(fixed),fixed);
      const row=rows(s)[s.cursor]; assert.match(out,new RegExp(`▸ ${row.name}`));
      if(index===0) assert.match(out,/↓ \d+ more/); else assert.match(out,/↑ \d+ more/);
      for(const line of out.split('\n')) if(line) assert.equal([...line].length,67);
    }
  }
});

test('short windows never overflow and keep the selected preset visible',()=>{
  for(let height=20;height<=40;height++) for(const index of [0,6,11]) {
    const s=state(12,index); const out=render(s,{width:60,height,color:false});
    assert.ok(out.split('\n').length<=height,`height ${height}`);
    assert.match(out,new RegExp(`▸ video${index}`));
  }
});

test('prefilled long URL editor keeps the text end visible',()=>{
  const s=state(); s.cfg.presets.video0='https://example.com/'+ 'x'.repeat(100)+'/ending';
  const editing=open(s,'u');
  assert.match(render(editing,{width:40,color:false}),/YouTube URL: .*ending/);
  assert.equal(reduce(editing,'Z').state.input.text,s.cfg.presets.video0+'Z');
});
