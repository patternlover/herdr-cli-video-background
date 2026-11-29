// Box chrome (6) + fixed model rows (13); empty presets use one placeholder.
export const FIXED_MENU_ROWS = 19;
export const menuRows = presetCount => FIXED_MENU_ROWS + Math.max(1, presetCount);
export const menuHeight = presetCount => Math.max(26, Math.min(40, menuRows(presetCount) + 2));

// Only PRESETS is windowed. Indicators consume slots, never cursor positions.
export function presetWindow(count, cursor, capacity) {
  if (count <= capacity) return {start:0,end:count};
  for (let size = Math.max(1, capacity); size >= 1; size--) {
    const start = Math.max(0, Math.min(count-size, cursor-Math.floor(size/2)));
    const end = start+size;
    if (size + Number(start>0) + Number(end<count) <= capacity) return {start,end};
  }
  return {start:cursor,end:Math.min(count,cursor+1)};
}
