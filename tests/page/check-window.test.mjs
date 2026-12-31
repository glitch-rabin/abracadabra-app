// The window that the page checks run in.
// It never shows on the screen. But whether the Mac counts it as in sight is not ours to say: that follows what
// else is on the screen at that moment, and it can change while a check runs. A page asks about it ("am I out
// of sight?") before it alerts you, counts something as missed, or marks a chat as seen. A check that left the
// answer to the Mac passed or failed with what happened to be on the screen.
// So the window tells every page that it is out of sight, each time the page loads. A check that needs the page
// in front says so itself, and can take that back.
// And a busy Mac can be slow to bring a page up, or to let it answer. The window waits for the page itself, and
// a check's steps get their whole time from the moment the page took them.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchWindow } from "./window.mjs";

let s;
let room;

before(async () => {
  needsTheTool();
  s = await startServer();
  room = await s.newRoom();
});

after(async () => {
  await s?.stop();
});

const SIGHT = `({ hidden: document.hidden, state: document.visibilityState })`;
const OUT_OF_SIGHT = { hidden: true, state: "hidden" };
const look = (read, first = "") => watchWindow(`${s.base}/#${room}`, { first, open: 300, read, dir: s.dir });

test("a page in the check window takes itself for out of sight, whatever else is on the screen", async (t) => {
  const seen = await look(SIGHT);
  t.diagnostic(`the Mac counted the window as ${seen.mac || "(the window did not say)"} this time`);
  assert.deepEqual(seen.read, OUT_OF_SIGHT);
  // What the page is told is kept apart from what the Mac counted: the window says both.
  assert.ok(["in sight", "out of sight"].includes(seen.mac), `the window says what the Mac itself counted it as (it said: ${seen.mac})`);
});

test("a check can tell the page that it is in front, and take that back", async () => {
  const { read } = await look(
    `({ front: window.__front, back: window.__back })`,
    `Object.defineProperty(document, "hidden", { configurable: true, get: () => false }); window.__front = document.hidden; delete document.hidden; window.__back = document.hidden; "said"`,
  );
  assert.deepEqual(read, { front: false, back: true });
});

test("a page that is loaded again is told again", async (t) => {
  const seen = await watchWindow(`${s.base}/#${room}`, { first: `location.reload(); "loading again"`, open: 2500, read: `({ ...${SIGHT}, how: performance.getEntriesByType("navigation")[0]?.type })`, dir: s.dir });
  t.diagnostic(`the Mac counted the window as ${seen.mac || "(the window did not say)"} this time`);
  assert.deepEqual(seen.read, { ...OUT_OF_SIGHT, how: "reload" });
});

/** A page of our own on this Mac: it is handed out after `late` ms. */
const serve = (html, late = 0) =>
  new Promise((ready) => {
    const server = http.createServer((req, res) =>
      setTimeout(() => {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(html);
      }, late),
    );
    server.listen(0, "127.0.0.1", () => ready({ address: `http://127.0.0.1:${server.address().port}/`, stop: () => server.close() }));
  });

test("the window waits for the page itself, however late it comes", async () => {
  const page = await serve(`<!doctype html><title>late</title><p id="here">the page</p>`, 3000);
  try {
    const { read } = await watchWindow(page.address, { first: `window.__on = document.querySelector("#here")?.textContent || "not the page"; "ran"`, open: 300, read: `({ ranOn: window.__on || "nothing", shows: document.querySelector("#here")?.textContent || "nothing" })`, dir: s.dir });
    assert.deepEqual(read, { ranOn: "the page", shows: "the page" });
  } finally {
    page.stop();
  }
});

test("a page that is too busy to answer for a while still gets a check's steps, and is read after them", async () => {
  // Busy from just before the steps are handed over, for six seconds: nothing gets an answer from it meanwhile.
  const page = await serve(`<!doctype html><title>busy</title><script>setTimeout(() => { for (const until = Date.now() + 6000; Date.now() < until; ); }, 1200);</script>`);
  try {
    const { read } = await watchWindow(page.address, { first: `window.__ran = "the steps ran"; "ran"`, open: 300, read: `window.__ran || "the steps did not run"`, dir: s.dir });
    assert.equal(read, "the steps ran");
  } finally {
    page.stop();
  }
});
