import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { needsTheTool } from "./window.mjs";
import { calmServer, look, steps, KEY, TYPE, ENTER, MODE } from "./calm.mjs";

let calm;
before(async () => {
  needsTheTool();
  calm = await calmServer();
});
after(async () => {
  await calm?.stop();
});

const FIND = (name) =>
  steps(
    KEY({ key: "k", code: "KeyK", metaKey: true }),
    TYPE(name, "#palette-input"),
    "await wait(600)",
    'window.__picked = document.querySelector(\'#palette-list .palette-item[aria-selected="true"] b\')?.textContent.trim() || ""',
    ENTER({}, "#palette-input"),
    "await wait(600)",
  );

for (const [name, read, want] of [
  ["One", MODE, "One"],
  ["Compare", MODE, "Compare"],
  ["Swarm", MODE, "Swarm"],
  ["New chat", 'document.querySelector("#stage").classList.contains("is-empty")', true],
]) {
  test(`⌘K reaches ${name} by name, and Return lands on it`, async () => {
    assert.deepEqual(await look(calm.s, calm.rooms.compare, `({ picked: window.__picked, landed: ${read} })`, { flow: FIND(name) }), { picked: name, landed: want });
  });
}
