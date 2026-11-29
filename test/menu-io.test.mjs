import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { menu } from '../lib/menu.mjs';
import { DEFAULTS } from '../lib/config.mjs';
const wait = ms => new Promise(r => setTimeout(r,ms));
function fixture({ playing = true, fail = false } = {}) {
  const input = new PassThrough(); input.setRawMode = value => { input.isRaw = value; };
  const output = new PassThrough(); output.columns = 60; output.rows = 26;
  let text = ''; output.on('data',d => { text += d; });
  let cfg = {...DEFAULTS,presets:{nebula:'https://youtu.be/n',grass:'https://youtu.be/g'},last:'https://youtu.be/n'};
  const calls = [];
  const controls = {resolveTty:() => '/fake/tty',status:() => ({playing}),start:async input => { calls.push(input); if (fail) throw Error('test failure'); return {url:cfg.last}; },stop:async () => {playing = false;}};
  const config = {loadConfig:() => structuredClone(cfg),saveConfig:value => {cfg = structuredClone(value);}};
  const done = menu({input,output,controls,config,delay:40});
  return { input, calls, done, text:() => text, cfg:() => cfg };
}
test('I/O debounces multiple LOOK changes into one restart and restores terminal', async () => {
  const f = fixture();
  // Up wraps from Play last to Frame rate.
  f.input.write('\x1b[A\x1b[C\x1b[C');
  assert.equal(f.cfg().fps,24);
  assert.deepEqual(f.calls,[]);
  await wait(100);
  assert.deepEqual(f.calls,['--last']);
  assert.match(f.text(),/Restarted with new settings/);
  f.input.write('q'); await f.done;
  assert.equal(f.input.isRaw,false);
  assert.ok(f.text().endsWith('\x1b[?2004l\x1b[?25h\x1b[?1049l'));
});
test('closing cancels pending restart', async () => {
  const f = fixture(); f.input.write('\x1b[A\x1b[Cq'); await f.done; await wait(70);
  assert.deepEqual(f.calls,[]);
});
test('NO_COLOR disables box colors and resize redraws without clearing the whole screen', async () => {
  const old = process.env.NO_COLOR; process.env.NO_COLOR = '1';
  try {
    const f = fixture({playing:false});
    const before = f.text().length; process.emit('SIGWINCH');
    assert.ok(f.text().length > before);
    assert.doesNotMatch(f.text(), /\x1b\[[0-9;]*m|\x1b\[2J/);
    f.input.write('q'); await f.done;
  } finally { if (old === undefined) delete process.env.NO_COLOR; else process.env.NO_COLOR = old; }
});
test('initial rendering exception restores raw mode and alternate screen', async () => {
  const input = new PassThrough(); input.setRawMode = value => {input.isRaw = value;};
  let writes = 0, restored = '';
  const output = {columns:60,rows:26,write(text) { if (++writes === 2) throw Error('draw failed'); restored += text; }};
  await assert.rejects(menu({input,output,controls:{resolveTty:()=>'/fake',status:()=>({})},config:{loadConfig:()=>({...DEFAULTS,presets:{}})}}), /draw failed/);
  assert.equal(input.isRaw,false);
  assert.ok(restored.endsWith('\x1b[?2004l\x1b[?25h\x1b[?1049l'));
});
test('I/O errors are visible and terminal still restores', async () => {
  const f = fixture({fail:true}); f.input.write('\r'); await wait(20);
  assert.match(f.text(),/Error: test failure/);
  f.input.write('\x03'); await f.done;
  assert.equal(f.input.isRaw,false);
});
