import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ansiToHtml, previewState } from '../scripts/render-preview.mjs';
import { render, rows } from '../lib/menu-model.mjs';

// Documentation preview verified 2026-11-29; no config or player I/O.
test('preview fixture covers LOOK and Play without touching configuration', () => {
  for (const id of ['blur', 'last']) {
    const state = previewState(id);
    assert.equal(rows(state)[state.cursor].id, id);
    assert.deepEqual(Object.keys(state.cfg.presets), ['nebula', 'grass']);
    assert.equal(state.playing, true);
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
    const interior = fragments.filter(([, , text]) => text !== '│');
    assert.equal(interior.reduce((sum, [, , text]) => sum + [...text].length, 0), 58);
    for (const [, code] of interior) assert.ok(code.includes('48;2;58;48;85'));
    for (const line of output.split('\n').filter(line => line !== selected)) assert.doesNotMatch(line, /48;2/);
  }
});
test('README mockup is the real 60-column NO_COLOR render', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const mockup = readme.match(/```text\n([\s\S]*?)\n```/)[1];
  assert.equal(mockup, render(previewState(), { width: 60, color: false }).replace(/^\n+/, ''));
  assert.ok(readme.includes('![Menu](docs/menu.png)'));
});
