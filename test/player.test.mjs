import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { play, LUMA_W, LUMA_H, POLL_MS, FOCUS_POLL_MS, MAX_WIDTH, VIS_POLL_MS, frontPid, terminalAppPid, watchVisibility } from '../lib/player.mjs';

function fixture(extra = {}) {
  const dir = fs.mkdtempSync(join(tmpdir(), 'player-test-'));
  const children = [], timeouts = [], intervals = [], logs = [];
  let now = 0, exited = false;
  const out = new EventEmitter(); out.write = (_s, cb) => { cb?.(); }; out.columns=80; out.rows=24;
  const options = {url:'https://youtu.be/test', ttyPath:'/unused', width:16, runtimeDir:dir, out, frontPid:null, visibility:null,
    fs:{...fs, appendFileSync:(_p,s)=>logs.push(s)}, logFile:'fake',
    spawn(bin,args) { const c = new EventEmitter(); c.bin=bin; c.args=args; c.stdout=new PassThrough(); c.stderr=new PassThrough(); c.stdin=new PassThrough(); c.kill=(sig)=>{(c.signals??=[]).push(sig??'SIGTERM'); if(!sig||sig==='SIGTERM') c.killed=true;}; children.push(c); return c; },
    timers:{setInterval(fn,ms){ const t={fn,ms}; intervals.push(t); return t; },clearInterval(t){if(t)t.off=true;},setTimeout(fn,ms){const t={fn,ms};timeouts.push(t);return t;},clearTimeout(t){if(t)t.off=true;}},
    now:()=>now, exit:()=>{exited=true;}, ...extra};
  extra.prepare?.(dir);
  const player=play(options);
  const tick=()=>intervals.findLast(t=>!t.off && t.ms===POLL_MS).fn();
  const finish=(code=1, bytes=null)=>{const yt=children.findLast(c=>c.bin==='yt-dlp'); const ff=children.findLast(c=>c.bin==='ffmpeg'); if(bytes){yt.stdout.write(bytes);ff.stdout.write(Buffer.alloc(LUMA_W*LUMA_H*3));tick();} yt.stdout.end(); yt.emit('close',code); ff.stdout.end(); ff.emit('close',code); tick();};
  return {dir,children,timeouts,intervals,logs,out,player,tick,finish,frame(){children.findLast(c=>c.bin==='ffmpeg').stdout.write(Buffer.alloc(LUMA_W*LUMA_H*3));tick();},advance(ms){now+=ms;},get exited(){return exited;},cleanup(){player.stop();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('complete download loops from a private cache without another downloader', async()=>{
  const f=fixture(); try {
    f.finish(0,Buffer.from('video')); await new Promise(r=>setImmediate(r));
    f.timeouts.find(t=>!t.off)?.fn();
    const ff=f.children.findLast(c=>c.bin==='ffmpeg');
    assert.ok(ff.args.includes('-stream_loop'));
    assert.equal(f.children.filter(c=>c.bin==='yt-dlp').length,1);
    const cache=ff.args[ff.args.indexOf('-i')+1];
    assert.equal(fs.readFileSync(cache,'utf8'),'video');
    assert.equal(fs.statSync(cache).mode&0o777,0o600);
    f.player.stop(); assert.equal(fs.existsSync(cache),false);
  } finally {f.cleanup();}
});
test('cache permissions remain 0600 even under a restrictive umask',()=>{
  const mask=process.umask(0o777);let f;
  try {f=fixture();assert.equal(fs.statSync(join(f.dir,`${process.pid}.cache`)).mode&0o777,0o600);}
  finally {process.umask(mask);f?.cleanup();}
});
test('startup removes dead-player caches but preserves live-player caches',()=>{
  const f=fixture({prepare(dir){fs.writeFileSync(join(dir,'2147483647.cache'),'stale');fs.writeFileSync(join(dir,`${process.ppid}.cache`),'live');}});
  try {assert.equal(fs.existsSync(join(f.dir,'2147483647.cache')),false);assert.equal(fs.readFileSync(join(f.dir,`${process.ppid}.cache`),'utf8'),'live');}
  finally {f.cleanup();}
});
test('SIGHUP stops playback and removes the player pid and cache',()=>{
  const f=fixture({prepare(dir){fs.writeFileSync(join(dir,'unused.pid'),JSON.stringify({pid:process.pid,tty:'/unused'}));}});
  try {
    process.emit('SIGHUP');
    assert.deepEqual(fs.readdirSync(f.dir),[]);
    assert.ok(f.children.every(c=>c.killed));
    assert.ok(f.intervals.every(t=>t.off));
  }finally{f.cleanup();}
});
test('cache symlinks are never followed',()=>{
  const f=fixture({prepare(dir){fs.writeFileSync(join(dir,'target'),'untouched');fs.symlinkSync(join(dir,'target'),join(dir,`${process.pid}.cache`));}});
  try {assert.equal(fs.readFileSync(join(f.dir,'target'),'utf8'),'untouched');}
  finally {f.cleanup();}
});
test('six zero-frame failures back off and give up with the last stderr line', async()=>{
  const f=fixture({prepare(dir){fs.writeFileSync(join(dir,'unused.pid'),JSON.stringify({pid:process.pid,tty:'/unused'}));}}); try {
    for(let i=0;i<6;i++) {
      f.children.findLast(c=>c.bin==='yt-dlp').stderr.write('ERROR: unavailable\n');
      f.finish(); await new Promise(r=>setImmediate(r));
      if(i<5){const t=f.timeouts.at(-1);assert.equal(t.ms,[1000,2000,4000,8000,16000][i]);t.fn();}
    }
    assert.ok(f.logs.at(-1).includes('giving up: ERROR: unavailable'));
    assert.deepEqual(fs.readdirSync(f.dir),[]);
    assert.ok(f.children.filter(c=>c.bin==='yt-dlp').every(c=>c.killed));
    assert.ok(f.children.at(-1).killed);
    f.timeouts.at(-1).fn();assert.equal(f.exited,true);
  } finally {f.cleanup();}
});
test('failures with frames reach the capped backoff and reset after ten seconds of frames', async()=>{
  const f=fixture({cacheMaxBytes:0});try{
    for(const delay of [1000,2000,4000,8000,16000,30000,60000,60000]) {
      f.frame();f.finish(1);await new Promise(r=>setImmediate(r));
      assert.equal(f.timeouts.at(-1).ms,delay);f.timeouts.at(-1).fn();
    }
    f.frame();f.advance(10_000);f.frame();f.finish(1);
    await new Promise(r=>setImmediate(r));
    assert.equal(f.timeouts.at(-1).ms,1000);
    assert.ok(!f.logs.some(s=>s.includes('giving up')));
  }finally{f.cleanup();}
});
test('an early decoder exit terminates a downloader still streaming',async()=>{
  const f=fixture();try{
    const [yt,ff]=f.children;
    ff.stdout.end();ff.emit('close',0);f.tick();
    await new Promise(r=>setImmediate(r));
    assert.equal(yt.killed,true);
    yt.emit('close',null);
    assert.equal(f.timeouts.at(-1).ms,1000);
  }finally{f.cleanup();}
});
test('successful exits with no decoded frames still count as failures',async()=>{
  const f=fixture();try{
    f.finish(0);await new Promise(r=>setImmediate(r));
    assert.equal(f.timeouts.at(-1).ms,1000);f.timeouts.at(-1).fn();
    f.finish(0);await new Promise(r=>setImmediate(r));
    assert.equal(f.timeouts.at(-1).ms,2000);
  }finally{f.cleanup();}
});
test('tty error removes the cache and cancels pending restarts',async()=>{
  const f=fixture();try{
    f.finish(0,Buffer.from('video'));await new Promise(r=>setImmediate(r));
    const retry=f.timeouts.at(-1);
    f.out.emit('error',Object.assign(new Error('closed'),{code:'EIO'}));
    assert.equal(retry.off,true);
    assert.equal(fs.readdirSync(f.dir).length,0);
    const count=f.children.length;retry.fn();assert.equal(f.children.length,count);
  }finally{f.cleanup();}
});
for(const cap of [0,2]) test(`cache cap ${cap} falls back to downloading and removes partial files`,async()=>{
  const f=fixture({cacheMaxBytes:cap});try{
    f.finish(0,Buffer.from('video'));await new Promise(r=>setImmediate(r));
    assert.equal(fs.readdirSync(f.dir).length,0);
    f.timeouts.at(-1).fn();
    assert.equal(f.children.filter(c=>c.bin==='yt-dlp').length,2);
    assert.equal(fs.readdirSync(f.dir).filter(n=>n.endsWith('.cache')).length,cap===0?0:1);
  }finally{f.cleanup();}
});
test('ffmpeg writes RGBA frames atomically; Node pipes only the thumbnail and sends f=32 for that file',()=>{
  const writes=[];
  const f=fixture({prepare(dir){fs.writeFileSync(join(dir,'2147483647.frame'),'stale');fs.writeFileSync(join(dir,'2147483647.frame.tmp'),'stale');}});
  try {
    f.out.write=(s,cb)=>{writes.push(s);cb?.();};
    assert.equal(fs.existsSync(join(f.dir,'2147483647.frame')),false);
    assert.equal(fs.existsSync(join(f.dir,'2147483647.frame.tmp')),false);
    const ff=f.children.findLast(c=>c.bin==='ffmpeg'), a=ff.args;
    const framePath=join(f.dir,`${process.pid}.frame`);
    assert.equal(a[a.indexOf('-update')-1],'image2');
    assert.equal(a[a.indexOf('-atomic_writing')+1],'1');
    assert.equal(a.at(-1),'pipe:1');
    assert.ok(a.includes(framePath));
    assert.equal(a[a.indexOf('-pix_fmt')+1],'rgba');
    f.frame();
    assert.ok(!writes.some(s=>s.includes('t=f')),'no command before ffmpeg wrote a frame');
    fs.writeFileSync(framePath,'x'); fs.writeFileSync(`${framePath}.tmp`,'x');
    f.frame();
    const cmd=writes.find(s=>s.includes('t=f'));
    assert.ok(cmd?.includes('f=32'));
    assert.ok(cmd.includes(Buffer.from(framePath).toString('base64')));
    f.player.stop();
    assert.equal(fs.existsSync(framePath),false); assert.equal(fs.existsSync(`${framePath}.tmp`),false);
  } finally {f.cleanup();}
});
test('a new frame file is drawn once, a repeat is not, a resize redraws; ffmpeg paces itself',()=>{
  const writes=[]; let size=[80,24];
  const f=fixture({fps:60}); try {
    f.out.write=(s,cb)=>{writes.push(s);cb?.();};
    f.out._handle={getWindowSize(ws){ws[0]=size[0];ws[1]=size[1];return 0;}};
    const ff=f.children.findLast(c=>c.bin==='ffmpeg'), a=ff.args, graph=a[a.indexOf('-filter_complex')+1];
    assert.match(graph,/^\[0:v\]fps='min\(60,source_fps\)',/);
    assert.equal(a[a.indexOf('-readrate')+1],'1');
    assert.ok(a.indexOf('-readrate')<a.indexOf('-i'));
    const framePath=join(f.dir,`${process.pid}.frame`);
    const sends=()=>writes.filter(s=>s.includes('t=f')).length;
    const put=()=>{fs.writeFileSync(`${framePath}.tmp`,'x');fs.renameSync(`${framePath}.tmp`,framePath);};
    f.tick(); assert.equal(sends(),0,'no file yet');
    put(); f.tick(); assert.equal(sends(),1);
    f.tick(); assert.equal(sends(),1,'same file, not redrawn');
    put(); f.tick(); assert.equal(sends(),2);
    size=[100,30]; f.intervals.find(t=>t.ms===250).fn();
    f.tick(); assert.equal(sends(),3,'same file, new window size');
    assert.ok(writes.filter(s=>s.includes('t=f')).at(-1).includes('c=101,r=31'));
  } finally {f.cleanup();}
});

test('another app in front (or the lock screen) freezes ffmpeg and yt-dlp; back in front resumes; stop wakes them to exit',()=>{
  const writes=[]; let front=42;
  const f=fixture({frontPid:cb=>cb(front),terminalPid:42}); try {
    f.out.write=(s,cb)=>{writes.push(s);cb?.();};
    const [yt,ff]=f.children, poll=f.intervals.find(t=>t.ms===FOCUS_POLL_MS);
    const framePath=join(f.dir,`${process.pid}.frame`);
    const put=()=>{fs.writeFileSync(`${framePath}.tmp`,'x');fs.renameSync(`${framePath}.tmp`,framePath);};
    const sends=()=>writes.filter(s=>s.includes('t=f')).length;
    poll.fn(); assert.equal(ff.signals,undefined,'terminal in front: nothing sent');
    front=7; poll.fn();
    assert.deepEqual(ff.signals,['SIGSTOP']); assert.deepEqual(yt.signals,['SIGSTOP']);
    poll.fn(); assert.deepEqual(ff.signals,['SIGSTOP'],'no repeated signal');
    front=null; poll.fn(); assert.deepEqual(ff.signals,['SIGSTOP'],'unknown front app changes nothing');
    put(); f.tick(); assert.equal(sends(),0,'paused: no frame drawn');
    front=42; poll.fn();
    assert.deepEqual(ff.signals,['SIGSTOP','SIGCONT']);
    f.tick(); assert.equal(sends(),1);
    front=7; poll.fn(); f.player.stop();
    assert.deepEqual(ff.signals,['SIGSTOP','SIGCONT','SIGSTOP','SIGTERM','SIGCONT']);
    assert.ok(poll.off);
  } finally {f.cleanup();}
});
test('pauseInBackground false, or an unknown terminal, never polls the front app',()=>{
  for (const extra of [{pauseInBackground:false,terminalPid:42},{terminalPid:null}]) {
    let calls=0; const f=fixture({frontPid:cb=>{calls++;cb(7);},...extra});
    try { assert.equal(f.intervals.some(t=>t.ms===FOCUS_POLL_MS),false); assert.equal(calls,0); } finally {f.cleanup();}
  }
});
test('frontPid and terminalAppPid parse lsappinfo and ps',()=>{
  frontPid(p=>assert.equal(p,16169),(b,a,o,cb)=>{assert.equal(b,'/bin/sh');cb(null,'"pid"=16169\n');});
  frontPid(p=>assert.equal(p,null),(b,a,o,cb)=>cb(new Error('x')));
  const ps=['    1     0 ??      ','16169     1 ??      ','52353 16169 ttys003 ','52358 52353 ttys003 ','52457 52358 ttys003 ',' 900     1 ttys009 '].join('\n');
  assert.equal(terminalAppPid('/dev/ttys003',()=>ps),16169);
  assert.equal(terminalAppPid('/dev/ttys009',()=>ps),900);
  assert.equal(terminalAppPid('/dev/ttys004',()=>ps),null);
  assert.equal(terminalAppPid('/dev/ttys003',()=>{throw new Error('no ps');}),null);
});
test('frames are never wider than 1080p, whatever the config says',()=>{
  const f=fixture({width:3840}); try {
    const ff=f.children.findLast(c=>c.bin==='ffmpeg'), graph=ff.args[ff.args.indexOf('-filter_complex')+1];
    assert.equal(MAX_WIDTH,1920);
    assert.match(graph,/scale=1920:1080:/);
    assert.ok(!graph.includes('3840'));
  } finally {f.cleanup();}
});

test('a visible terminal keeps playing even unfocused; a hidden one pauses; helper failure falls back to the front app',()=>{
  let handlers=null, stopped=false, front=7;
  const f=fixture({terminalPid:42, frontPid:cb=>cb(front), visibility:(pid,h)=>{assert.equal(pid,42);handlers=h;return {stop(){stopped=true;}};}});
  try {
    const ff=f.children.findLast(c=>c.bin==='ffmpeg');
    assert.equal(f.intervals.some(t=>t.ms===FOCUS_POLL_MS),false,'no front-app polling while the helper works');
    handlers.onChange(true); assert.equal(ff.signals,undefined);
    handlers.onChange(false); assert.deepEqual(ff.signals,['SIGSTOP']);
    handlers.onChange(true); assert.deepEqual(ff.signals,['SIGSTOP','SIGCONT']);
    handlers.onChange(false);
    handlers.onFail('helper exit 1');
    assert.deepEqual(ff.signals,['SIGSTOP','SIGCONT','SIGSTOP','SIGCONT'],'failure resumes playback');
    const poll=f.intervals.find(t=>t.ms===FOCUS_POLL_MS); assert.ok(poll,'falls back to front-app polling');
    poll.fn(); assert.equal(ff.signals.at(-1),'SIGSTOP');
    assert.ok(f.logs.some(l=>l.includes('visibility helper unavailable (helper exit 1)')));
    f.player.stop(); assert.ok(stopped);
  } finally {f.cleanup();}
});
function fakeProc(){ const c=new EventEmitter(); c.stdout=new PassThrough(); c.stderr=new PassThrough(); c.kill=()=>{c.killed=true;}; return c; }
test('watchVisibility builds the helper once, then streams 1/0 changes',async()=>{
  const root=fs.mkdtempSync(join(tmpdir(),'vis-')); fs.mkdirSync(join(root,'lib'));
  fs.writeFileSync(join(root,'lib','visibility.swift'),'//');
  const calls=[], seen=[], procs=[];
  const spawn=(bin,args)=>{calls.push([bin,...args]); const c=fakeProc(); procs.push(c); return c;};
  try {
    const w=watchVisibility(42,{onChange:v=>seen.push(v),onFail:e=>seen.push('fail '+e)},{spawn,root});
    assert.equal(calls[0][0],'swiftc'); const tmp=calls[0][3];
    fs.writeFileSync(tmp,'bin'); procs[0].emit('exit',0);
    assert.deepEqual(calls[1],[join(root,'.build','visibility'),'42',String(VIS_POLL_MS)]);
    procs[1].stdout.write('1\n0'); procs[1].stdout.write('\n1\n');
    await new Promise(r=>setImmediate(r));
    assert.deepEqual(seen,[true,false,true]);
    w.stop(); assert.ok(procs[1].killed); procs[1].emit('exit',null); assert.deepEqual(seen,[true,false,true],'no failure after stop');
    calls.length=0;
    watchVisibility(42,{onChange(){},onFail(){}},{spawn,root}).stop();
    assert.equal(calls[0][0],join(root,'.build','visibility'),'fresh binary is not rebuilt');
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
test('watchVisibility reports a missing or failing swiftc once',()=>{
  const root=fs.mkdtempSync(join(tmpdir(),'vis-')); fs.mkdirSync(join(root,'lib')); fs.writeFileSync(join(root,'lib','visibility.swift'),'//');
  const fails=[]; let cc;
  try {
    watchVisibility(42,{onChange(){},onFail:e=>fails.push(e)},{root,spawn:()=>(cc=fakeProc())});
    cc.stderr.write('error: boom\n'); cc.emit('error',new Error('spawn swiftc ENOENT')); cc.emit('exit',1);
    assert.equal(fails.length,1); assert.match(fails[0],/swiftc: spawn swiftc ENOENT/);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
