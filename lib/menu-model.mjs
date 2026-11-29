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
  const paint = (s,kind='text',selected=false) => {
    if (!color || !s) return s;
    const codes = { text:'38;2;222;224;225', border:'38;2;118;129;134', accent:'38;2;167;152;215', section:'1;38;2;157;165;169', dim:'38;2;126;136;142', error:'38;2;230;120;120' };
    return `\x1b[${selected ? '48;2;58;48;85;' : ''}${codes[kind]}m${s}\x1b[0m`;
  };
  // Fit plain text before adding ANSI, and keep the selection background on
  // every fragment (including padding). Unselected rows use the default bg.
  const fragments = (parts,selected=false) => {
    let remaining = inside;
    const body = parts.map(([text,kind]) => {
      if (!remaining) return '';
      const fitted = cut(text,remaining);
      remaining -= [...fitted].length;
      return paint(fitted,kind,selected);
    }).join('')+paint(' '.repeat(remaining),'text',selected);
    return margin+paint('│','border')+body+paint('│','border');
  };
  const line = (text='',kind) => fragments([[text,kind]]);
  const pair = (left,right,indent=2,kind='text') => {
    const available = inside-indent-2;
    const r = cut(right,available-12);
    const l = cut(left,available-[...r].length-1);
    return [[' '.repeat(indent)+pad(l,available-[...r].length),kind],[r,'dim']];
  };
  const current = Object.keys(state.cfg.presets).find(n => state.cfg.presets[n] === state.cfg.last) ?? state.cfg.last ?? '';
  const quality = CHOICES.quality.label(state.cfg.width);
  const status = pair(state.playing ? `● Playing ${current}` : '○ Stopped',`${quality} · ${state.cfg.fps} fps`);
  const statusText = status[0][0];
  const lines = [
    margin+paint('╭─ ','border')+paint('Video background','accent')+paint(' '+'─'.repeat(w-21)+'╮','border'),
    fragments([[statusText.slice(0,3),state.playing?'accent':'dim'],[statusText.slice(3),state.playing?'text':'dim'],status[1]]),
    line(),
  ];
  const list = rows(state);
  // Keep the cursor visible when the popup is short or has many presets.
  const capacity = Math.max(1,height-8);
  let offset = Math.max(0,state.cursor-capacity+1);
  if (list.length <= capacity) offset = 0;
  for (let i=offset;i<Math.min(list.length,offset+capacity);i++) {
    const r = list[i];
    if (r.section) {
      lines.push(fragments([['  '+r.section,'section'],['  '+'─'.repeat(inside-r.section.length-6),'border']]));
      continue;
    }
    if (!r.label) { lines.push(line()); continue; }
    const selected = i === state.cursor;
    const kind = r.enabled === false ? 'dim' : 'text';
    let parts;
    if (CHOICES[r.id]) {
      const choice = CHOICES[r.id]; const value = state.cfg[choice.key];
      const label = choice.label(value);
      let content = [[pad(label,13),'text']];
      if (r.id === 'blur' || r.id === 'brightness') {
        const cells = Math.max(0,Math.min(8,r.id === 'blur' ? value : CHOICES.brightness.values.indexOf(value)));
        content = [['■'.repeat(cells),'accent'],['□'.repeat(8-cells),'dim'],['  '+label.padStart(3),'text']];
      }
      parts = [[pad(r.label,14),kind],['‹ ',selected?'accent':'dim'],...content,[' ›',selected?'accent':'dim']];
    } else if (r.name && state.playing && state.cfg.presets[r.name] === state.cfg.last) {
      parts = [[cut(r.label,inside-8),kind],['  ●','accent']];
    } else {
      // Action rows have three cursor cells; reserve them before fitting.
      parts = pair(r.label,r.id === 'last' ? current : '',3,kind);
      parts[0][0] = parts[0][0].slice(3);
      if (selected) parts[1][1] = 'text';
    }
    lines.push(fragments([[selected ? ' ▸ ' : '   ','accent'],...parts],selected));
  }
  let message = state.message;
  if (state.input) message = state.input.kind === 'delete' ? `Delete ${state.input.name}? y/n` : `${state.input.kind === 'url' ? 'YouTube URL' : 'Preset name'}: ${state.input.text}`;
  lines.push(line('  '+cut(message,inside-4),state.error?'error':'dim'));
  const gap = inside < 45 ? '  ' : '   ';
  lines.push(fragments([['  '],['↑↓','accent'],[' move'+gap,'dim'],['←→','accent'],[' change'+gap,'dim'],['⏎','accent'],[' select'+gap,'dim'],['esc','accent'],[inside < 45 ? '' : ' close','dim']]));
  lines.push(margin+paint('╰'+'─'.repeat(w-2)+'╯','border'));
  const top = Math.max(0,Math.floor((height-lines.length)/2));
  return [...Array(top).fill(''),...lines].join('\n');
}
