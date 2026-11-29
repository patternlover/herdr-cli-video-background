import test from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { menu } from '../lib/menu.mjs';
import { DEFAULTS } from '../lib/config.mjs';
const wait = ms => new Promise(r => setTimeout(r,ms));
function fixture({ playing = true, fail = false, start } = {}) {
  const input = new PassThrough(); input.setRawMode = value => { input.isRaw = value; };
  const output = new PassThrough(); output.columns = 60; output.rows = 26;
  let text = ''; output.on('data',d => { text += d; });
  let cfg = {...DEFAULTS,presets:{nebula:'https://youtu.be/n',grass:'https://youtu.be/g'},last:'https://youtu.be/n'};
  const calls = [];
  const controls = {resolveTty:() => '/fake/tty',status:() => ({playing}),start:start ?? (async input => { calls.push(input); if (fail) throw Error('test failure'); return {url:cfg.last}; }),stop:async () => {playing = false;}};
  const config = {loadConfig:() => structuredClone(cfg),saveConfig:value => {cfg = structuredClone(value);}};
  const done = menu({input,output,controls,config,delay:40});
  return { input, calls, done, text:() => text, cfg:() => cfg, external:update => {cfg={...cfg,...update};} };
}
for (const close of ['q','SIGTERM','SIGHUP']) test(`close ${close} aborts an in-flight restart and suppresses late error notes`, async () => {
  let release, entered;
  const ready = new Promise(r => { entered = r; });
  const gate = new Promise(r => { release = r; });
  let spawned = false, signal;
  const f = fixture({start:async (_input,args,options) => {
    assert.deepEqual(args,['--tty','/fake/tty']); signal = options?.signal;
    entered(); await gate;
    if (!signal?.aborted) spawned = true;
    throw Error('late restart failure');
  }});
  f.input.write('\x1b[A\x1b[C'); await ready;
  if (close === 'q') f.input.write('q'); else process.emit(close);
  const restored = f.text(); release(); await f.done;
  assert.equal(signal?.aborted,true); assert.equal(spawned,false);
  assert.equal(f.text(),restored);
});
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

test('preset writes reload config and preserve edits made while input was open',async()=>{
  const f=fixture();
  f.input.write('jjjr');
  f.external({fps:60,custom:'keep',last:'https://youtu.be/external',presets:{...f.cfg().presets,external:'https://youtu.be/e'}});
  f.input.write('X\r');
  assert.equal(f.cfg().fps,60); assert.equal(f.cfg().custom,'keep');
  assert.equal(f.cfg().last,'https://youtu.be/external');
  assert.equal(f.cfg().presets.external,'https://youtu.be/e');
  assert.equal(f.cfg().presets.nebulaX,'https://youtu.be/n');
  assert.deepEqual(f.calls,[]);
  f.input.write('q'); await f.done;
});
test('inline validation stays visibly an error and URL save never starts playback',async()=>{
  const f=fixture(); f.input.write('jjjr');
  f.input.write('\x7f'.repeat(6)+'\r');
  assert.match(f.text(),/Name cannot be empty/);
  const frame=f.text().split('\x1b[H').at(-1);
  if(!Object.hasOwn(process.env,'NO_COLOR')) assert.match(frame,/38;2;230;120;120/);
  f.input.write('\x1b'); await wait(60);
  f.input.write('u'+'\x7f'.repeat(18)+'youtu.be/changed\r');
  assert.equal(f.cfg().presets.nebula,'https://youtu.be/changed');
  assert.deepEqual(f.calls,[]);
  f.input.write('q'); await f.done;
});

test('concurrently deleted rename cancels safely and leaves a valid selection',async()=>{
  const f=fixture();
  try {
    f.input.write('jjjr');
    f.external({presets:{grass:'https://youtu.be/g'}});
    f.input.write('X\r');
    assert.match(f.text(),/Preset no longer exists/);
    assert.doesNotMatch(f.text(),/Renamed nebulaX/);
    assert.deepEqual(f.cfg().presets,{grass:'https://youtu.be/g'});
    f.input.write('r');
    assert.doesNotMatch(f.text(),/Error:/);
    f.input.write('j');
    assert.match(f.text().split('\x1b[H').at(-1),/▸/);
  } finally {f.input.write('\x03');await f.done;}
});

test('inline input displays the terminal cursor at the prefilled text end',async()=>{
  const f=fixture();
  try {
    f.input.write('jjjr');
    const frame=f.text().split('\x1b[H').at(-1);
    assert.match(frame,/\x1b\[\d+;\d+H\x1b\[\?25h$/);
    f.input.write('X');
    assert.match(f.text(),/Preset name: nebulaX/);
  } finally { f.input.write('\x03'); await f.done; }
});
