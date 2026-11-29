// Status/gap/message/footer (4) + fixed model rows (13). No inner frame.
export const FIXED_MENU_ROWS = 17;
export const menuRows = (presetCount, action = false) => FIXED_MENU_ROWS + Math.max(1, presetCount) + Number(action);
// Reserve the inline action row, plus herdr's two outer border rows.
export const menuHeight = presetCount => Math.max(26, Math.min(40, menuRows(presetCount, true) + 2));

// Compact: eight fixed actions, message/footer, optional status, action bar.
export function presetBudget(height, action = false) {
  const compact = height < FIXED_MENU_ROWS + 1 + Number(action);
  const status = height >= 12 + Number(action);
  return {compact,status,capacity:Math.max(1,height-(compact ? 10+Number(status) : FIXED_MENU_ROWS)-Number(action))};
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
