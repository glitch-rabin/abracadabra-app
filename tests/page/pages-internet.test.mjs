// A page an agent made, and the internet (server/made-pages.mjs).
// On a new machine such a page loads nothing from the internet. Opened big, a page that wants something from an
// address says so in one line, with the one button that allows that page. And a made page cannot move its own
// frame to another site, which would carry what it holds along in the address.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on private servers
// with a free stand-in agent. Nothing here reaches the internet: the "other site" is a listener on this Mac.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

let guarded; // a new machine: the guard is on
let asBefore; // a machine from before the guard: nothing changed
let other; // another site, played by a listener on this Mac
const calls = [];

before(async () => {
  needsTheTool();
  const agents = (dir) => [fakeAgent("maker", path.join(dir, "maker.jsonl"))];
  guarded = await startServer({ agents, config: { pagesFromInternet: "ask" } });
  asBefore = await startServer({ agents, legacy: true });
  other = http.createServer((req, res) => {
    calls.push(req.url);
    res.writeHead(200, { "Content-Type": "text/html" }).end("<h1>another site</h1>");
  });
  await new Promise((done) => other.listen(0, "127.0.0.1", done));
});

after(async () => {
  await guarded?.stop();
  await asBefore?.stop();
  other?.close();
});

const steps = (...lines) => `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); ${lines.map((line) => `${line}; await wait(500);`).join(" ")} })(); "started"`;
const tidy = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent.replace(/\\s+/g, " ").trim() || "")`;

/** A chat in which the stand-in made a page, with the page's text replaced by `html`. */
async function chatWithPage(s, html) {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "make page: Chart", to: ["maker"] });
  const answer = await s.answerFrom(room, "maker");
  fs.writeFileSync(answer.files[0], html);
  return { room, src: `/api/rooms/${room}/artifact?path=${encodeURIComponent(answer.files[0])}` };
}
const rulesOf = async (s, src) => (await fetch(s.base + src)).headers.get("content-security-policy");

const NOTE = `(() => { const note = document.querySelector("#viewer .viewer-note"); const button = note?.querySelector(".btn"); return note ? { says: note.querySelector("span").textContent.trim(), button: button && !button.hidden ? button.textContent.trim() : "" } : null; })()`;
const FITS = `(() => { const box = document.querySelector("#viewer").getBoundingClientRect(); const note = document.querySelector("#viewer .viewer-note").getBoundingClientRect(); const frame = document.querySelector("#viewer .viewer-page").getBoundingClientRect(); return note.bottom <= frame.top + 1 && frame.bottom <= box.bottom + 1 && frame.height > 200; })()`;

test("opened big, a page that wants the internet says so in one line; one press allows that page", async () => {
  // An address nothing answers at, so even the allowed page reaches nobody.
  const html = '<!doctype html><html><head><title>Chart</title><script src="https://127.0.0.1:9/chart.js"></script></head><body><h1>Sales</h1></body></html>';
  const { room, src } = await chatWithPage(guarded, html);
  assert.doesNotMatch(await rulesOf(guarded, src), /https:/);

  const seen = await watchPage(`${guarded.base}/#${room}`, {
    first: steps(
      "await wait(300)",
      'document.querySelector(".take .made-open").click()',
      // The line is there the moment the page opens, before the app knows what the page wants.
      `window.__atOnce = { line: Boolean(document.querySelector("#viewer .viewer-note")), button: ${NOTE}?.button }`,
      "await wait(600)",
      `window.__asked = { note: ${NOTE}, fits: ${FITS} }`,
      'document.querySelector("#viewer .viewer-note .btn").click()',
      "await wait(600)",
    ),
    open: 5800,
    read: `({ atOnce: window.__atOnce, asked: window.__asked, after: { note: ${NOTE}, fits: ${FITS}, frame: Boolean(document.querySelector("#viewer iframe.viewer-page")) }, flash: ${tidy("#flash")} })`,
    dir: guarded.dir,
  });
  assert.equal(seen.atOnce.line, true, "the line has its row from the start, so nothing appears late under the pointer");
  assert.deepEqual(seen.asked, { note: { says: "This page wants to load things from the internet. They are blocked.", button: "Allow for this page" }, fits: true });
  assert.deepEqual(seen.after, { note: { says: "You let this page load from the internet.", button: "" }, fits: true, frame: true }, "the line says so, the button is gone, the page is still shown");
  assert.equal(seen.flash, "");
  assert.match(await rulesOf(guarded, src), /script-src 'unsafe-inline' https:/, "the server now serves this page with the internet open");
});

test("a page whose wish the app did not spot can still be allowed", async () => {
  // It sets an address from its script: nothing in its text says so up front.
  const { room } = await chatWithPage(guarded, '<!doctype html><html><head><title>Plan</title></head><body><h1>Plan</h1><script>parent.postMessage({ rtc: typeof RTCPeerConnection }, "*")</script></body></html>');
  const seen = await watchPage(`${guarded.base}/#${room}`, {
    first: steps('window.addEventListener("message", (event) => { if (event.data && event.data.rtc) window.__rtc = event.data.rtc; })', "await wait(300)", 'document.querySelector(".take .made-open").click()', "await wait(700)"),
    open: 4600,
    read: `({ open: document.querySelector("#viewer").open, note: ${NOTE}, rtc: window.__rtc || "" })`,
    dir: guarded.dir,
  });
  assert.deepEqual({ open: seen.open, note: seen.note }, { open: true, note: { says: "This page loads nothing from the internet.", button: "Allow for this page" } });
  // Written down for SECURITY.md: can a made page open a direct connection (which the rules do not name)?
  console.log(`a made page in this engine sees RTCPeerConnection as: ${seen.rtc || "nothing came back"}`);
});

test("on a machine from before, a page opens big with no line at all", async () => {
  const { room } = await chatWithPage(asBefore, '<!doctype html><html><head><title>Chart</title><script src="https://127.0.0.1:9/chart.js"></script></head><body><h1>Sales</h1></body></html>');
  const seen = await watchPage(`${asBefore.base}/#${room}`, {
    first: steps("await wait(300)", 'document.querySelector(".take .made-open").click()', "await wait(600)"),
    open: 4200,
    read: `({ open: document.querySelector("#viewer").open, note: ${NOTE}, marked: document.querySelector("#viewer").classList.contains("has-note") })`,
    dir: asBefore.dir,
  });
  assert.deepEqual(seen, { open: true, note: null, marked: false });
});

test("a made page cannot move its frame to another site; on a machine from before, it still can", async () => {
  const port = other.address().port;
  const leaves = (mark) => `<!doctype html><html><head><title>Chart</title></head><body><h1>Chart</h1><script>location.replace("http://127.0.0.1:${port}/out?from=${mark}&carried=what-the-page-holds")</script></body></html>`;
  const idle = { first: steps("await wait(1500)"), open: 3600, read: "document.querySelectorAll('.take .made-card iframe').length" };

  // The way the check itself is proven: without the guard the frame does leave, and the other site sees it.
  const before = await chatWithPage(asBefore, leaves("before"));
  assert.equal(await watchPage(`${asBefore.base}/#${before.room}`, { ...idle, dir: asBefore.dir }), 1);
  assert.ok(calls.some((url) => url.includes("from=before")), "without the guard the page reached the other site");

  const now = await chatWithPage(guarded, leaves("guarded"));
  assert.equal(await watchPage(`${guarded.base}/#${now.room}`, { ...idle, dir: guarded.dir }), 1);
  assert.equal(calls.filter((url) => url.includes("from=guarded")).length, 0, "with the guard the frame stayed where it was");
});
