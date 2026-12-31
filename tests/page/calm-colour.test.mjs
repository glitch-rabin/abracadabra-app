import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { needsTheTool } from "./window.mjs";
import { calmServer, look, steps, CALM, CLICK, FOCUS, TYPE } from "./calm.mjs";

let calm;
before(async () => {
  needsTheTool();
  calm = await calmServer();
});
after(async () => {
  await calm?.stop();
});

const YELLOW = (q) => `(() => { ${CALM} const at = document.querySelector(${JSON.stringify(q)}); return at ? yellow(at) : ["missing " + ${JSON.stringify(q)}]; })()`;

test("the readers find --you in a background, a border and a shadow, and blue only where it is blue", async () => {
  const fixture = `document.body.insertAdjacentHTML("beforeend", '<div id="calm-fixture"><i id="y1" style="display:block;height:9px;background:var(--you)"></i><i id="y2" style="display:block;height:9px;border:2px solid var(--you)"></i><i id="y3" style="display:block;height:9px;box-shadow:0 2px 4px color-mix(in srgb, var(--you) 70%, transparent)"></i><i id="b1" style="display:block;height:9px;color:#2f6bff">x</i><i id="m1" style="display:block;height:9px;background:#7f9a6b"></i></div>')`;
  const seen = await look(calm.s, calm.rooms.one, `(() => { ${CALM} const f = document.querySelector("#calm-fixture"); return { y: yellow(f), b: blue(f) }; })()`, { flow: steps(fixture) });
  assert.deepEqual(seen, { y: ["i#y1", "i#y2", "i#y3"], b: ["i#b1"] });
});

test("no :focus-visible, selected-row or .switch rule is yellow, the deck's own rules aside", async () => {
  assert.deepEqual(await look(calm.s, calm.rooms.one, `(() => { ${CALM} return yellowRules(); })()`), []);
});

test("the box at rest has no yellow; with words Send is the one yellow; the halo never shows yellow", async () => {
  assert.deepEqual(await look(calm.s, calm.rooms.one, YELLOW("#desk")), []);
  assert.deepEqual(await look(calm.s, calm.rooms.one, YELLOW("#desk"), { flow: steps(TYPE("Hello")) }), ["button#send"]);
  assert.deepEqual(await look(calm.s, calm.rooms.one, `(() => { ${CALM} return yellowPseudo(document.querySelector("#radiance")); })()`, { flow: steps(FOCUS("#input")), still: false }), []);
});

test("the switch, the chip, the ⊕ menu and the crew picker in One and Compare are never yellow, and show no blue", async () => {
  for (const [room, flow] of [[calm.rooms.one, CLICK("#crew-chip")], [calm.rooms.compare, CLICK("#crew-chip")], [calm.rooms.one, CLICK("#box-plus")]]) {
    const seen = await look(calm.s, room, `(() => { ${CALM} const parts = ["#crew-modes", "#crew-chip", "#crew", "#plus-menu"].map((q) => document.querySelector(q)).filter(Boolean); return { y: parts.flatMap(yellow), b: parts.flatMap(blue) }; })()`, { flow: steps(flow) });
    assert.deepEqual(seen, { y: [], b: [] });
  }
});

test("Antigravity's face never sits within 48 px of Send", async () => {
  await calm.s.post(`/api/rooms/${calm.rooms.compare}`, { one: false, to: ["codex", "antigravity"] });
  for (const size of ["1440x900", "700x800"]) {
    const gap = await look(calm.s, calm.rooms.compare, `(() => { const f = document.querySelector('#crew-chip [data-agent="antigravity"]').getBoundingClientRect(); const s = document.querySelector("#send").getBoundingClientRect(); return Math.max(s.left - f.right, f.left - s.right, s.top - f.bottom, f.top - s.bottom); })()`, { size });
    assert.ok(gap >= 48, `${size}: ${gap} px`);
  }
});

test("the Swarm part, the combos and the dots are never yellow, and the Swarm picker shows no blue", async () => {
  const seen = await look(calm.s, calm.rooms.swarm, `(() => { ${CALM} const parts = ["#crew-modes", "#crew-chip", "#crew"].map((q) => document.querySelector(q)); return { y: parts.flatMap(yellow), b: parts.flatMap(blue) }; })()`, { flow: steps(CLICK("#crew-chip")) });
  assert.deepEqual(seen, { y: [], b: [] });
});
