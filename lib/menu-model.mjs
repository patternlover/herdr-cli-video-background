import { CHOICES, presetNames, validatePresetName } from './config.mjs';
import { validateUrl } from './control.mjs';
import { presetBudget, presetWindow } from './layout.mjs';

export function rows(state) {
  const { cfg } = state;
  return [
    { section:'VIDEO' },
    { id:'last', label:'Play last video', enabled:!!cfg.last },
    { id:'url', label:'Play YouTube URL…' }, { id:'stop', label:'Stop' }, {},
    { section:'PRESETS' },
    ...presetNames(state.action?.move ? {...cfg,presetOrder:state.action.move} : cfg).map(name => ({ id:`preset:${name}`, label:name, name })),
    ...(!Object.keys(cfg.presets).length ? [{ label:'No presets yet', enabled:false }] : []),
    { id:'save', label:'Save current as preset…', enabled:!!cfg.last }, {},
    { section:'LOOK' },
    ...Object.keys(CHOICES).map((id,i) => ({id,label:['Quality','Blur','Brightness','Frame rate'][i]})),
  ];
}
const selectable = r => !!r.id && r.enabled !== false;
export function initialState(cfg, status = {}) {
  const state = { cfg: { ...cfg, presets:{...cfg.presets}, presetOrder:presetNames(cfg) }, playing:!!status.playing, cursor:0, input:null, action:null, message:status.message ?? '', error:!!status.message };
  state.cursor = rows(state).findIndex(selectable); return state;
}
export function reduce(previous, key) {
  const state = { ...previous, cfg:{...previous.cfg,presets:{...previous.cfg.presets}}, input:previous.input ? {...previous.input} : null, action:previous.action ? {...previous.action} : null };
  state.cfg.presetOrder = presetNames(state.cfg);
  const effects = [];
  const result = () => ({state,effects});
  const save = () => {
    state.cfg.presetOrder = presetNames(state.cfg);
    effects.push({type:'save-config',cfg:state.cfg});
  };
  const listNow = rows(state);
  if (!selectable(listNow[state.cursor] ?? {})) state.cursor = listNow.findIndex(selectable);
  if (key === 'ctrl+c') { effects.push({type:'close'}); return result(); }
  if (state.input) {
    const input = state.input;
    if (input.name && !Object.hasOwn(state.cfg.presets,input.name)) {
      state.input = null; state.action = null; state.message = 'Preset no longer exists'; state.error = true;
      return result();
    }
    if (key === 'escape') { state.input = null; state.message = ''; state.error = false; }
    else if (key === 'backspace') input.text = [...input.text].slice(0,-1).join('');
    else if (key === 'enter') {
      const text = input.text.trim();
      try {
        if (input.kind === 'url' || input.kind === 'preset-url') {
          const url = validateUrl(text);
          if (input.kind === 'url') effects.push({type:'play',input:url});
          else {
            state.cfg.presets[input.name] = url;
            state.message = 'URL saved. Choose Play to start'; save();
          }
        } else {
          validatePresetName(text);
          if (text !== input.name && Object.keys(state.cfg.presets).some(n => n !== input.name && n.toLowerCase() === text.toLowerCase())) throw Error('Name already exists');
          if (input.kind === 'rename') {
            state.cfg.presetOrder = state.cfg.presetOrder.map(n => n === input.name ? text : n);
            state.cfg.presets = Object.fromEntries(Object.entries(state.cfg.presets).map(([n,url]) => [n === input.name ? text : n,url]));
            state.cursor = rows(state).findIndex(r => r.name === text);
            if (state.action) state.action.name = text;
            state.message = `Renamed ${text}`;
          } else { state.cfg.presets[text] = state.cfg.last; state.message = `Saved ${text}`; }
          save();
        }
        state.input = null; state.error = false;
      } catch (err) { state.message = err.message; state.error = true; }
    } else if (!['up','down','left','right','shift+up','shift+down','shift+left','shift+right'].includes(key) && !/[\x00-\x1f\x7f]/.test(key)) input.text += key;
    return result();
  }
  if (state.action) {
    const bar = state.action;
    if (!Object.hasOwn(state.cfg.presets,bar.name)) {
      state.action = null; state.message = 'Preset no longer exists'; state.error = true; return result();
    }
    if (bar.move) {
      // Draft order is separate from cfg: config reloads cannot lose the move,
      // and Escape never writes a stale snapshot back over concurrent edits.
      const names = presetNames({...state.cfg,presetOrder:bar.move});
      const index = names.indexOf(bar.name);
      if (key === 'up' || key === 'down') {
        const next = Math.max(0,Math.min(names.length-1,index+(key === 'up' ? -1 : 1)));
        [names[index],names[next]] = [names[next],names[index]];
        bar.move = names;
      } else if (key === 'enter' || key === 'escape') {
        if (key === 'enter' && names.some((name,i) => name !== state.cfg.presetOrder[i])) {
          state.cfg.presetOrder = names; save();
        }
        delete bar.move;
      }
      state.cursor = rows(state).findIndex(r => r.name === bar.name);
      return result();
    }
    if (key === 'escape') {
      state.action = bar.confirm ? {...bar,confirm:false,index:4} : null;
    } else if (key === 'left' || key === 'right') {
      const step = key === 'left' ? -1 : 1;
      bar.index = Math.max(0,Math.min(bar.confirm ? 1 : 4,bar.index+step));
    } else if (key === 'enter') {
      state.error = false; state.message = '';
      if (bar.confirm) {
        if (bar.index === 0) state.action = {...bar,confirm:false,index:4};
        else {
          delete state.cfg.presets[bar.name]; state.action = null; state.message = `Deleted ${bar.name}`; save();
          const remaining = rows(state);
          state.cursor = Math.min(state.cursor,remaining.findLastIndex(r => r.name));
          if (state.cursor < 0) state.cursor = remaining.findIndex(selectable);
        }
      } else if (bar.index === 0) { effects.push({type:'play',input:bar.name}); state.action = null; }
      else if (bar.index === 1 || bar.index === 2) {
        state.input = {kind:bar.index === 1 ? 'rename' : 'preset-url',name:bar.name,text:bar.index === 1 ? bar.name : state.cfg.presets[bar.name]};
      } else if (bar.index === 4) state.action = {...bar,confirm:true,index:0};
      else if (bar.index === 3) bar.move = presetNames(state.cfg);
    }
    return result();
  }
  if (key === 'escape') { effects.push({type:'close'}); return result(); }
  const list = rows(state);
  if (['up','down'].includes(key)) {
    const step = key === 'up' ? -1 : 1;
    do { state.cursor = (state.cursor+step+list.length)%list.length; } while (!selectable(list[state.cursor]));
    return result();
  }
  const row = list[state.cursor];
  if (CHOICES[row.id] && ['left','right'].includes(key)) {
    const { key:field, values } = CHOICES[row.id];
    const step = key === 'left' ? -1 : 1;
    const index = values.indexOf(state.cfg[field]);
    const value = values[Math.max(0,Math.min(values.length-1,index < 0 ? 0 : index+step))];
    if (value === state.cfg[field]) return result();
    state.cfg[field] = value;
    save();
    if (state.playing) { state.message = 'Applying…'; effects.push({type:'restart-debounced'}); }
  } else if (key === 'enter' && selectable(row)) {
    if (row.id === 'last') effects.push({type:'play',input:'--last'});
    if (row.name) { state.action = {name:row.name,index:0,confirm:false}; state.message = ''; state.error = false; }
    if (row.id === 'stop') effects.push({type:'stop'});
    if (row.id === 'url' || row.id === 'save') state.input = {kind:row.id,text:''};
  }
  return result();
}
// Terminal content is data, never terminal control sequences. One-cell glyphs
// also keep names containing wide characters from breaking the menu geometry.
const clean = value => [...String(value ?? '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'').replace(/[\x00-\x1f\x7f-\x9f]/g,' ')].map(c => c !== '↕' && /[\u1100-\u115f\u2329\u232a\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe6f\uff01-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}|\p{Mark}/u.test(c) ? '?' : c).join('');
const cut = (text,n) => { const chars = [...clean(text)]; return chars.length > n ? chars.slice(0,Math.max(0,n-1)).join('')+'…' : chars.join(''); };
const pad = (text,n) => { const value = cut(text,n); return value+' '.repeat(Math.max(0,n-[...value].length)); };
export function render(state, { width=60, height=26, color=true } = {}) {
  const w = Math.min(64,Math.max(36,width));
  const inside = w-4;
  const margin = ' '.repeat(Math.max(0,Math.floor((width-w)/2)));
  const paint = (s,kind='text',selected=false) => {
    if (!color || !s) return s;
    const codes = { text:'38;2;222;224;225', border:'38;2;118;129;134', accent:'38;2;167;152;215', section:'1;38;2;157;165;169', quiet:'38;2;157;165;169', danger:'38;2;224;138;138', pill:'48;2;167;152;215;38;2;23;19;31', dangerPill:'48;2;224;138;138;38;2;23;19;31', dim:'38;2;126;136;142', error:'38;2;230;120;120' };
    return `\x1b[${selected ? '48;2;58;48;85;' : ''}${codes[kind]}m${s}\x1b[0m`;
  };
  // Fit plain text before adding ANSI, and keep the selection background on
  // every content fragment. Side padding and unselected rows stay transparent.
  const fragments = (parts,selected=false) => {
    let remaining = inside;
    const body = parts.map(([text,kind]) => {
      if (!remaining) return '';
      const fitted = cut(text,remaining);
      remaining -= [...fitted].length;
      return paint(fitted,kind,selected);
    }).join('')+paint(' '.repeat(remaining),'text',selected);
    return margin+'  '+body+'  ';
  };
  const line = (text='',kind) => fragments([[text,kind]]);
  const pair = (left,right,indent=0,kind='text') => {
    const available = inside-indent;
    const r = cut(right,available-12);
    const l = cut(left,available-[...r].length-1);
    return [[' '.repeat(indent)+pad(l,available-[...r].length),kind],[r,'dim']];
  };
  const current = Object.keys(state.cfg.presets).find(n => state.cfg.presets[n] === state.cfg.last) ?? state.cfg.last ?? '';
  const quality = CHOICES.quality.label(state.cfg.width);
  const status = pair(state.playing ? `● Playing ${current}` : '○ Stopped',`${quality} · ${state.cfg.fps === 60 ? 'video fps' : `${state.cfg.fps} fps`}`);
  const statusText = status[0][0];
  const lines = [
    fragments([[statusText.slice(0,1),state.playing?'accent':'dim'],[statusText.slice(1),state.playing?'text':'dim'],status[1]]),
    line(),
  ];
  const list = rows(state);
  const presets = list.filter(r => r.name);
  const {capacity,compact,status:showStatus} = presetBudget(height,!!state.action);
  const selectedPreset = Math.max(0,presets.findIndex(r => r === list[state.cursor]));
  const window = presetWindow(presets.length,selectedPreset,capacity);
  // Below the minimum fixed-content height, drop decoration, not actions.
  if (compact) lines.splice(showStatus ? 1 : 0,showStatus ? 1 : 2);
  for (let i=0;i<list.length;i++) {
    const r = list[i];
    if (compact && !r.id) continue;
    if (r.name) {
      const index = presets.indexOf(r);
      if (index === window.start && window.start > 0 && capacity > 1) lines.push(line(`   ↑ ${window.start} more`,'dim'));
      if (index < window.start || index >= window.end || !capacity) continue;
    }
    if (r.section) {
      lines.push(fragments([[r.section,'section'],['  '+'─'.repeat(inside-r.section.length-2),'border']]));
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
      parts = [[cut(r.label,inside-6),kind],['  ●','accent']];
    } else {
      // Action rows reserve two cursor cells before fitting.
      parts = pair(r.label,r.id === 'last' ? current : '',2,kind);
      parts[0][0] = parts[0][0].slice(2);
      if (selected) parts[1][1] = 'text';
    }
    const moving = r.name && state.action?.name === r.name && state.action.move;
    lines.push(fragments([[moving ? '↕ ' : selected ? '▸ ' : '  ','accent'],...parts],selected));
    if (r.name && state.action?.name === r.name) {
      const bar = state.action;
      if (bar.move) {
        lines.push(line(`  └ Position ${presets.findIndex(p => p.name === r.name)+1} of ${presets.length}`,'dim'));
      } else {
        let connector = '  └ ', gap = '  ', questionGap = '   ';
        const options = bar.confirm ? ['Cancel','Delete'] : ['Play','Rename','URL','Move','Delete'];
        const length = () => connector.length+options.join(gap).length+2;
        // Preserve every action and the pill padding before shortening labels.
        if (!bar.confirm && length() > inside) connector = '  └';
        if (!bar.confirm && length() > inside) options[1] = 'Name';
        if (!bar.confirm && length() > inside) gap = ' ';
        if (bar.confirm) {
          const needed = () => length()+8+[...clean(r.name)].length+questionGap.length;
          if (needed() > inside) connector = '  └';
          if (needed() > inside) questionGap = ' ';
          if (needed() > inside) gap = ' ';
        }
        const parts = [[connector,'dim']];
        if (bar.confirm) {
          const room = inside-length()-questionGap.length;
          parts.push([`Delete ${cut(r.name,room-8)}?`,'text'],[questionGap,'dim']);
        }
        // Pill padding borrows adjacent separator cells, so choosing an action
        // changes color only, never the labels' columns (even at 36 columns).
        if (bar.index !== 0) parts.push([' ','dim']);
        options.forEach((label,i) => {
          const active = i === bar.index;
          const danger = label === 'Delete';
          parts.push([active ? ` ${label} ` : label,active ? (danger ? 'dangerPill' : 'pill') : (danger ? 'danger' : 'quiet')]);
          if (i < options.length-1) parts.push([' '.repeat(gap.length-Number(active)-Number(i+1 === bar.index)),'dim']);
        });
        if (bar.index !== options.length-1) parts.push([' ','dim']);
        lines.push(fragments(parts));
      }
    }
    if (r.name && presets.indexOf(r) === window.end-1 && window.end < presets.length && capacity > (window.start > 0 ? 2 : 1)) lines.push(line(`   ↓ ${presets.length-window.end} more`,'dim'));
  }
  let message = state.message;
  if (state.input) {
    const input = state.input;
    const label = ['url','preset-url'].includes(input.kind) ? 'YouTube URL: ' : 'Preset name: ';
    const text = [...clean(input.text)];
    const available = inside-label.length;
    const tail = text.length > available ? '…'+text.slice(-(available-1)).join('') : text.join('');
    const prompt = label+tail;
    // Reuse the selected row for the editor, leaving validation feedback visible.
    if (state.error) {
      const index = lines.findIndex(l => l.includes('▸'));
      if (index >= 0) lines[index] = line(cut(prompt,inside));
    } else message = prompt;
  }
  lines.push(line(cut(message,inside),state.error?'error':'dim'));
  lines.push(fragments(state.action?.move
    ? [['↑↓','accent'],[' move   ','dim'],['⏎','accent'],[' done   ','dim'],['esc','accent'],[' cancel','dim']]
    : [['↑↓','accent'],[' move   ','dim'],['←→','accent'],[' change   ','dim'],['⏎','accent'],[' select   ','dim'],['esc','accent'],[state.input || state.action ? ' back' : ' close','dim']]));
  const top = Math.max(0,Math.floor((height-lines.length)/2));
  return [...Array(top).fill(''),...lines].join('\n');
}
