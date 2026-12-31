// The app says when it was updated under an open page.
// A page that is open keeps the files it was loaded with. When they are written again (an update), the server
// tells the page, and the page shows a notice: one press loads the new page. Remembering ⌘R is nobody's job.
// - The notice shows the moment the page's files change, on whatever tab is open.
// - It also shows when the page comes back into sight and the files are other ones by then.
// - While the files are the ones the page was loaded with, nothing is said.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// whose page is a copy of the page's files in a folder of its own: the app's real files are not written.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, root } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let web; // a copy of the page's files
let s;

before(async () => {
  needsTheTool();
  web = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-page-"));
  fs.cpSync(path.join(root, "web"), web, { recursive: true });
  s = await startServer({ env: { ABRACADABRA_WEB_DIR: web } });
});
after(async () => {
  await s?.stop();
  fs.rmSync(web, { recursive: true, force: true });
});

const HELP = `
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const q = (sel, root = document) => root.querySelector(sel);
  const text = (node) => (node ? node.textContent.replace(/\\s+/g, " ").trim() : "");
  const until = async (what, ms = 6000) => { for (let from = Date.now(); Date.now() - from < ms && !what(); ) await wait(100); };
  const inWindow = (node) => { const b = node.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= innerWidth + 0.5 && b.top >= 0 && b.bottom <= innerHeight + 0.5; };
`;
const flow = (body) => `(async () => { ${HELP} try { ${body} } catch (err) { window.__failed = String((err && err.stack) || err); } })(); "started"`;

test("when the page's files are written again while the app is open, a notice says the app was updated; one press loads the page again, and the notice is gone", async () => {
  // An update, two and a half seconds after the page was opened: a file of the page is written again.
  const update = setTimeout(() => fs.appendFileSync(path.join(web, "styles.css"), "\n/* written again */\n"), 2500);
  try {
    const got = await watchPage(`${s.base}/`, {
      first: flow(`
        const note = q("#updated");
        const first = { hidden: note.hidden, tab: q("#side-tabs [role=tab][aria-selected=true]") ? text(q("#side-tabs [role=tab][aria-selected=true]")) : "" };
        // On another tab than the one the page opens on: the notice is for the whole app.
        document.querySelectorAll("#side-tabs [role=tab]")[3].click();
        await until(() => !note.hidden, 7000);
        sessionStorage.setItem("seen", JSON.stringify({ first, shown: !note.hidden, words: text(note), tag: note.tagName, inSight: inWindow(note), socials: !q("#socials").hidden }));
        note.click();`),
      open: 9500,
      read: `({ failed: window.__failed || "", seen: JSON.parse(sessionStorage.getItem("seen") || "null"), how: performance.getEntriesByType("navigation")[0]?.type || "", hidden: document.querySelector("#updated").hidden })`,
      dir: s.dir,
    });
    assert.equal(got.failed, "");
    assert.deepEqual(got.seen, { first: { hidden: true, tab: got.seen?.first.tab }, shown: true, words: "The app was updated Reload", tag: "BUTTON", inSight: true, socials: true });
    assert.equal(got.how, "reload", "the press loaded the page again");
    assert.equal(got.hidden, true, "the page that was loaded again is the new one: nothing to say");
  } finally {
    clearTimeout(update);
  }
});

test("while the files are the ones the page was loaded with nothing is said; a page that comes back into sight asks, in case it was not told, and not again right away", async () => {
  const got = await watchPage(`${s.base}/`, {
    first: flow(`
      const note = q("#updated");
      // The server has other files by now: a stand-in answer says so to a page that asks.
      const real = window.fetch;
      let asked = 0;
      window.fetch = async (...given) => (String(given[0]).endsWith("/api/version") ? (asked++, new Response(JSON.stringify({ page: "another-one" }), { status: 200, headers: { "Content-Type": "application/json" } })) : real(...given));
      await wait(1500);
      // Out of sight (as the check window is), the page does not ask at all.
      document.dispatchEvent(new Event("visibilitychange"));
      await wait(400);
      const outOfSight = { quiet: note.hidden, asked };
      // Back in sight: it asks, and says what it learned.
      Object.defineProperty(document, "hidden", { value: false, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      await until(() => !note.hidden, 3000);
      const shown = !note.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
      await wait(400);
      window.__seen = { outOfSight, shown, asked };`),
    open: 6000,
    read: `({ failed: window.__failed || "", seen: window.__seen || null })`,
    dir: s.dir,
  });
  assert.equal(got.failed, "");
  assert.deepEqual(got.seen, { outOfSight: { quiet: true, asked: 0 }, shown: true, asked: 1 });
});
