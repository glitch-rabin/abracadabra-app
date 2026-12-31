import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { needsTheTool } from "./window.mjs";
import { calmServer, look, steps, CALM, CLICK } from "./calm.mjs";

let calm;
before(async () => {
  needsTheTool();
  calm = await calmServer();
});
after(async () => {
  await calm?.stop();
});

const WORDS = (q) => `(() => { ${CALM} const at = document.querySelector(${JSON.stringify(q)}); return at ? words(at) : ["missing " + ${JSON.stringify(q)}]; })()`;

test("the reader finds &, an uppercase label, an emoji, a long block and an old word", async () => {
  const fixture = `document.body.insertAdjacentHTML("beforeend", '<div id="calm-fixture"><p>A & B</p><b style="text-transform:uppercase">x</b><p>\u{1F642}</p><p>${"a".repeat(91)}</p><button>Pin</button></div>')`;
  assert.equal((await look(calm.s, calm.rooms.one, WORDS("#calm-fixture"), { flow: steps(fixture) })).length, 5);
});

test("the box's words follow the copy rules in One, Compare and Swarm", async () => {
  for (const room of [calm.rooms.one, calm.rooms.compare, calm.rooms.swarm]) assert.deepEqual(await look(calm.s, room, WORDS("#desk")), []);
});

test("the crew picker in One and Compare, Compare's Model and effort view, and the ⊕ menu follow them", async () => {
  for (const [room, flow, q] of [
    [calm.rooms.one, [CLICK("#crew-chip")], "#crew"],
    [calm.rooms.compare, [CLICK("#crew-chip")], "#crew"],
    [calm.rooms.compare, [CLICK("#crew-chip"), CLICK("#crew .crew-me")], "#crew"],
    [calm.rooms.one, [CLICK("#box-plus")], "#plus-menu"],
  ]) {
    assert.deepEqual(await look(calm.s, room, WORDS(q), { flow: steps(...flow) }), []);
  }
});

test("the crew picker in Swarm follows them", async () => {
  assert.deepEqual(await look(calm.s, calm.rooms.swarm, WORDS("#crew"), { flow: steps(CLICK("#crew-chip")) }), []);
});
