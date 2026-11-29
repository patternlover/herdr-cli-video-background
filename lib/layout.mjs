// Box chrome (6) + fixed model rows (13); empty presets use one placeholder.
export const FIXED_MENU_ROWS = 19;
export const menuRows = presetCount => FIXED_MENU_ROWS + Math.max(1, presetCount);
export const menuHeight = presetCount => Math.max(26, Math.min(40, menuRows(presetCount) + 2));

// Compact chrome: title (1), fixed actions (8), message/footer/border (3).
// Keep the same preset window in both modes; only decoration is removed.
export function presetBudget(height) {
  const compact = height < FIXED_MENU_ROWS + 1;
  const title = height >= 13;
  return {compact,title,capacity:Math.max(1,height-(compact ? 11+Number(title) : FIXED_MENU_ROWS))};
}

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
