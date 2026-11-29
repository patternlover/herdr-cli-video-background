import { connect } from 'node:net';
import { execFileSync } from 'node:child_process';
import { PLUGIN_ID } from './config.mjs';
import { menuHeight } from './layout.mjs';

export async function openMenu({presetCount, env=process.env, exec=execFileSync, timeout=2000} = {}) {
  const request = {
    id:'video-background-menu', method:'plugin.pane.open',
    params:{plugin_id:PLUGIN_ID,entrypoint:'menu',placement:'popup',width:70,height:menuHeight(presetCount),focus:true},
  };
  try {
    if (!env.HERDR_SOCKET_PATH) throw Error('No herdr socket');
    await new Promise((resolve,reject) => {
      const socket = connect(env.HERDR_SOCKET_PATH);
      let data='', settled=false;
      const finish = error => {
        if (settled) return;
        settled=true; clearTimeout(deadline); socket.destroy();
        if (error) reject(error); else resolve();
      };
      const deadline = setTimeout(() => finish(Error('Socket deadline exceeded')),timeout);
      socket.on('connect',() => socket.write(JSON.stringify(request)+'\n'));
      socket.on('error',finish);
      socket.on('end',() => finish(Error('Socket closed without response')));
      socket.on('data',chunk => {
        data+=chunk;
        if (data.length > 1024*1024) { finish(Error('Oversized socket response')); return; }
        let newline;
        while ((newline=data.indexOf('\n')) >= 0) {
          const line=data.slice(0,newline); data=data.slice(newline+1);
          try {
            const response=JSON.parse(line);
            if (response.id !== request.id) continue;
            if (response.error || !Object.hasOwn(response,'result')) throw Error(response.error?.message ?? 'Invalid socket response');
            finish(); return;
          } catch (err) { finish(err); return; }
        }
      });
    });
  } catch {
    try {
      exec(env.HERDR_BIN_PATH ?? 'herdr',['plugin','pane','open','--plugin',PLUGIN_ID,'--entrypoint','menu'],{stdio:'inherit',timeout,killSignal:'SIGKILL'});
    } catch (err) { throw new Error(`Failed to open menu: ${err.message}`,{cause:err}); }
  }
}
