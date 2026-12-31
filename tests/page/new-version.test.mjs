// A newer release is out: the notice under the top bar, the sheet that says what to do, "Later", and Settings.
// Checked in the engine the Mac app uses (WebKit), against a stand-in for GitHub on this Mac.
// It needs the Mac test tool: `npm run test:mac` builds it (build/shell-tests). Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { watchPage, needsTheTool } from "./window.mjs";

let hub, base, told, quiet;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-news-"));
const agents = (folder) => [fakeAgent("claude", path.join(folder, "claude.jsonl"))];
before(async () => {
  needsTheTool();
  hub = http.createServer((req, res) => res.writeHead(302, { Location: `${base}/releases/tag/v9.1.0` }).end());
  await new Promise((done) => hub.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${hub.address().port}/me/desk`;
  told = await startServer({ agents, config: { releases: base, releasesAfterSeconds: 0 } });
  quiet = await startServer({ agents });
  for (let tries = 0; tries < 80 && !(await told.get("/api/new-version")).body.next; tries++) await new Promise((done) => setTimeout(done, 25));
});
after(async () => {
  await told?.stop();
  await quiet?.stop();
  hub.closeAllConnections();
  hub.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); await wait(1500); ${lines.join(" ")} })(); "started"`;
const GENERAL = `document.querySelector('.settings-nav-item[data-section="general"]').click(); await wait(300);`;
const PILL = `(() => { const pill = document.querySelector("#new-version"); return pill.getClientRects().length ? pill.textContent.trim() : ""; })()`;
const SHEET = `(() => { const s = document.querySelector("#new-version-sheet"); return s && { title: s.querySelector("h2").textContent, lead: s.querySelector(".guide-lead").textContent, steps: s.querySelectorAll("li").length, keys: [...s.querySelectorAll(".confirm-keys > *")].map((k) => k.textContent), to: s.querySelector(".guide-go").href, fits: s.scrollHeight <= s.clientHeight + 1 }; })()`;
const ROW = `(() => { const s = document.querySelector('[aria-label="New versions"]'); return s && { on: s.getAttribute("aria-checked"), text: s.closest(".set-row").textContent }; })()`;

test("nothing shows, also not in Settings, where nobody is asked", async () => {
  const seen = await watchPage(`${quiet.base}/`, { first: steps(GENERAL), open: 2200, read: `({ pill: ${PILL}, row: ${ROW}, theme: Boolean(document.querySelector('[aria-label="Theme"]')) })`, dir });
  assert.deepEqual(seen, { pill: "", row: null, theme: true });
});

test("the notice opens a sheet with the steps; the reload notice goes first", async () => {
  const seen = await watchPage(`${told.base}/`, {
    first: steps(`window.__pill = ${PILL};`, `document.querySelector("#updated").hidden = false; window.__both = ${PILL}; document.querySelector("#updated").hidden = true;`, `document.querySelector("#new-version").click();`),
    open: 2400,
    read: `({ pill: window.__pill, both: window.__both, sheet: ${SHEET} })`,
    dir,
  });
  assert.equal(seen.pill, "Version 9.1.0 is out Get it");
  assert.equal(seen.both, "");
  assert.equal(seen.sheet.title, "Version 9.1.0 is out");
  assert.match(seen.sheet.lead, /^You have \d+\.\d+\.\d+\. Your chats and settings stay as they are\.$/);
  assert.deepEqual([seen.sheet.steps, seen.sheet.keys, seen.sheet.fits], [2, ["Later", "What's new"], true]);
  assert.equal(seen.sheet.to, `${base}/releases/tag/v9.1.0`);
});

test("the downloaded app gets three steps and the file; the notice stays until the new one is in", async () => {
  const view = { can: true, on: true, have: "0.1.0", next: { version: "0.2.0", later: false, app: true, get: "https://example.com/desk.dmg", page: "https://example.com/new" } };
  const seen = await watchPage(`${quiet.base}/`, {
    first: steps(`const { createNewVersion } = await import("/ui/new-version.js");`,
      `const el = (tag, attrs = {}, ...kids) => { const node = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) k === "text" ? (node.textContent = v) : k.startsWith("on") ? node.addEventListener(k.slice(2), v) : node.setAttribute(k, v); node.append(...kids.flat().filter(Boolean)); return node; };`,
      `window.__said = []; const news = createNewVersion({ el, pill: document.querySelector("#new-version"), api: async (path, body) => (body && window.__said.push(body), ${JSON.stringify(view)}) });`,
      `await news.refresh(); news.open(); window.__sheet = ${SHEET}; const go = document.querySelector("#new-version-sheet .guide-go"); go.addEventListener("click", (event) => event.preventDefault()); go.click();`,
      `window.__after = ${SHEET}.keys; document.querySelector("#new-version-sheet .guide-close").click();`),
    open: 2600,
    read: `({ sheet: window.__sheet, after: window.__after, said: window.__said, pill: ${PILL}, gone: ${SHEET} })`,
    dir,
  });
  assert.deepEqual([seen.sheet.steps, seen.sheet.keys, seen.sheet.to, seen.sheet.fits], [3, ["Later", "Download"], "https://example.com/desk.dmg", true]);
  assert.deepEqual(seen.after, ["Close", "Download"], "the sheet stays for the other steps");
  assert.deepEqual([seen.said, seen.pill, seen.gone], [[], "Version 0.2.0 is out Get it", null]);
});

test("Later puts the notice away for good; Settings still has it, and the switch", async () => {
  const seen = await watchPage(`${told.base}/`, { first: steps(`document.querySelector("#new-version").click();`, `document.querySelector("#new-version-sheet .guide-close").click();`, `await wait(400);`), open: 2600, read: `({ pill: ${PILL}, sheet: ${SHEET} })`, dir });
  assert.deepEqual(seen, { pill: "", sheet: null });
  const after = await watchPage(`${told.base}/`, { first: steps(GENERAL, `window.__row = ${ROW};`, `document.querySelector('[aria-label="New versions"]').click();`), open: 2600, read: `({ pill: ${PILL}, before: window.__row, row: ${ROW} })`, dir });
  assert.equal(after.pill, "");
  assert.equal(after.before.on, "true");
  assert.match(after.before.text, /Get 9\.1\.0/);
  assert.equal(after.row.on, "false");
  assert.doesNotMatch(after.row.text, /Get 9/);
  assert.equal((await told.get("/api/new-version")).body.on, false);
});
