import { StringDecoder } from 'node:string_decoder';

export function createDecoder() {
  const utf8 = new StringDecoder('utf8');
  let pending = '';
  let paste = false;
  function parse(flush = false) {
    const keys = [];
    while (pending) {
      if (pending[0] === '\x1b') {
        const match = pending.match(/^\x1b(?:\[[0-?]*[ -/]*[@-~]|O[A-Z])/);
        if (!match) {
          if (!flush && (pending === '\x1b' || /^\x1b[\[O][0-?]*$/.test(pending))) break;
          pending = pending.slice(1); keys.push('escape'); continue;
        }
        const seq = match[0]; pending = pending.slice(seq.length);
        if (seq === '\x1b[200~') { paste = true; continue; }
        if (seq === '\x1b[201~') { paste = false; continue; }
        const arrow = { A:'up', B:'down', C:'right', D:'left' }[seq.at(-1)];
        if (arrow && !paste) keys.push(/^\x1b\[1;2[AB]$/.test(seq) ? `shift+${arrow}` : arrow);
        continue;
      }
      const ch = [...pending][0]; pending = pending.slice(ch.length);
      if (ch === '\x03') keys.push('ctrl+c');
      else if (ch === '\r' || ch === '\n') { if (!paste) keys.push('enter'); }
      else if (ch === '\x7f' || ch === '\b') keys.push('backspace');
      else if (ch >= ' ' && ch !== '\x7f') keys.push(ch);
    }
    return keys;
  }
  return { feed(chunk) { pending += typeof chunk === 'string' ? chunk : utf8.write(chunk); return parse(); }, flush() { return parse(true); } };
}
export function decodeKeys(chunk) { const d = createDecoder(); return [...d.feed(chunk), ...d.flush()]; }
