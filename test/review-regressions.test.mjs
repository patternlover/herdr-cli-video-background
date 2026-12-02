import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:net';
import { DEFAULTS, loadConfig, saveConfig, CHOICES } from '../lib/config.mjs';
const CHOICES_FPS = () => CHOICES.fps;
import { initialState, reduce, rows, render } from '../lib/menu-model.mjs';
import { resolveUrl } from '../lib/control.mjs';
import { openMenu } from '../lib/popup.mjs';
const cli = new URL('../bin/herdr-cli-video-background.mjs',import.meta.url);
const makeState = () => {
  const s=initialState({...DEFAULTS,last:'https://youtu.be/x',presets:{'1':'https://youtu.be/1','2':'https://youtu.be/2',a:'https://youtu.be/a'}});
  s.cursor=rows(s).findIndex(r=>r.name==='1'); return s;
};
const runAction = (s,index) => {
  if(s.action) s=reduce(s,'escape').state;
  s=reduce(s,'enter').state;
  for(let i=0;i<index;i++) s=reduce(s,'right').state;
  return reduce(s,'enter').state;
};
const edit = (kind,text) => {const s=makeState(); s.input={kind,name:'1',text}; return reduce(s,'enter');};
for(const text of ['constructor','toString','__proto__','prototype','https://','http://','https:// bad','ftp://example.com']) test(`URL editor rejects ${text}`,()=>{
  const result=edit('preset-url',text);
  assert.equal(result.state.error,true); assert.ok(result.state.input);
  assert.equal(result.state.cfg.presets['1'],'https://youtu.be/1'); assert.deepEqual(result.effects,[]);
});
for(const name of ['__proto__','constructor','prototype']) test(`reserved preset name ${name} is rejected by editor and CLI`,()=>{
  for(const kind of ['rename','save']) assert.equal(edit(kind,name).state.error,true);
  const dir=mkdtempSync(join(tmpdir(),'preset-name-'));
  try {
    const result=spawnSync(process.execPath,[cli.pathname,'save',name,'https://youtu.be/x'],{env:{...process.env,HOME:dir,HERDR_PLUGIN_CONFIG_DIR:dir,HERDR_BIN_PATH:'/nonexistent-test-herdr'},encoding:'utf8'});
    assert.equal(result.status,1); assert.match(result.stderr,/reserved/i);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('URL resolution never looks up inherited preset properties',()=>{
  const cfg={presets:Object.create({inherited:'https://youtu.be/no'})};
  for(const name of ['constructor','toString','__proto__','inherited']) assert.throws(()=>resolveUrl(name,cfg));
  cfg.presets.own='https://youtu.be/yes'; assert.equal(resolveUrl('own',cfg),cfg.presets.own);
});
test('URL editor normalizes schemeless YouTube URLs and accepts only HTTP(S)',()=>{
  for(const text of ['youtube.com/watch?v=x','youtu.be/x','www.youtube.com/watch?v=x']) assert.equal(edit('preset-url',text).state.cfg.presets['1'],`https://${text}`);
  for(const text of ['https://example.com/video','http://example.com/video']) assert.equal(edit('preset-url',text).state.cfg.presets['1'],text);
});
test('compact resize, reorder and delete always render the selected preset',()=>{
  let s=makeState();
  for(const height of [20,19,20,18,16,14]) for(const action of [null,'J','delete']) {
    if(action==='J' && rows(s).filter(r=>r.name).at(-1)?.name!==rows(s)[s.cursor].name) {
      s=runAction(s,3);s=reduce(reduce(s,'down').state,'enter').state;s=reduce(s,'escape').state;
    }
    if(action==='delete') {
      s=runAction(s,4);s=reduce(reduce(s,'right').state,'enter').state;
    }
    const out=render(s,{height,color:false}); const selected=rows(s)[s.cursor];
    assert.ok(out.split('\n').length<=height,`height ${height}`);
    if(selected.name) assert.ok(out.includes(`▸ ${selected.name}`),`height ${height}, ${selected.name}`);
    if(!Object.keys(s.cfg.presets).length) s=makeState();
  }
});
test('every preset stays visible through 20 -> 19 -> 20 resize and tiny heights',()=>{
  for(let index=0;index<12;index++) {
    const s=initialState({...DEFAULTS,presets:Object.fromEntries(Array.from({length:12},(_,i)=>[`p${i}`,'https://youtu.be/x']))});
    s.cursor=rows(s).findIndex(r=>r.name===`p${index}`);
    for(const height of [20,19,20,18,14,13,12]) {
      const out=render(s,{height,color:false});
      assert.ok(out.split('\n').length<=height,`height ${height}, index ${index}`);
      assert.ok(out.includes(`▸ p${index}`),`height ${height}, index ${index}`);
    }
  }
});

test('explicit order survives integer-like names, rename, persistence and list',()=>{
  let s=runAction(makeState(),3);s=reduce(reduce(s,'down').state,'enter').state;
  assert.deepEqual(rows(s).filter(r=>r.name).map(r=>r.name),['2','1','a']);
  assert.deepEqual(s.cfg.presetOrder,['2','1','a']);
  s=runAction(s,1); s.input.text='b'; s=reduce(s,'enter').state;
  assert.deepEqual(s.cfg.presetOrder,['2','b','a']);
  const dir=mkdtempSync(join(tmpdir(),'preset-order-')); const opts={home:dir,env:{HERDR_PLUGIN_CONFIG_DIR:dir},queryHerdr:false};
  try {
    saveConfig(s.cfg,opts); assert.deepEqual(loadConfig(opts).presetOrder,['2','b','a']);
    const result=spawnSync(process.execPath,[cli.pathname,'list'],{env:{...process.env,HOME:dir,HERDR_PLUGIN_CONFIG_DIR:dir,HERDR_BIN_PATH:'/nonexistent-test-herdr'},encoding:'utf8'});
    assert.equal(result.status,0); assert.deepEqual(result.stdout.trim().split('\n').map(l=>l.split('  ')[0]),['2','b','a']);
    const cfg={...s.cfg,presetOrder:['a','unknown','a']}; saveConfig(cfg,opts);
    assert.deepEqual(loadConfig(opts).presetOrder,['a','2','b']);
    delete cfg.presetOrder; writeFileSync(join(dir,'config.json'),JSON.stringify(cfg));
    assert.deepEqual(loadConfig(opts).presetOrder,Object.keys(cfg.presets));
    assert.ok(JSON.parse(readFileSync(join(dir,'config.json'),'utf8')).presets);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('trickling socket has an absolute deadline',async()=>{
  const dir=mkdtempSync(join(tmpdir(),'popup-trickle-')); const path=join(dir,'api.sock');
  const server=createServer(socket=>{
    const interval=setInterval(()=>socket.write(' '),5);
    const stop=setTimeout(()=>socket.end(),350);
    socket.on('close',()=>{clearInterval(interval);clearTimeout(stop);});
    socket.on('error',()=>{});
  });
  await new Promise(resolve=>server.listen(path,resolve));
  try {
    let fallback=0; const start=performance.now();
    await openMenu({presetCount:3,env:{HERDR_SOCKET_PATH:path},timeout:40,exec:()=>{fallback++;}});
    assert.equal(fallback,1); assert.ok(performance.now()-start<250,'trickling data extended deadline');
  } finally {await new Promise(resolve=>server.close(resolve));rmSync(dir,{recursive:true,force:true});}
});
test('hanging fallback is killed and reports a nonzero clear failure',()=>{
  const dir=mkdtempSync(join(tmpdir(),'popup-hang-')); const fake=join(dir,'fake-herdr');
  writeFileSync(fake,`#!${process.execPath}\nprocess.on('SIGTERM',()=>{});setInterval(()=>{},1000);\n`,{mode:0o755});
  try {
    const script=`import {openMenu} from ${JSON.stringify(new URL('../lib/popup.mjs',import.meta.url).href)};try {await openMenu({timeout:40,env:{HERDR_BIN_PATH:${JSON.stringify(fake)}}});}catch(e){console.error(e.message);process.exitCode=1;}`;
    const result=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',timeout:1200,killSignal:'SIGKILL'});
    assert.equal(result.error,undefined); assert.equal(result.status,1); assert.match(result.stderr,/Failed to open menu/i);
  } finally {rmSync(dir,{recursive:true,force:true});}
});
test('configs saved with 1440p or 4K load as 1080p; set quality rejects them',async()=>{
  const { loadConfig } = await import('../lib/config.mjs');
  const dir=mkdtempSync(join(tmpdir(),'quality-cap-')); const opts={home:dir,env:{HERDR_PLUGIN_CONFIG_DIR:dir},queryHerdr:false};
  try {
    for (const [saved, loaded] of [[3840,1920],[2560,1920],[1920,1920],[1280,1280],['x',1920]]) {
      writeFileSync(join(dir,'config.json'),JSON.stringify({width:saved,presets:{}}));
      assert.equal(loadConfig(opts).width,loaded);
    }
    const r=spawnSync(process.execPath,[cli.pathname,'set','quality','4K','--tty','/dev/vbg-test-no-such-tty'],{env:{...process.env,HERDR_PLUGIN_CONFIG_DIR:dir},encoding:'utf8'});
    assert.notEqual(r.status,0); assert.match(r.stderr,/720p or 1080p/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
test('frame rate 60 is shown as the video rate and set by "video"',()=>{
  assert.deepEqual(CHOICES_FPS().values.map(CHOICES_FPS().label),['24 fps','30 fps','video']);
  const dir=mkdtempSync(join(tmpdir(),'fps-video-'));
  try {
    const r=spawnSync(process.execPath,[cli.pathname,'set','fps','video','--tty','/dev/vbg-test-no-such-tty'],{env:{...process.env,HOME:dir,HERDR_PLUGIN_CONFIG_DIR:dir,HERDR_BIN_PATH:'/nonexistent-test-herdr'},encoding:'utf8'});
    assert.equal(r.status,0,r.stderr);
    assert.equal(JSON.parse(readFileSync(join(dir,'config.json'),'utf8')).fps,60);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});
