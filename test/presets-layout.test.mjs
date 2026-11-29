import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS } from '../lib/config.mjs';
import { initialState, reduce, render, rows } from '../lib/menu-model.mjs';
import { decodeKeys } from '../lib/keys.mjs';
const state = (n=3, index=0) => {
  const s = initialState({...DEFAULTS,last:'https://youtu.be/0',presets:Object.fromEntries(Array.from({length:n},(_,i)=>[`video${i}`,`https://youtu.be/${i}`]))},{playing:true});
  s.cursor = rows(s).findIndex(r=>r.name===`video${index}`); return s;
};
const edit = (s,k,text) => { const a=reduce(s,k).state; a.input.text=text; return reduce(a,'enter'); };
test('rename is prefilled, cancellable, trimmed, ordered and preserves playing labels by URL',()=>{
  const s=state(); const opened=reduce(s,'r').state;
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
  const s=state(); const opened=reduce(s,'u').state;
  assert.equal(opened.input?.text,'https://youtu.be/0');
  assert.equal(reduce(opened,'escape').state.cfg.presets.video0,s.cfg.presets.video0);
  const changed=edit(s,'u',' youtu.be/new ');
  assert.equal(changed.state.cfg.presets.video0,'https://youtu.be/new');
  assert.equal(changed.state.message,'URL saved. Press ⏎ to play');
  assert.deepEqual(changed.effects.map(e=>e.type),['save-config']);
  for(const url of ['ftp://bad','video1','not a URL']) {
    const bad=edit(s,'u',url); assert.ok(bad.state.input); assert.equal(bad.state.error,true);
  }
});
test('shift arrows decode separately and reorder follows cursor, saving only changes',()=>{
  assert.deepEqual(decodeKeys('\x1b[1;2B\x1b[1;2A'),['shift+down','shift+up']);
  for(const k of ['J','shift+down']) {
    const s=state(); const moved=reduce(s,k);
    assert.deepEqual(Object.keys(moved.state.cfg.presets),['video1','video0','video2']);
    assert.equal(rows(moved.state)[moved.state.cursor].name,'video0');
    assert.equal(moved.effects[0].type,'save-config');
  }
  for(const k of ['K','shift+up']) assert.deepEqual(Object.keys(reduce(state(3,1),k).state.cfg.presets),['video1','video0','video2']);
  assert.deepEqual(reduce(state(),'K').effects,[]);
  assert.deepEqual(reduce(state(3,2),'J').effects,[]);
});
test('preset footer fits 40..60 columns with accented keys and dim labels',()=>{
  for(let width=40;width<=60;width++) {
    const out=render(state(),{width,color:false}); const footer=out.split('\n').at(-2);
    for(const key of ['⏎','r','u','d','J/K','esc']) assert.ok(footer.includes(key),footer);
    assert.equal([...footer].length,width);
    if(width===60) assert.match(footer,/⏎ play   r rename   u url   d delete   J\/K move   esc/);
    const color=render(state(),{width,color:true});
    assert.match(color,/\x1b\[38;2;167;152;215mr\x1b\[0m/);
    assert.match(color,width<42 ? /\x1b\[38;2;126;136;142m name/ : /\x1b\[38;2;126;136;142m rename/);
  }
});
test('popup height and render share row accounting for 0..30 presets',async()=>{
  const {menuHeight}=await import('../lib/layout.mjs');
  assert.equal(menuHeight(0),26); assert.equal(menuHeight(12),33); assert.equal(menuHeight(30),40);
  for(let n=0;n<=30;n++) {
    const h=menuHeight(n); const out=render(state(n),{width:70,height:h-2,color:false});
    assert.ok(out.split('\n').length<=h-2);
    if(n+21<=40) for(let i=0;i<n;i++) assert.match(out,new RegExp(`video${i} +[●│]`));
    assert.match(out,/VIDEO/); assert.match(out,/LOOK/); assert.match(out,/Frame rate/);
  }
});
test('only presets scroll; selected preset is visible at top, middle, bottom, after reorder/delete',()=>{
  for(const index of [0,6,11]) {
    let s=state(12,index);
    for(const action of [null,'J','delete']) {
      if(action==='J') s=reduce(s,'J').state;
      if(action==='delete') s=reduce(reduce(s,'d').state,'y').state;
      const out=render(s,{width:70,height:24,color:false});
      assert.equal(out.split('\n').length,24);
      for(const fixed of ['VIDEO','Play last video','Play YouTube','Stop','PRESETS','Save current','LOOK','Quality','Blur','Brightness','Frame rate']) assert.ok(out.includes(fixed),fixed);
      const row=rows(s)[s.cursor]; assert.match(out,new RegExp(`▸ ${row.name}`));
      if(index===0) assert.match(out,/↓ \d+ more/); else assert.match(out,/↑ \d+ more/);
      for(const line of out.split('\n')) assert.equal([...line].length,65);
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
  const editing=reduce(s,'u').state;
  assert.match(render(editing,{width:40,color:false}),/YouTube URL: .*ending/);
  assert.equal(reduce(editing,'Z').state.input.text,s.cfg.presets.video0+'Z');
});
