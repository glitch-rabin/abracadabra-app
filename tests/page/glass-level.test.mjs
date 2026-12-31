// How much glass: a choice alongside Theme and Text size in Settings. Less, Regular (the start) or More.
// More glass means more shows through: the window itself (in the Mac app, where the desktop is behind it),
// and the prompt box that floats over a chat. Words stay readable at every step.
// Checked in the Mac app's own window code (build/shell-tests), in a window that never shows on screen,
// on a private server with free stand-in agents.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let s;

before(async () => {
  needsTheTool();
  s = await startServer({ agents: (dir) => ["codex", "claude", "grok"].map((id) => fakeAgent(id, path.join(dir, `${id}.jsonl`))) });
});

after(async () => {
  await s?.stop();
});

/** Things done in the page one after the other, each a moment after the one before. */
const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(400);`).join(" ")} })(); "started"`;
const page = async (read, { flow = "", room, wait, size } = {}) => watchPage(`${s.base}/#${room || (await s.newRoom())}`, { first: flow, open: wait ?? (flow ? 1500 : 500), read, dir: s.dir, size });
const openGeneral = 'document.querySelector("#settings-open").click(); document.querySelector("#settings-sheet[open] #settings-general").click()';
const group = '#settings-sheet[open] [role=radiogroup][aria-label=Glass]';
const pick = label => `[...document.querySelectorAll("${group} [role=radio]")].find(b => b.getClientRects().length && b.textContent === "${label}").click()`;
const SWITCH = `(() => {
  // Reload closes the settings sheet. Read the saved choice from the reopened control.
  if (!document.querySelector("#settings-sheet[open]")) { ${openGeneral}; }
  const glass = document.querySelector("${group}");
  const selected = [...glass.querySelectorAll("[aria-checked=true]")].map(b => b.textContent).join();
  return { says: glass.getAttribute("aria-label") + ": " + selected, page: document.documentElement.dataset.glass };
})()`;

/** A chat with one question and one answer. */
async function chat() {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "What would you cut from the pricing page?", to: ["codex"] });
  await s.answerFrom(room, "codex");
  return room;
}

test("Settings → General offers a Glass control and starts at Regular", async () => {
  assert.deepEqual(await page(SWITCH), { says: "Glass: Regular", page: "regular" });
});

test("choosing More, Less and Regular updates both the visible selection and the page", async () => {
  assert.deepEqual(await page(SWITCH, { flow: steps(openGeneral, pick("More")) }), { says: "Glass: More", page: "more" });
  assert.deepEqual(await page(SWITCH, { flow: steps(openGeneral, pick("More"), pick("Less")) }), { says: "Glass: Less", page: "less" });
  assert.deepEqual(await page(SWITCH, { flow: steps(openGeneral, pick("More"), pick("Less"), pick("Regular")), wait: 2100 }), { says: "Glass: Regular", page: "regular" });
});

test("the choice is kept: it is still there when the page is loaded again", async () => {
  // Each look at the page here is a fresh window with nothing remembered, so the page is loaded again inside one look.
  const kept = await page(SWITCH, { flow: steps(openGeneral, pick("More"), 'if (!sessionStorage.getItem("again")) { sessionStorage.setItem("again", "1"); location.reload(); }'), wait: 3500 });
  assert.deepEqual(kept, { says: "Glass: More", page: "more" });
});

/** How solid things are, from 0 (clear) to 1 (solid), at the level the page is on. */
const SOLID = `(() => {
  const alpha = (colour) => { const found = /rgba?\\(([^)]+)\\)|color\\(srgb ([^)]+)\\)/.exec(colour || ""); if (!found) return 0; const parts = (found[1] || found[2]).split(/[,\\s\\/]+/).filter(Boolean).map(Number); return parts.length > 3 ? parts[3] : 1; };
  const probe = (value) => { const node = document.createElement("i"); node.style.color = value; document.body.append(node); const colour = getComputedStyle(node).color; node.remove(); return colour; };
  const round = (value) => Math.round(value * 100) / 100;
  return { level: document.documentElement.dataset.glass, window: round(alpha(probe("var(--window-paint)"))), promptBox: round(alpha(getComputedStyle(document.querySelector(".surface")).backgroundColor)) };
})()`;

test("more glass means more shows through: the window and the prompt box get thinner step by step, and at Less the window is solid", async () => {
  const room = await chat();
  const regular = await page(SOLID, { room });
  const more = await page(SOLID, { room, flow: steps(openGeneral, pick("More")) });
  const less = await page(SOLID, { room, flow: steps(openGeneral, pick("More"), pick("Less")) });
  assert.deepEqual([less.level, regular.level, more.level], ["less", "regular", "more"]);
  assert.equal(less.window, 1, "at Less the window is solid");
  assert.ok(less.window > regular.window && regular.window > more.window, `the window: ${less.window}, ${regular.window}, ${more.window}`);
  assert.ok(less.promptBox > regular.promptBox && regular.promptBox > more.promptBox, `the prompt box: ${less.promptBox}, ${regular.promptBox}, ${more.promptBox}`);
  assert.ok(more.window >= 0.7 && more.promptBox >= 0.5, `even at More, both keep enough body to read on (${more.window}, ${more.promptBox})`);
});

test("a chat fades out under the top bar by itself, without a painted band, so it works on a see-through window", async () => {
  const room = await chat();
  const fade = await page(
    `(() => {
      const thread = getComputedStyle(document.querySelector("#thread"));
      const band = (query, pseudo) => getComputedStyle(document.querySelector(query), pseudo).content;
      return { chatFades: (thread.webkitMaskImage || thread.maskImage || "").includes("gradient"), bandUnderTheTopBar: band("#stage > .top", "::before") !== "none", bandOverThePromptBox: band("#desk", "::before") !== "none" };
    })()`,
    { room },
  );
  assert.deepEqual(fade, { chatFades: true, bandUnderTheTopBar: false, bandOverThePromptBox: false });
});
