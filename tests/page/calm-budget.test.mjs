import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { needsTheTool } from "./window.mjs";
import { baseline, calmServer, look, steps, CALM, countAll } from "./calm.mjs";

let calm;
before(async () => {
  needsTheTool();
  calm = await calmServer();
});
after(async () => {
  await calm?.stop();
});

const counts = baseline("counts");

test("the counting rule: a switch counts once; words, hidden parts, text fields and wall tiles do not", async () => {
  const fixture = `document.body.insertAdjacentHTML("beforeend", '<div id="calm-fixture"><div role="radiogroup"><button role="radio">A</button><button role="radio">B</button></div><button>C</button><div class="prose"><a href="#x">D</a></div><button hidden>E</button><button style="opacity:0">F</button><input><div role="listbox"><button role="option">G</button></div></div>')`;
  assert.equal(await look(calm.s, calm.rooms.one, `(() => { ${CALM} return controls(document.querySelector("#calm-fixture")); })()`, { flow: steps(fixture) }), 2);
});

test("the list and the top bar hold no more controls than on baseline", async () => {
  const now = await countAll(calm.s, calm.rooms.one);
  assert.ok(now.list <= counts.list && now.top <= counts.top, JSON.stringify({ now, counts }));
});

test("the box at rest holds ⊕, the switch, the chip, the mic and Send: 5, or 4 where the window cannot listen", async () => {
  const now = await countAll(calm.s, calm.rooms.one);
  assert.equal(now.box, now.speech ? 5 : 4);
});

test("the whole chat at rest holds fewer controls than on baseline", async () => {
  assert.ok((await countAll(calm.s, calm.rooms.one)).chat < counts.chat);
});

test("under one answer at rest: 8 or fewer, and fewer than on baseline", async () => {
  const { answer } = await countAll(calm.s, calm.rooms.one);
  assert.ok(answer <= 8 && answer < counts.answer, `${answer} (was ${counts.answer})`);
});
