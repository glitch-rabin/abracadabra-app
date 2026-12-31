import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "../../server/tests/helpers.mjs";
import { needsTheTool } from "./window.mjs";
import { calmServer, look, steps, CALM } from "./calm.mjs";

let calm;
before(async () => {
  needsTheTool();
  calm = await calmServer();
});
after(async () => {
  await calm?.stop();
});

const sky = () => import("../../web/ui/sky.js");
const LAYER = `(/\\/([a-z0-9-]+)\\.webp/i.exec(getComputedStyle(document.querySelector("#wallpaper-layer")).backgroundImage)?.[1] || "")`;

test("Dynamic Sky follows the clock: 05–09 dawn, 09–17 sand (light) or kyoto (dark), 17–21 dawn, 21–05 night", async () => {
  const { skyPhaseAt, skyFile } = await sky();
  const want = (h, light) => ((h >= 5 && h < 9) || (h >= 17 && h < 21) ? "dawn" : h >= 9 && h < 17 ? (light ? "sand" : "kyoto") : "night");
  for (let h = 0; h < 24; h++) for (const light of [true, false]) assert.equal(skyFile(skyPhaseAt(new Date(2026, 10, 28, h, 30)), light), want(h, light), `${h}:30`);
});

test("the pre-paint table in index.html is the same table", async () => {
  const html = fs.readFileSync(path.join(root, "web/index.html"), "utf8");
  assert.deepEqual(JSON.parse(/const SKY = (\[[^\]]*\])/.exec(html)?.[1] || "null"), (await sky()).SKY_HOURS);
});

test("no Dynamic Sky rule names cobalt.webp or dusk.webp", async () => {
  const texts = await look(calm.s, calm.rooms.one, `(() => { ${CALM} return cssRules().filter((r) => r.selector.includes('[data-wallpaper="sky"]')).map((r) => r.text); })()`);
  assert.ok(texts.length >= 4);
  assert.deepEqual(texts.filter((t) => /cobalt\.webp|dusk\.webp/.test(t)), []);
});

test("the drawn layer shows the table's file for each phase, in light, dark and Auto", async () => {
  const seen = await look(calm.s, calm.rooms.one, `(() => { const r = document.documentElement, out = {}; r.dataset.wallpaper = "sky"; for (const t of ["light", "dark", ""]) { if (t) r.dataset.theme = t; else delete r.dataset.theme; for (const p of ["dawn", "day", "night"]) { r.dataset.skyPhase = p; out[(t || "auto") + " " + p] = ${LAYER}; } } out.light = matchMedia("(prefers-color-scheme: light)").matches; return out; })()`);
  const day = seen.light ? "sand" : "kyoto";
  assert.deepEqual(seen, { "light dawn": "dawn", "light day": "sand", "light night": "night", "dark dawn": "dawn", "dark day": "kyoto", "dark night": "night", "auto dawn": "dawn", "auto day": day, "auto night": "night", light: seen.light });
});

test("at this hour the page draws the table's phase", async () => {
  const flow = steps(`localStorage.setItem("abracadabra.prefs", JSON.stringify({ wallpaper: "sky" })); if (!sessionStorage.getItem("sky")) { sessionStorage.setItem("sky", "1"); location.reload(); }`);
  const seen = await look(calm.s, calm.rooms.one, `({ phase: document.documentElement.dataset.skyPhase, hour: new Date().getHours() })`, { flow, wait: 2600 });
  assert.equal(seen.phase, (await sky()).SKY_HOURS[seen.hour]);
});

test("a window that saved its look before the rename keeps it: the old place is read while the new one holds nothing", async () => {
  // The app's old code name (crosstalk) is still the name of what an older window saved on this Mac.
  const flow = steps(`localStorage.removeItem("abracadabra.prefs"); localStorage.setItem("crosstalk.prefs", JSON.stringify({ wallpaper: "sky", theme: "dark" })); if (!sessionStorage.getItem("before")) { sessionStorage.setItem("before", "1"); location.reload(); }`);
  const seen = await look(calm.s, calm.rooms.one, `({ wallpaper: document.documentElement.dataset.wallpaper, theme: document.documentElement.dataset.theme })`, { flow, wait: 2600 });
  assert.deepEqual(seen, { wallpaper: "sky", theme: "dark" });
});

test("Cobalt and Dusk, picked by hand, are drawn at 45% saturation", async () => {
  const filters = await look(calm.s, calm.rooms.one, `["cobalt", "dusk"].map((w) => { document.documentElement.dataset.wallpaper = w; return getComputedStyle(document.querySelector("#wallpaper-layer")).filter; })`);
  for (const filter of filters) assert.match(filter, /saturate\(0\.45\)/);
});

test("Auto: every light photo tint has a twin under prefers-color-scheme: light", async () => {
  assert.deepEqual(await look(calm.s, calm.rooms.one, `(() => { ${CALM} return lightTwinsMissing(); })()`), []);
});
