import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLUGIN_ID } from '../lib/config.mjs';

test('socket popup sends schema-shaped newline JSON, accepts fragmented response, no CLI',async()=>{
  const {openMenu}=await import('../lib/popup.mjs');
  const dir=mkdtempSync(join(tmpdir(),'video-popup-')); const path=join(dir,'api.sock');
  let request;
  const server=createServer(socket=>{
    let data=''; socket.on('data',chunk=>{
      data+=chunk; if(!data.includes('\n')) return;
      request=JSON.parse(data.trim());
      socket.write('{"id":'+JSON.stringify(request.id)+',"result":');
      setTimeout(()=>socket.end('{}}\n'),5);
    });
  });
  await new Promise(resolve=>server.listen(path,resolve));
  try {
    await openMenu({presetCount:12,env:{HERDR_SOCKET_PATH:path},exec:()=>assert.fail('CLI fallback')});
    assert.deepEqual(request,{id:'video-background-menu',method:'plugin.pane.open',params:{plugin_id:PLUGIN_ID,entrypoint:'menu',placement:'popup',width:70,height:33,focus:true}});
  } finally { await new Promise(resolve=>server.close(resolve)); rmSync(dir,{recursive:true,force:true}); }
});
for(const mode of ['missing','error','malformed','closed','timeout']) test(`socket ${mode} falls back to manifest CLI`,async()=>{
  const {openMenu}=await import('../lib/popup.mjs');
  const dir=mkdtempSync(join(tmpdir(),'video-popup-')); const path=join(dir,'api.sock');
  const server=createServer(socket=>socket.on('data',data=>{
    if(mode==='error') socket.end(JSON.stringify({id:JSON.parse(data).id,error:{code:'failed',message:'no'}})+'\n');
    if(mode==='malformed') socket.end('bad\n');
    if(mode==='closed') socket.end();
  }));
  if(mode!=='missing') await new Promise(resolve=>server.listen(path,resolve));
  const calls=[];
  try {
    await openMenu({presetCount:12,env:{HERDR_SOCKET_PATH:path,HERDR_BIN_PATH:'/fake/herdr'},timeout:30,exec:(...args)=>calls.push(args)});
    assert.deepEqual(calls,[['/fake/herdr',['plugin','pane','open','--plugin',PLUGIN_ID,'--entrypoint','menu'],{stdio:'inherit',timeout:30,killSignal:'SIGKILL'}]]);
  } finally { if(server.listening) await new Promise(resolve=>server.close(resolve)); rmSync(dir,{recursive:true,force:true}); }
});
