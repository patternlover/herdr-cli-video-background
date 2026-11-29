import test from 'node:test';
import assert from 'node:assert/strict';
import { previewState } from '../scripts/render-preview.mjs';
import { reduce, render, rows } from '../lib/menu-model.mjs';
const key=(s,k)=>reduce(s,k).state;
const opened=()=>key(previewState('preset:nebula'),'enter');
const strip=s=>s.replace(/\x1b\[[0-9;]*m/g,'');
test('action bar uses a dim connector, quiet actions and accent/red padded pills',()=>{
  for(const index of [0,4]) {
    const s=opened();s.action.index=index;
    const out=render(s,{width:64,height:21});
    const lines=out.split('\n');const row=lines.findIndex(l=>strip(l).includes('▸ nebula'));
    assert.match(lines[row],/48;2;58;48;85;38;2;222;224;225mnebula/);
    const bar=lines[row+1];assert.match(strip(bar),/^    └ /);
    assert.match(bar,/38;2;126;136;142m.*└/);
    assert.match(bar,/38;2;157;165;169mRename/);
    assert.match(bar,index===0?/48;2;167;152;215;38;2;23;19;31m Play /:/48;2;224;138;138;38;2;23;19;31m Delete /);
    if(index===0)assert.match(bar,/38;2;224;138;138mDelete/);
    assert.doesNotMatch(strip(bar),/Edit URL|Move up|Move down/);
  }
});
test('delete confirmation replaces the single bar with Cancel selected',()=>{
  let s=opened();s.action.index=4;s=key(s,'enter');
  const out=render(s,{width:64,height:21});
  assert.match(strip(out),/└ Delete nebula\? +Cancel +Delete/);
  assert.match(out,/48;2;167;152;215;38;2;23;19;31m Cancel /);
  assert.doesNotMatch(strip(out),/Rename/);
  assert.equal(out.split('\n').length,21);
  assert.equal(key(s,'escape').action.index,4);
  assert.match(render(key(s,'right'),{width:64}),/48;2;224;138;138;38;2;23;19;31m Delete /);
});
test('all modes fit every width 36..64 with equal colored and plain geometry',()=>{
  for(let width=36;width<=64;width++)for(const name of ['nebula','a'.repeat(24),'長'.repeat(24)])for(const mode of ['actions','confirm','move'])for(let index=0;index<(mode==='actions'?5:2);index++) {
    let s=opened();s.cfg.presets[name]=s.cfg.presets.nebula;
    if(name!=='nebula')delete s.cfg.presets.nebula;
    s.action.name=name;s.cursor=rows(s).findIndex(r=>r.name===name);
    s.action.index=mode==='confirm'?4:mode==='move'?3:index;
    if(mode!=='actions')s=key(s,'enter');
    if(mode==='confirm')s.action.index=index;
    const plain=render(s,{width,height:21,color:false});
    assert.equal(strip(render(s,{width,height:21,color:true})),plain);
    for(const line of plain.split('\n').filter(Boolean))assert.equal([...line].length,width);
    const bar=plain.split('\n').find(l=>l.includes('└'));
    assert.ok(bar);assert.doesNotMatch(bar,/Dele…|Cance…/);
    if(mode!=='move')assert.match(bar,/Delete/);
    if(mode==='actions')assert.match(bar,width===36?/Name/:/(?:Rename|Name)/);
  }
});
test('action labels stay in fixed columns when the pill moves, including compact bars',()=>{
  for(let width=36;width<=64;width++)for(const view of ['actions','confirm']) {
    const s=previewState(view);const bars=[];
    for(let index=0;index<(view==='actions'?5:2);index++) {
      s.action.index=index;
      bars.push(render(s,{width,color:false}).split('\n').find(l=>l.includes('└')));
    }
    assert.equal(new Set(bars).size,1,`${view} at ${width}`);
  }
});
test('narrow confirmation removes spacing before truncating the preset name',()=>{
  const s=previewState('confirm');
  assert.match(render(s,{width:37,color:false}),/└Delete nebula\?/);
  assert.match(render(s,{width:36,color:false}),/└Delete nebu…\?/);
});
test('Move has an accent marker, short footer, one reserved bar row and scrolls with selection',()=>{
  let s=opened();s.action.index=3;s=key(s,'enter');s=key(s,'down');
  const plain=render(s,{width:64,height:21,color:false});
  assert.match(plain,/↕ nebula  ●/);assert.doesNotMatch(plain,/Rename/);
  assert.match(plain,/↑↓ move   ⏎ done   esc cancel/);
  assert.match(render(s),/38;2;167;152;215m↕ /);
  assert.equal(plain.split('\n').length,21);
});
