// Every part has a short set-up guide: what it needs from you, step by step, and a button that takes you there.
// It opens when a part is switched on in Settings, and the first time a part picked on the welcome is opened.
// Checked in the engine the Mac app uses (WebKit), on a private server with free stand-in agents.
// It needs the Mac test tool: `npm run test:mac` builds it (build/shell-tests). Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { PARTS } from "../../server/parts.mjs";
import { GUIDES } from "../../web/ui/part-guides.js";
import { watchPage, needsTheTool } from "./window.mjs";

let fresh;
let old;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-guides-"));
const agents = (folder) => [{ ...fakeAgent("claude", path.join(folder, "claude.jsonl")), signInCheck: { command: "echo signed-in", ok: "signed-in" } }];

before(async () => {
  needsTheTool();
  fresh = await startServer({ agents, env: { ABRACADABRA_PARTS: "" } });
  old = await startServer({ agents });
});
after(async () => {
  await fresh?.stop();
  await old?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.join(" ")} })(); "started"`;
const wait = (ms) => `await wait(${ms});`;
const press = (query) => `document.querySelector(${JSON.stringify(query)}).click();`;
const LOADED = 1500;
const GUIDE = `(() => { const sheet = document.querySelector("#part-guide"); return sheet && { open: sheet.open, part: sheet.dataset.guide, title: sheet.querySelector("h2").textContent, steps: sheet.querySelectorAll(".guide-steps li").length, keys: [...sheet.querySelectorAll(".confirm-keys button")].map((key) => key.textContent) }; })()`;

test("every part has a guide in plain words, and none names the posting service", () => {
  assert.deepEqual(Object.keys(GUIDES).sort(), PARTS.map((part) => part.id).sort());
  for (const [id, guide] of Object.entries(GUIDES)) {
    const words = [guide.lead, guide.note || "", guide.go, ...guide.steps.flatMap((step) => [step.title, step.text, step.link?.[0] || ""])].join(" ");
    assert.ok(guide.steps.length >= 1 && guide.steps.length <= 3, `${id} is short`);
    assert.doesNotMatch(words, /zernio|—|!/i, id);
    for (const step of guide.steps) if (step.link) assert.match(step.link[1], /^https:\/\//);
  }
});

test("switching a part on in Settings opens its guide, and its button goes there", async () => {
  const first = steps(
    wait(LOADED),
    press('#parts-list .welcome-part[data-part="socials"] [role=switch]'),
    wait(700),
    `window.__guide = ${GUIDE};`,
    press("#part-guide .guide-go"),
    wait(500),
  );
  // An install that was there before parts: switched off first, so the switch turns it on.
  await old.post("/api/parts", { id: "socials", on: false });
  const seen = await watchPage(`${old.base}/?settings=parts`, { first, open: LOADED + 1900, read: `({ guide: window.__guide, after: ${GUIDE}, settings: Boolean(document.querySelector("dialog.settings-sheet[open], #settings[open]")), tab: document.querySelector("#side-tabs [data-nav=socials]").getAttribute("aria-selected"), how: Boolean(document.querySelector(".setup-how")) })`, dir });
  assert.deepEqual(seen.guide, { open: true, part: "socials", title: "Socials", steps: 3, keys: ["Later", "Open Socials"] });
  assert.equal(seen.after, null, "the sheet is gone");
  assert.equal(seen.settings, false, "and Settings with it");
  assert.equal(seen.tab, "true", "Socials is open");
  assert.equal(seen.how, true, "the key's card in Socials offers the guide again");
});

test("an install that was there before is not interrupted when it opens a part", async () => {
  const seen = await watchPage(old.base, { first: steps(wait(LOADED), press("#side-tabs [data-nav=studio]"), wait(500)), open: LOADED + 900, read: GUIDE, dir });
  assert.equal(seen, null);
});

test("a part picked on the welcome explains itself the first time it is opened, once, and marks what is set up", async () => {
  const first = steps(
    wait(LOADED),
    press("#welcome .welcome-go"),
    wait(300),
    press('#welcome .welcome-part[data-part="studio"] .part-how'),
    wait(150),
    `window.__asked = ${GUIDE};`,
    press("#part-guide .guide-close"),
    press('#welcome .welcome-part[data-part="studio"] [role=switch]'),
    wait(400),
    `window.__picked = ${GUIDE};`,
    press('#welcome .welcome-part[data-part="studio"] .part-how'),
    `window.__on = ${GUIDE};`,
    press("#part-guide .guide-close"),
    press("#welcome .welcome-go"),
    wait(200),
    press("#welcome .welcome-go"),
    wait(300),
    press("#welcome .welcome-choice:nth-of-type(2)"),
    wait(100),
    press("#welcome .welcome-go"),
    wait(900),
    `window.__home = ${GUIDE};`,
    press("#side-tabs [data-nav=studio]"),
    wait(600),
    `window.__studio = ${GUIDE};`,
    press("#part-guide .guide-close"),
    press("#side-tabs [data-nav=chats]"),
    wait(300),
    press("#side-tabs [data-nav=studio]"),
    wait(500),
  );
  const seen = await watchPage(fresh.base, { first, open: LOADED + 5500, read: `({ asked: window.__asked, picked: window.__picked, on: window.__on, home: window.__home, studio: window.__studio, again: ${GUIDE} })`, dir });
  assert.deepEqual(seen.asked.keys, ["Got it"], "a part that is off can be read about, not opened");
  assert.equal(seen.picked, null, "picking several parts is not interrupted");
  assert.deepEqual(seen.on.keys, ["Got it"], "nor does one that is on, while the welcome is not over");
  assert.equal(seen.home, null);
  assert.equal(seen.studio?.part, "studio");
  assert.equal(seen.again, null, "said once");
});
