import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync, statSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = mkdtempSync(join(tmpdir(), 'control-test-'));
process.env.HOME = root; process.env.TMPDIR = root;
process.env.HERDR_PLUGIN_CONFIG_DIR = join(root, 'config');
process.env.HERDR_BIN_PATH = '/nonexistent-test-herdr';
let active;
// Safety net while reproducing the pre-injection implementation: never launch or signal real processes.
mock.method(cp, 'execFileSync', (...args) => active.ps(...args));
mock.method(cp, 'spawn', (...args) => active.spawn(...args));
mock.method(process, 'kill', (...args) => active.kill(...args));
syncBuiltinESMExports();
const control = await import('../lib/control.mjs');
const { loadConfig, saveConfig } = await import('../lib/config.mjs');
const tty = '/dev/ttys999';
const runtimeDir = join(root, `herdr-video-background-${userInfo().uid}`);
const file = join(runtimeDir, 'ttys999.pid');
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return {promise, resolve}; };
function fixture() {
  rmSync(runtimeDir, {recursive:true, force:true}); mkdirSync(runtimeDir, {mode:0o700});
  saveConfig({fps:30, presets:{}, last:'https://youtu.be/old'});
  const calls = []; const gate = deferred(); let alive = true;
  active = {
    runtimeDir, checkDeps:() => {}, sleep:() => gate.promise,
    kill(pid, signal) { calls.push(['kill', pid, signal]); if (!alive) throw Error('gone'); },
    ps:() => `node /plugin/herdr-cli-video-background.mjs run https://youtu.be/old --tty ${tty}`,
    spawn(...args) { calls.push(['spawn', ...args]); return {pid:456, unref(){}}; },
  };
  return {options:active, calls, gate, gone:() => {alive=false; gate.resolve();}, seed:(value=123) => writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))};
}
after(() => { mock.restoreAll(); syncBuiltinESMExports(); rmSync(root,{recursive:true,force:true}); });
test('settings edited during stop are preserved; only last is updated', async () => {
  const f = fixture(); f.seed();
  const pending = control.start('https://youtu.be/new', ['--tty',tty], f.options);
  saveConfig({...loadConfig(), fps:24, custom:'keep'}); f.gone(); await pending;
  assert.equal(loadConfig().fps,24); assert.equal(loadConfig().custom,'keep');
  assert.equal(loadConfig().last,'https://youtu.be/new');
});
test('abort during stop prevents spawn and config update', async () => {
  const f = fixture(); f.seed(); const abort = new AbortController();
  const pending = control.start('https://youtu.be/new',['--tty',tty], {...f.options, signal:abort.signal});
  abort.abort(); f.gone(); await pending;
  assert.equal(f.calls.filter(c => c[0] === 'spawn').length,0);
  assert.equal(loadConfig().last,'https://youtu.be/old');
});
test('two overlapping restarts coalesce to the newest request and one stop', async () => {
  const f = fixture(); f.seed();
  const first = control.start('https://youtu.be/first',['--tty',tty],f.options);
  const second = control.start('https://youtu.be/second',['--tty',tty],f.options);
  f.gone(); await Promise.all([first,second]);
  const spawns = f.calls.filter(c => c[0] === 'spawn');
  assert.equal(spawns.length,1); assert.ok(spawns[0][2].includes('https://youtu.be/second'));
  assert.equal(f.calls.filter(c => c[2] === 'SIGTERM').length,1);
});
for (const value of [0,1,-2,1.5,'garbage',JSON.stringify({pid:-1})]) test(`invalid pid ${value} is removed without kill`, async () => {
  const f = fixture(); f.seed(value); await control.stop(tty,f.options);
  assert.deepEqual(f.calls,[]); assert.equal(existsSync(file),false);
});
for (const command of ['node foreign.mjs', 'node herdr-cli-video-background.mjs run url --tty /dev/other']) test(`foreign pid is never signalled: ${command}`, async () => {
  const f = fixture(); f.seed(); f.options.ps = () => command;
  await control.stop(tty,f.options);
  assert.deepEqual(f.calls,[]); assert.equal(existsSync(file),false);
});
test('stale pid is removed', async () => {
  const f = fixture(); f.seed(); f.options.ps = () => { throw Error('missing'); };
  assert.equal(control.runningPid(tty,f.options),null); assert.equal(existsSync(file),false);
});
test('new pid metadata is private and legacy player identity still stops', async () => {
  const f = fixture(); f.seed(); f.options.ps = () => `node herdr-video-background.mjs run url --tty ${tty}`;
  const pending = control.start('https://youtu.be/new',['--tty',tty],f.options); f.gone(); await pending;
  const record = JSON.parse(readFileSync(file,'utf8'));
  assert.equal(record.pid,456); assert.equal(record.tty,tty); assert.equal(record.url,'https://youtu.be/new');
  assert.ok(record.startedAt); assert.equal(statSync(file).mode & 0o777,0o600);
});
test('runtime directory symlink is refused before process access', async () => {
  const f = fixture(); rmSync(runtimeDir,{recursive:true}); symlinkSync(root,runtimeDir);
  await assert.rejects(control.start('https://youtu.be/new',['--tty',tty],f.options), /runtime directory/i);
  assert.deepEqual(f.calls,[]);
});
test('runtime directory left at 0755 by v0.x is tightened to 0700, not refused', async () => {
  const f = fixture(); rmSync(runtimeDir,{recursive:true,force:true}); mkdirSync(runtimeDir,{mode:0o755});
  await control.start('https://youtu.be/new',['--tty',tty],f.options).catch(() => {});
  assert.equal(statSync(runtimeDir).mode & 0o777, 0o700);
});
test('pid symlink is never followed on write', async () => {
  const f = fixture(); const target = join(root,'untouched'); writeFileSync(target,'keep'); symlinkSync(target,file);
  await assert.rejects(control.start('https://youtu.be/new',['--tty',tty],f.options));
  assert.equal(readFileSync(target,'utf8'),'keep');
});
test('CLI set forwards --tty without discovering a different client', () => {
  fixture(); writeFileSync(file, JSON.stringify({pid:123, startedAt:'test', tty, url:'https://youtu.be/old'}));
  const preload = join(root,'cli-mocks.mjs');
  const capture = join(root,'spawn.json');
  writeFileSync(preload, `
    import cp from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {writeFileSync} from 'node:fs';
    let alive = true;
    cp.execFileSync = (bin,args) => {
      if (bin === 'ffmpeg' || bin === 'yt-dlp') return '';
      if (bin === 'ps' && args[0] === '-o') return 'node herdr-cli-video-background.mjs run url --tty ${tty}';
      throw Error('unexpected external command: ' + bin + ' ' + args.join(' '));
    };
    process.kill = (_pid,signal) => { if (!alive) throw Error('gone'); if (signal === 'SIGTERM') alive = false; };
    cp.spawn = (_bin,args) => { writeFileSync(${JSON.stringify(capture)},JSON.stringify(args)); return {pid:456,unref(){}}; };
    syncBuiltinESMExports();
  `);
  const result = cp.spawnSync(process.execPath, ['--import',preload,fileURLToPath(new URL('../bin/herdr-cli-video-background.mjs',import.meta.url)),'set','fps','24','--tty',tty], {
    env:{...process.env, HOME:root, TMPDIR:root}, encoding:'utf8', timeout:5000,
  });
  assert.equal(result.status,0,result.stderr);
  assert.ok(JSON.parse(readFileSync(capture,'utf8')).includes(tty));
  assert.equal(loadConfig().fps,24);
});
test('applyIfPlaying keeps the explicit tty', async () => {
  const f = fixture(); f.seed();
  const pending = control.applyIfPlaying(tty,f.options); f.gone(); await pending;
  const spawn = f.calls.find(c => c[0] === 'spawn'); assert.ok(spawn[2].includes(tty));
});

test('stopped status includes only a final giving-up log line', () => {
  const f = fixture();
  writeFileSync(join(runtimeDir,'ttys999.log'),'2026-11-29T00:00:00Z giving up: unavailable\n');
  assert.equal(control.status(tty,f.options).message,'giving up: unavailable');
  const result = cp.spawnSync(process.execPath, [fileURLToPath(new URL('../bin/herdr-cli-video-background.mjs',import.meta.url)), 'status', '--tty', tty], {
    env:{...process.env,HOME:root,TMPDIR:root},encoding:'utf8',timeout:5000,
  });
  assert.equal(result.status,0,result.stderr);
  assert.equal(result.stdout,'not running\ngiving up: unavailable\n');
  writeFileSync(join(runtimeDir,'ttys999.log'),'2026-11-29T00:00:00Z stopped\n');
  assert.equal(control.status(tty,f.options).message,undefined);
});
