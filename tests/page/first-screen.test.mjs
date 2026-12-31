// The first screen (an empty chat). It says in plain words what you can do here, and offers
// four ways to start, each with a line that says what it does. No clock, no line of key hints:
// the keys are in a Shortcuts list.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on private servers with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let five; // five agents, like the real setup
let one; // a single agent
let none; // no agent at all
let pickers; // five agents that each offer models: a picked one carries a small arrow, so its key is wider

before(async () => {
  needsTheTool();
  five = await startServer({ agents: (dir) => ["codex", "claude", "grok", "hermes", "local"].map((id) => fakeAgent(id, path.join(dir, `${id}.jsonl`))) });
  one = await startServer({ agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"))] });
  none = await startServer();
  pickers = await startServer({ agents: (dir) => ["codex", "claude", "grok", "hermes", "local"].map((id) => fakeAgent(id, path.join(dir, `${id}.jsonl`), { models: "option" })) });
});

after(async () => {
  await five?.stop();
  await one?.stop();
  await none?.stop();
  await pickers?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const card = (title) => `[...document.querySelectorAll(".starter")].find((item) => item.querySelector("b").textContent === ${JSON.stringify(title)}).click()`;
const SCREEN = `{
  heading: document.querySelector(".hero h2")?.textContent,
  lede: document.querySelector(".hero .lede")?.textContent || "",
  told: [...document.querySelectorAll(".hero p:not(.lede)")].map((line) => line.textContent),
  cards: [...document.querySelectorAll(".starter")].map((item) => ({ title: item.querySelector("b").textContent, about: item.querySelector(".starter-about").textContent })),
  picked: [...document.querySelectorAll('#bus .key[aria-pressed="true"]')].map((key) => key.textContent.trim()),
  send: document.querySelector("#send").textContent.trim(),
  typed: document.querySelector("#input").value,
  cursorIn: document.activeElement?.id || "",
  panel: document.querySelector("#panel").hidden ? "" : document.querySelector("#panel h2")?.textContent || "",
}`;
/** Open a fresh, empty chat of this server, do `flow` in it, and read the screen. */
async function firstScreen(server, flow = "", { size, read = SCREEN, wait = 400 } = {}) {
  const room = await server.newRoom();
  return watchPage(`${server.base}/#${room}`, { first: flow, open: flow ? 1800 : wait, read, dir: server.dir, size });
}

test("the first screen is one line, What's the ask?, with five agents, with one and with none", async () => {
  for (const server of [five, one, none]) {
    const screen = await firstScreen(server);
    assert.deepEqual(
      { heading: screen.heading, lede: screen.lede, told: screen.told, cards: screen.cards },
      { heading: "What's the ask?", lede: "", told: [], cards: [] },
    );
  }
});

/** Where Row 2's controls and Send sit in the prompt box. */
const ROW = `(() => {
  const row = document.querySelector("#box-row");
  const shown = [...row.children].filter((c) => !c.classList.contains("box-grow") && c.getClientRects().length > 0 && getComputedStyle(c).display !== "none");
  const mids = shown.map((c) => { const b = c.getBoundingClientRect(); return Math.round((b.top + b.height / 2) / 4); });
  const send = document.querySelector("#send");
  const last = shown.at(-1);
  return { lines: new Set(mids).size, sendAtEnd: last === send && send.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1 };
})()`;

for (const size of ["1440x900", "1180x800"]) {
  test(`on the first screen Row 2 is one line, with Send at its end (${size})`, async () => {
    assert.deepEqual(await firstScreen(five, "", { size, read: ROW }), { lines: 1, sendAtEnd: true });
  });
}

test("there is no clock and no line of key hints", async () => {
  const gone = await firstScreen(five, "", { read: `{ clock: Boolean(document.querySelector("#clock")), hints: Boolean(document.querySelector("#hints")) }` });
  assert.deepEqual(gone, { clock: false, hints: false });
});

const openShortcuts = steps('document.querySelector("#settings-open").click()', 'document.querySelector("#settings-sheet[open] #keys-open").click()');

test("Settings lists the available keyboard shortcuts", async () => {
  const list = await firstScreen(five, openShortcuts, {
    read: `{ panel: document.querySelector("#settings-sheet[open] #settings-content h2")?.textContent, rows: [...document.querySelectorAll("#settings-sheet[open] .keys-row")].map((row) => row.querySelector("kbd").textContent + " " + row.querySelector("span").textContent) }`,
  });
  assert.equal(list.panel, "Shortcuts");
  assert.deepEqual(list.rows, [
    "⌘K Find anything",
    "⌘, Settings",
    "⌘\\ Toggle project canvas",
    "⌥⌘1 · ⌥⌘2 · ⌥⌘3 One · Compare · Swarm",
    "⌥1–⌥6 Pick (One) or tick (Compare): Codex, Claude, Grok, Hermes, Local",
    "⌥0 Tick all (Compare)",
    "↵ · ⇧↵ Send · New line",
    "⌥↵ Write it down: a note in a chat, a to-do in an empty chat",
    "⌘. Stop",
    "Esc Close the open menu, popover, sheet or finder",
    "@Name Also ask that agent, for this message only",
  ]);
});

test("in the Shortcuts list the keys sit in one column and what each does in the next, one roomy row under the other", async () => {
  const list = await firstScreen(five, openShortcuts, {
    read: `(() => {
      const rows = [...document.querySelectorAll("#settings-sheet[open] .keys-row")].map((row) => {
        const key = row.querySelector("kbd").getBoundingClientRect();
        const does = row.querySelector("span").getBoundingClientRect();
        const box = row.getBoundingClientRect();
        return { key: Math.round(key.left), keyEnd: key.right, does: Math.round(does.left), level: Math.abs(key.top + key.height / 2 - (does.top + does.height / 2)) < 3, top: box.top, bottom: box.bottom, height: box.height };
      });
      return {
        keyColumns: new Set(rows.map((row) => row.key)).size,
        doesColumns: new Set(rows.map((row) => row.does)).size,
        apart: rows.every((row) => row.does >= row.keyEnd + 6),
        level: rows.every((row) => row.level),
        stacked: rows.every((row, at) => at === 0 || row.top >= rows[at - 1].bottom - 1),
        roomy: rows.every((row) => row.height >= 32),
      };
    })()`,
  });
  assert.deepEqual(list, { keyColumns: 1, doesColumns: 1, apart: true, level: true, stacked: true, roomy: true });
});

const FIT = `(() => {
  const pointAt = (node, y) => { const box = node.getBoundingClientRect(); const hit = document.elementFromPoint(box.left + box.width / 2, y(box)); return Boolean(hit && node.contains(hit)); };
  const whole = (node) => (pointAt(node, (box) => box.top + 3) && pointAt(node, (box) => box.bottom - 3) ? "in view" : "cut off");
  return { heading: whole(document.querySelector(".hero h2")), promptBox: whole(document.querySelector("#input")), topBar: whole(document.querySelector("#stage > .top")) };
})()`;

// 760x860: a narrow window. 1180x600: a short one. 420x480: the smallest the app's window goes.
for (const size of ["760x860", "1180x600", "420x480"]) {
  test(`the heading, the box and the top bar stay in view (window ${size})`, async () => {
    assert.deepEqual(await firstScreen(five, "", { size, read: FIT }), { heading: "in view", promptBox: "in view", topBar: "in view" });
  });
}

for (const size of ["1440x900", "1180x800"]) {
  test(`in a big window nothing scrolls and the box sits in the middle of the stage (window ${size})`, async () => {
    const sits = await firstScreen(five, "", {
      size,
      read: `(() => {
        const stageEl = document.querySelector("#stage");
        const stage = stageEl.getBoundingClientRect();
        const box = document.querySelector("#desk .surface").getBoundingClientRect();
        return { scrolls: stageEl.scrollHeight > stageEl.clientHeight + 1, middle: Math.round(box.top + box.height / 2 - (stage.top + stage.height / 2)) };
      })()`,
    });
    assert.equal(sits.scrolls, false);
    assert.ok(Math.abs(sits.middle) <= 8, `box middle offset ${sits.middle} px`);
  });
}
