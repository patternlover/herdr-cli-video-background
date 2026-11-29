import { loadConfig, saveConfig } from './config.mjs';
import * as control from './control.mjs';
import { initialState, reduce, render, rows } from './menu-model.mjs';
import { createDecoder } from './keys.mjs';

// Dependencies are injectable for isolated terminal tests; normal CLI use keeps
// the existing per-tty process control unchanged.
export async function menu({ args = [], input = process.stdin, output = process.stdout, controls = control, config = { loadConfig, saveConfig }, delay = 600 } = {}) {
  const tty = controls.resolveTty(args);
  let state = initialState(config.loadConfig(), controls.status(tty));
  const decoder = createDecoder();
  let closed = false;
  const lifetime = new AbortController();
  let restartTimer, escapeTimer, messageTimer;
  let queue = Promise.resolve();
  const color = !Object.hasOwn(process.env,'NO_COLOR');
  const raw = input.isRaw;
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const draw = () => {
    if (closed) return;
    const frame = render(state,{width:output.columns || 60,height:output.rows || 26,color});
    output.write('\x1b[H'+frame.split('\n').map(l => l+'\x1b[K').join('\r\n')+'\x1b[J');
    if (state.input && state.input.kind !== 'delete') {
      const lines = frame.replace(/\x1b\[[0-9;]*m/g,'').split('\n');
      const row = lines.findIndex(line => /(?:YouTube URL|Preset name): /.test(line));
      if (row >= 0) {
        const column = [...lines[row].slice(0,lines[row].lastIndexOf('│')).trimEnd()].length+1;
        output.write(`\x1b[${row+1};${column}H\x1b[?25h`);
      }
    } else output.write('\x1b[?25l');
  };
  const note = (message,error=false) => {
    if (closed) return;
    state = {...state,message,error}; clearTimeout(messageTimer);
    messageTimer = setTimeout(() => { state = {...state,message:'',error:false}; draw(); },5000);
    draw();
  };
  const cancelRestart = () => { clearTimeout(restartTimer); restartTimer = null; };
  const close = () => {
    if (closed) return;
    closed = true; lifetime.abort(); cancelRestart(); clearTimeout(escapeTimer); clearTimeout(messageTimer);
    input.off('data',onData); input.off('end',close); input.off('error',onError);
    process.off('SIGWINCH',draw);
    process.off('uncaughtExceptionMonitor',close);
    for (const sig of ['SIGINT','SIGTERM','SIGHUP']) process.off(sig,close);
    try { input.setRawMode?.(!!raw); } finally {
      input.pause(); output.write('\x1b[?2004l\x1b[?25h\x1b[?1049l'); finish();
    }
  };
  const refresh = () => {
    const latest = config.loadConfig();
    state = {...state,cfg:latest,playing:controls.status(tty).playing};
  };
  const enqueue = task => {
    queue = queue.then(async () => { if (!closed) await task(); }).catch(err => note(`Error: ${err.message}`,true));
  };
  const effects = list => {
    for (const effect of list) {
      if (effect.type === 'close') { close(); return; }
      if (effect.type === 'save-config') config.saveConfig(effect.cfg);
      if (effect.type === 'restart-debounced') {
        cancelRestart();
        restartTimer = setTimeout(() => {
          restartTimer = null;
          enqueue(async () => {
            if (!controls.status(tty).playing) { refresh(); draw(); return; }
            await controls.start('--last',['--tty',tty],{signal:lifetime.signal});
            if (!closed) { refresh(); note('Restarted with new settings'); }
          });
        },delay);
      }
      if (effect.type === 'play' || effect.type === 'stop') {
        cancelRestart();
        enqueue(async () => {
          if (effect.type === 'play') {
            const result = await controls.start(effect.input,['--tty',tty],{signal:lifetime.signal});
            if (closed || !result) return;
            const {url} = result;
            refresh();
            const name = Object.keys(state.cfg.presets).find(n => state.cfg.presets[n] === url) ?? url;
            note(`Playing ${name}, first frame in about 10 s`);
          } else {
            await controls.stop(tty);
            if (!closed) { refresh(); note('Stopped'); }
          }
        });
      }
    }
  };
  const dispatch = keys => {
    for (const key of keys) {
      if (closed) return;
      try {
        const previousMessage = state.message;
        // Reload immediately before any potential write, not from the snapshot
        // captured when the popup (or inline editor) was opened.
        const maySave = state.input ? key === 'enter' || (state.input.kind === 'delete' && key === 'y') : ['left','right','h','l','enter','J','K','shift+up','shift+down'].includes(key);
        if (maySave) {
          const id = rows(state)[state.cursor]?.id;
          state = {...state,cfg:config.loadConfig()};
          const list = rows(state);
          const index = list.findIndex(r => r.id === id);
          state.cursor = index >= 0 ? index : list.findIndex(r => r.id && r.enabled !== false);
        }
        const result = reduce(state,key); state = result.state; effects(result.effects);
        if (!closed && state.message && state.message !== previousMessage) note(state.message,state.error);
      }
      catch (err) { note(`Error: ${err.message}`,true); }
    }
    draw();
  };
  function onData(chunk) {
    clearTimeout(escapeTimer);
    dispatch(decoder.feed(chunk));
    escapeTimer = setTimeout(() => dispatch(decoder.flush()),40);
  }
  function onError() { close(); }
  try {
    output.write('\x1b[?1049h\x1b[?25l\x1b[?2004h');
    input.setRawMode?.(true); input.resume();
    input.on('data',onData); input.on('end',close); input.on('error',onError);
    process.on('SIGWINCH',draw);
    process.on('uncaughtExceptionMonitor',close);
    for (const sig of ['SIGINT','SIGTERM','SIGHUP']) process.on(sig,close);
    draw(); await done; await queue;
  } finally { close(); }
}
