import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as preview from '../scripts/render-preview.mjs';
import { ansiToHtml, previewState } from '../scripts/render-preview.mjs';
import { render, rows } from '../lib/menu-model.mjs';

test('preview adds exactly one herdr-style rounded frame and title around real content', () => {
  assert.equal(typeof preview.popupFrame, 'function');
  const frame=preview.popupFrame(previewState(),{width:64,height:24});
  const plain=frame.replace(/\x1b\[[0-9;]*m/g,'');
  assert.equal((plain.match(/Video background/g)||[]).length,1);
  assert.equal((plain.match(/╭/g)||[]).length,1);
  assert.match(frame,/38;2;118;129;134/);assert.match(frame,/38;2;167;152;215/);
  for(const line of plain.split('\n'))assert.equal(line.length,66);
});
// Documentation preview verified 2026-11-29; no config or player I/O.
test('preview fixture covers LOOK and Play without touching configuration', () => {
  for (const id of ['blur', 'last']) {
    const state = previewState(id);
    assert.equal(rows(state)[state.cursor].id, id);
    assert.deepEqual(Object.keys(state.cfg.presets), ['nebula', 'grass', 'violet neon']);
    assert.equal(state.playing, true);
  }
});
test('preview fixtures exercise Play/Delete pills, confirmation and moving through the real reducer',()=>{
  for(const [view,index] of [['actions',0],['delete',4],['confirm',0],['move',3]]) {
    const s=previewState(view);assert.equal(s.action?.index,index,view);
    assert.equal(s.action.name,'nebula');assert.equal(s.action.confirm,view==='confirm');
    assert.equal(!!s.action.move,view==='move');
    if(view==='move')assert.equal(rows(s).filter(r=>r.name)[1].name,'nebula');
  }
});
test('ANSI preview escapes HTML data and preserves truecolor backgrounds across foreground changes', () => {
  const html = ansiToHtml('\x1b[48;2;58;48;85;38;2;222;224;225m<&>\x1b[38;2;167;152;215m▸\x1b[0mplain');
  assert.equal(html, '<span style="color:rgb(222,224,225);background-color:rgb(58,48,85)">&lt;&amp;&gt;</span><span style="color:rgb(167,152,215);background-color:rgb(58,48,85)">▸</span>plain');
  assert.equal(ansiToHtml('\x1b[1;38;2;157;165;169mVIDEO\x1b[0m'), '<span style="color:rgb(157,165,169);font-weight:700">VIDEO</span>');
});
test('every selected cell retains its background and other rows stay transparent', () => {
  for (const id of ['last', 'blur', 'brightness', 'preset:nebula']) {
    const output = render(previewState(id), { color: true });
    const selected = output.split('\n').find(line => line.includes('▸'));
    const fragments = [...selected.matchAll(/\x1b\[([0-9;]+)m([^\x1b]*)\x1b\[0m/g)];
    const interior = fragments;
    assert.equal(interior.reduce((sum, [, , text]) => sum + [...text].length, 0), 56);
    for (const [, code] of interior) assert.ok(code.includes('48;2;58;48;85'));
    for (const line of output.split('\n').filter(line => line !== selected)) assert.doesNotMatch(line, /48;2/);
  }
});
test('README mockup is the real 64-column NO_COLOR render', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const mockup = readme.match(/```text\n([\s\S]*?)\n```/)[1];
  const actual=render(previewState('actions'), { width: 64, color: false }).replace(/^\n+/, '').split('\n').map(line=>line.trimEnd()).join('\n');
  assert.equal(mockup, actual);
  assert.ok(readme.includes('![Menu](docs/menu.png)'));
});
