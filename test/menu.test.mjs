import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decodeKeys, createDecoder } from '../lib/keys.mjs';
import { initialState, reduce, render, rows } from '../lib/menu-model.mjs';
import { DEFAULTS, loadConfig, configFile } from '../lib/config.mjs';
const cfg = () => ({ ...DEFAULTS, presets: { nebula: 'https://youtu.be/nebula', grass: 'https://youtu.be/grass' }, last: 'https://youtu.be/nebula' });
const at = (id, playing = false) => { const s = initialState(cfg(), { playing }); s.cursor = rows(s).findIndex(r => r.id === id); return s; };
const key = (s, k) => reduce(s, k).state;
test('decode arrows, letters, escape, paste and control keys', () => {
  assert.deepEqual(decodeKeys('\x1b[A\x1b[B\x1b[C\x1b[Djk'), ['up','down','right','left','j','k']);
  assert.deepEqual(decodeKeys('\x1b'), ['escape']);
  assert.deepEqual(decodeKeys('hello world'), [...'hello world']);
  assert.deepEqual(decodeKeys('\x1b[200~https://youtu.be/x\x1b[201~'), [...'https://youtu.be/x']);
  assert.deepEqual(decodeKeys('\x7f\r\x03'), ['backspace','enter','ctrl+c']);
  assert.deepEqual(decodeKeys('\x1b[99~'), []);
});
test('stream decoder buffers fragmented escape sequences and lone escape', () => {
  const d = createDecoder();
  assert.deepEqual(d.feed('\x1b'), []);
  assert.deepEqual(d.feed('[A'), ['up']);
  assert.deepEqual(d.feed('\x1b'), []);
  assert.deepEqual(d.flush(), ['escape']);
});
test('cursor skips disabled rows and wraps', () => {
  let s = initialState({ ...DEFAULTS, presets: {} }, {});
  assert.equal(rows(s)[s.cursor].id, 'url');
  s = key(s, 'up'); assert.equal(rows(s)[s.cursor].id, 'fps');
  s = key(s, 'j'); assert.equal(rows(s)[s.cursor].id, 'url');
  s = key(s, 'k'); assert.equal(rows(s)[s.cursor].id, 'fps');
});
for (const [id, field, first, last] of [['quality','width',1280,3840],['blur','blur',0,8],['brightness','target',0.05,0.2],['fps','fps',24,60]]) {
  test(`${id} steps both ways and wraps`, () => {
    let s = at(id); s.cfg[field] = first;
    s = key(s, 'left'); assert.equal(s.cfg[field], last);
    s = key(s, 'right'); assert.equal(s.cfg[field], first);
    assert.notEqual(key(s, 'enter').cfg[field], first);
  });
}
test('LOOK saves immediately and requests debounce only when playing', () => {
  for (const playing of [false,true]) {
    const result = reduce(at('blur', playing), 'l');
    assert.equal(result.effects[0].type, 'save-config');
    assert.equal(result.effects.some(e => e.type === 'restart-debounced'), playing);
  }
  assert.equal(reduce(at('stop', true), 'enter').effects.some(e => e.type === 'restart-debounced'), false);
});
test('delete confirmation accepts y, cancels n', () => {
  const s = key(at('preset:nebula'), 'd');
  assert.equal(s.input.kind, 'delete');
  assert.ok(key(s, 'n').cfg.presets.nebula);
  const result = reduce(s, 'y');
  assert.equal(result.state.cfg.presets.nebula, undefined);
  assert.equal(result.effects[0].type, 'save-config');
});
test('inline URL editing, paste, backspace, escape, enter and q', () => {
  let s = key(at('url'), 'enter');
  for (const k of decodeKeys('https://youtu.be/xq')) s = key(s, k);
  assert.equal(s.input.text, 'https://youtu.be/xq');
  s = key(s, 'backspace');
  assert.deepEqual(reduce(s, 'enter').effects, [{ type: 'play', input: 'https://youtu.be/x' }]);
  assert.equal(key(s, 'escape').input, null);
  assert.equal(reduce(s, 'ctrl+c').effects[0].type, 'close');
});
test('save current preset and play/stop shortcuts', () => {
  let s = key(at('save'), 'enter'); s = key(s, 'new');
  const result = reduce(s, 'enter');
  assert.equal(result.state.cfg.presets.new, cfg().last);
  assert.deepEqual(reduce(at('url'), '2').effects, [{type:'play',input:'grass'}]);
  assert.deepEqual(reduce(at('url'), 's').effects, [{type:'stop'}]);
});
for (const width of [40,60,80]) test(`render has uniform box width at ${width}, no emoji or NO_COLOR escapes`, () => {
  const s = initialState(cfg(), { playing: true });
  for (const color of [false,true]) {
    const out = render(s, { width, height: 30, color });
    assert.doesNotMatch(out, /\p{Extended_Pictographic}/u);
    if (!color) assert.doesNotMatch(out, /\x1b/);
    const lines = out.replace(/\x1b\[[0-9;]*m/g, '').split('\n').filter(l => l.includes('│') || l.includes('╭') || l.includes('╰'));
    assert.ok(lines.length > 10);
    assert.deepEqual([...new Set(lines.map(l => [...l.trimStart()].length))], [Math.min(width,60)]);
  }
});
test('render scrolls selected rows in short terminals and sanitizes input', () => {
  const s = at('fps'); s.cfg.presets['bad\x1b[31m\nname'] = 'url'; s.cursor = rows(s).findIndex(r => r.id === 'fps');
  const out = render(s, { width: 40, height: 12, color: false });
  assert.ok(out.split('\n').length <= 12);
  assert.match(out, /Frame rate/); assert.doesNotMatch(out, /\x1b/);
});
test('render default brightness matches approved two-cell bar and names are truncated', () => {
  const s = initialState(cfg(), {playing:true});
  const out = render(s,{width:60,height:26,color:false});
  assert.match(out, /■■□□□□□□  10%/);
  assert.match(out, /▸ Play last video/);
  s.cfg.presets = { ['n'.repeat(100)]: s.cfg.last };
  assert.match(render(s,{width:40,height:26,color:false}), /…/);
});
test('LOOK controls share opening and closing columns at every supported width', () => {
  for (let width = 40; width <= 60; width++) {
    const out = render(at('blur', true), { width, color: false });
    const controls = out.split('\n').filter(line => line.includes('‹'));
    assert.equal(controls.length, 4);
    assert.deepEqual([...new Set(controls.map(line => line.indexOf('‹')))], [18]);
    assert.equal(new Set(controls.map(line => line.indexOf('›'))).size, 1);
    for (const line of out.split('\n').filter(Boolean)) assert.equal([...line].length, width);
  }
});
test('playing preset marker stays next to its name, including truncated names', () => {
  const s = at('preset:nebula', true);
  assert.match(render(s, { color: false }), /nebula  ●/);
  s.cfg.presets = { ['n'.repeat(100)]: s.cfg.last };
  assert.match(render(s, { width: 40, color: false }), /n…  ●/);
  s.playing = false;
  assert.doesNotMatch(render(s, { color: false }), /●/);
});
test('colored rendering matches plain geometry and highlights hint keys separately', () => {
  const state = at('blur', true);
  const colored = render(state, { color: true });
  assert.equal(colored.replace(/\x1b\[[0-9;]*m/g, ''), render(state, { color: false }));
  assert.match(colored, /\x1b\[38;2;167;152;215m↑↓\x1b\[0m/);
  assert.match(colored, /\x1b\[38;2;222;224;225m/);
});
test('meters distinguish filled and empty cells without changing their width', () => {
  const out = render(at('last', true), { color: true });
  assert.match(out, /\x1b\[38;2;167;152;215m■■■■\x1b\[0m/);
  assert.match(out, /\x1b\[38;2;126;136;142m□□□□\x1b\[0m/);
});
test('wide footer explains escape and secondary columns share a right edge', () => {
  const out = render(at('last', true), { color: false });
  assert.match(out, /esc close/);
  const lines = out.split('\n');
  const status = lines.find(line => line.includes('Playing'));
  const last = lines.find(line => line.includes('Play last'));
  assert.equal(status.indexOf('fps') + 3, last.indexOf('nebula') + 6);
});
test('reducer does not mutate its input', () => {
  const s = at('blur',true); const snapshot = structuredClone(s);
  reduce(s,'right'); assert.deepEqual(s,snapshot);
});
test('corrupt legacy JSON is skipped without copying it or overwriting new config', () => {
  const home = mkdtempSync(join(tmpdir(), 'video-corrupt-'));
  const options = {home, env:{}, queryHerdr:false};
  try {
    const old = join(home,'.config/herdr/plugins/config/patternlover.video-background/config.json');
    mkdirSync(join(old,'..'),{recursive:true}); writeFileSync(old,'{corrupt');
    assert.equal(loadConfig(options).last,null);
    assert.throws(() => readFileSync(configFile(options)), /ENOENT/);
    mkdirSync(join(configFile(options),'..'),{recursive:true});
    writeFileSync(configFile(options),JSON.stringify({last:'existing'}));
    assert.equal(loadConfig(options).last,'existing');
  } finally { rmSync(home,{recursive:true,force:true}); }
});
test('config migrates old plugin then fallback, never overwrites new config', () => {
  const home = mkdtempSync(join(tmpdir(), 'video-config-'));
  const options = { home, env: {}, queryHerdr: false };
  try {
    const legacy = join(home,'.config/herdr-video-background/config.json');
    const old = join(home,'.config/herdr/plugins/config/patternlover.video-background/config.json');
    for (const [p, last] of [[legacy,'legacy'],[old,'old']]) { mkdirSync(join(p,'..'),{recursive:true}); writeFileSync(p,JSON.stringify({last})); }
    assert.equal(loadConfig(options).last,'old');
    assert.equal(JSON.parse(readFileSync(configFile(options),'utf8')).last,'old');
    writeFileSync(old, JSON.stringify({last:'changed'}));
    assert.equal(loadConfig(options).last,'old');
    rmSync(configFile(options)); rmSync(old);
    assert.equal(loadConfig(options).last,'legacy');
  } finally { rmSync(home,{recursive:true,force:true}); }
});
