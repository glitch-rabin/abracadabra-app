// Helpers that run inside the page, for checks of the look: a colour as numbers, one colour laid over another,
// and how well two can be told apart. Put `${COLOURS}` at the start of what a check runs in the page.
export const COLOURS = `
  // A colour as the page reports it: "rgb(1, 2, 3)", "rgba(1, 2, 3, 0.5)" or, for a mixed colour, "color(srgb 0.1 0.2 0.3 / 0.5)".
  const parse = (text) => {
    const mixed = /color\\(srgb\\s+([^)]+)\\)/.exec(text || "");
    if (mixed) { const [r, g, b, a = 1] = mixed[1].split(/[\\s\\/]+/).filter(Boolean).map(Number); return { r: r * 255, g: g * 255, b: b * 255, a }; }
    const found = /rgba?\\(([^)]+)\\)/.exec(text || "");
    if (!found) return null;
    const [r, g, b, a = 1] = found[1].split(/[,\\s\\/]+/).filter(Boolean).map(Number);
    return { r, g, b, a };
  };
  const tonesIn = (text) => ((text || "").match(/(?:rgba?|color)\\([^)]+\\)/g) || []).map(parse).filter(Boolean);
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const light = ({ r, g, b }) => { const part = (value) => { const v = value / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * part(r) + 0.7152 * part(g) + 0.0722 * part(b); };
  const apart = (one, two) => { const [hi, lo] = [light(one), light(two)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
  /**
   * The colour behind a thing: every see-through layer under it, laid on top of each other. At the very
   * bottom is the window's own colour. (In the Mac window the list has no backing of the page's: there the
   * Mac's own material is behind it, which is about the window's colour, in light and in dark.)
   */
  const ground = (node) => {
    const probe = document.createElement("i"); probe.style.color = "var(--window)"; document.body.append(probe);
    const bottom = parse(getComputedStyle(probe).color); probe.remove();
    const layers = [];
    for (let at = node; at; at = at.parentElement) { const paint = parse(getComputedStyle(at).backgroundColor); if (paint && paint.a > 0) layers.unshift(paint); }
    return layers.reduce((under, top) => over(top, under), bottom);
  };
`;
