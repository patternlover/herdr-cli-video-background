import { CHOICES } from './config.mjs';

export function rows(state) {
  const { cfg } = state;
  return [
    { section:'VIDEO' },
    { id:'last', label:'Play last video', enabled:!!cfg.last },
    { id:'url', label:'Play YouTube URL…' }, { id:'stop', label:'Stop' }, {},
    { section:'PRESETS' },
    ...Object.keys(cfg.presets).map(name => ({ id:`preset:${name}`, label:name, name })),
    ...(!Object.keys(cfg.presets).length ? [{ label:'No presets yet', enabled:false }] : []),
    { id:'save', label:'Save current as preset…', enabled:!!cfg.last }, {},
    { section:'LOOK' },
    ...Object.keys(CHOICES).map((id,i) => ({id,label:['Quality','Blur','Brightness','Frame rate'][i]})),
  ];
}
const selectable = r => !!r.id && r.enabled !== false;
export function initialState(cfg, status = {}) {
  const state = { cfg: { ...cfg, presets:{...cfg.presets} }, playing:!!status.playing, cursor:0, input:null, message:'', error:false };
  state.cursor = rows(state).findIndex(selectable); return state;
}
export function reduce(previous, key) {
  const state = { ...previous, cfg:{...previous.cfg,presets:{...previous.cfg.presets}}, input:previous.input ? {...previous.input} : null };
  const effects = [];
  const result = () => ({state,effects});
  const save = () => effects.push({type:'save-config',cfg:state.cfg});
  if (key === 'ctrl+c') { effects.push({type:'close'}); return result(); }
  if (state.input) {
    const input = state.input;
    if (key === 'escape' || (input.kind === 'delete' && key === 'n')) state.input = null;
    else if (input.kind === 'delete') {
      if (key === 'y') {
        delete state.cfg.presets[input.name]; state.input = null; state.message = `Deleted ${input.name}`; save();
        state.cursor = Math.min(state.cursor,rows(state).length-1);
      }
    } else if (key === 'backspace') input.text = [...input.text].slice(0,-1).join('');
    else if (key === 'enter') {
      const text = input.text.trim();
      if (text) {
        if (input.kind === 'url') effects.push({type:'play',input:text});
        else { state.cfg.presets[text] = state.cfg.last; state.message = `Saved ${text}`; save(); }
        state.input = null;
      }
    } else if (!['up','down','left','right'].includes(key) && !/[\x00-\x1f\x7f]/.test(key)) input.text += key;
    return result();
  }
  if (key === 'escape' || key === 'q') { effects.push({type:'close'}); return result(); }
  const list = rows(state);
  if (['up','down','j','k'].includes(key)) {
    const step = key === 'up' || key === 'k' ? -1 : 1;
    do { state.cursor = (state.cursor+step+list.length)%list.length; } while (!selectable(list[state.cursor]));
    return result();
  }
  const row = list[state.cursor];
  if (key === 's') effects.push({type:'stop'});
  else if (/^[1-9]$/.test(key)) {
    const name = Object.keys(state.cfg.presets)[Number(key)-1];
    if (name) effects.push({type:'play',input:name});
  } else if (key === 'd' && row.name) state.input = {kind:'delete',name:row.name};
  else if (CHOICES[row.id] && ['left','right','h','l','enter'].includes(key)) {
    const { key:field, values } = CHOICES[row.id];
    const step = key === 'left' || key === 'h' ? -1 : 1;
    const index = values.indexOf(state.cfg[field]);
    state.cfg[field] = values[(index < 0 ? 0 : index+step+values.length)%values.length];
    save();
    if (state.playing) { state.message = 'Applying…'; effects.push({type:'restart-debounced'}); }
  } else if (key === 'enter' && selectable(row)) {
    if (row.id === 'last') effects.push({type:'play',input:'--last'});
    if (row.name) effects.push({type:'play',input:row.name});
    if (row.id === 'stop') effects.push({type:'stop'});
    if (row.id === 'url' || row.id === 'save') state.input = {kind:row.id,text:''};
  }
  return result();
}
// Terminal content is data, never terminal control sequences. One-cell glyphs
// also keep names containing wide characters from breaking the box geometry.
const clean = value => [...String(value ?? '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x1f\x7f-\x9f]/g,' ')].map(c => /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}|\p{Mark}/u.test(c) ? '?' : c).join('');
const cut = (text,n) => { const chars = [...clean(text)]; return chars.length > n ? chars.slice(0,Math.max(0,n-1)).join('')+'…' : chars.join(''); };
const pad = (text,n) => { const value = cut(text,n); return value+' '.repeat(Math.max(0,n-[...value].length)); };
export function render(state, { width=60, height=26, color=true } = {}) {
  const w = Math.min(60,Math.max(40,width));
  const inside = w-2;
  const margin = ' '.repeat(Math.max(0,Math.floor((width-w)/2)));
  const paint = (s,kind) => {
    if (!color) return s;
    const codes = { border:'38;2;118;129;134', accent:'38;2;167;152;215', selected:'48;2;58;48;85;38;2;222;224;225', section:'1;38;2;157;165;169', dim:'38;2;126;136;142', error:'38;2;230;120;120' };
    return `\x1b[${codes[kind]}m${s}\x1b[0m`;
  };
  const line = (text='',kind) => margin+paint('│','border')+(kind ? paint(pad(text,inside),kind) : pad(text,inside))+paint('│','border');
  const pair = (left,right,indent=2) => {
    const available = inside-indent-2;
    const r = cut(right,available-12);
    const l = cut(left,available-[...r].length-1);
    return ' '.repeat(indent)+l+' '.repeat(Math.max(1,available-[...l].length-[...r].length))+r+'  ';
  };
  const current = Object.keys(state.cfg.presets).find(n => state.cfg.presets[n] === state.cfg.last) ?? state.cfg.last ?? '';
  const quality = CHOICES.quality.label(state.cfg.width);
  const lines = [margin+paint('╭─ Video background '+ '─'.repeat(w-21)+'╮','accent'),line(pair(state.playing ? `● Playing ${current}` : '○ Stopped',`${quality} · ${state.cfg.fps} fps`),state.playing?'accent':'dim'),line()];
  const list = rows(state);
  // Keep the cursor visible when the popup is short or has many presets.
  const capacity = Math.max(1,height-8);
  let offset = Math.max(0,state.cursor-capacity+1);
  if (list.length <= capacity) offset = 0;
  for (let i=offset;i<Math.min(list.length,offset+capacity);i++) {
    const r = list[i];
    if (r.section) { lines.push(line('  '+r.section,'section')); continue; }
    if (!r.label) { lines.push(line()); continue; }
    let right = '';
    if (r.id === 'last') right = current;
    if (r.name && state.playing && state.cfg.presets[r.name] === state.cfg.last) right = '●';
    if (CHOICES[r.id]) {
      const choice = CHOICES[r.id]; const value = state.cfg[choice.key];
      let bar = '';
      if (r.id === 'blur' || r.id === 'brightness') {
        const cells = r.id === 'blur' ? value : CHOICES.brightness.values.indexOf(value);
        bar = '■'.repeat(Math.max(0,Math.min(8,cells)))+'□'.repeat(Math.max(0,8-cells))+'  ';
      }
      right = `‹ ${bar}${choice.label(value)} ›`;
    }
    const text = pair(r.label,right,3);
    if (i === state.cursor) {
      const selected = ' ▸ '+text.slice(3);
      // Keep cursor marker violet, while preserving the row background.
      const body = color ? paint(pad(selected,inside),'selected').replace('▸', '\x1b[38;2;167;152;215m▸\x1b[38;2;222;224;225m') : pad(selected,inside);
      lines.push(margin+paint('│','border')+body+paint('│','border'));
    } else lines.push(line(text,r.enabled === false ? 'dim' : undefined));
  }
  let message = state.message;
  if (state.input) message = state.input.kind === 'delete' ? `Delete ${state.input.name}? y/n` : `${state.input.kind === 'url' ? 'YouTube URL' : 'Preset name'}: ${state.input.text}`;
  lines.push(line('  '+cut(message,inside-4),state.error?'error':'dim'));
  lines.push(line('  '+(inside < 45 ? '↑↓ move  ←→ change  ⏎ select  esc' : '↑↓ move   ←→ change   ⏎ select   esc'),'dim'));
  lines.push(margin+paint('╰'+'─'.repeat(w-2)+'╯','border'));
  const top = Math.max(0,Math.floor((height-lines.length)/2));
  return [...Array(top).fill(''),...lines].join('\n');
}
