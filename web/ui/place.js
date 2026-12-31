/** Popovers from Row 2 open from the box's top edge, never from the button inside it: the words being typed stay in
 * sight. The side panel sits 8 px right of the picker (left only when both cannot fit), next to its row, never over the box. */
export function placeOver(pop, anchor, { side = null, row = null } = {}) {
  const TOP = 36;
  const r = anchor.getBoundingClientRect();
  const box = document.querySelector("#desk .surface").getBoundingClientRect();
  const w = pop.offsetWidth;
  const h = pop.offsetHeight;
  const room = side ? side.offsetWidth + 8 : 0;
  let x = Math.max(8, Math.min(r.left, innerWidth - 8 - w));
  if (side && x + w + room > innerWidth - 8) x = Math.max(8, innerWidth - 8 - w - room);
  let y = box.top - 8 - h;
  if (y < TOP) y = r.bottom + 8;
  y = Math.max(TOP, Math.min(y, innerHeight - 8 - h));
  Object.assign(pop.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
  if (!side) return;
  const sw = side.offsetWidth;
  const sh = side.offsetHeight;
  const rr = (row || pop).getBoundingClientRect();
  let sx = x + w + 8;
  if (sx + sw > innerWidth - 8) sx = Math.max(8, x - 8 - sw);
  let sy = Math.max(TOP, Math.min(rr.top - 10, innerHeight - 8 - sh));
  if (sx < box.right && sx + sw > box.left && sy + sh > box.top - 8) sy = Math.max(TOP, box.top - 8 - sh);
  Object.assign(side.style, { left: `${Math.round(sx)}px`, top: `${Math.round(sy)}px` });
}
