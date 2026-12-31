// The page and the server: when the server goes away and comes back (an update, a restart
// of the Mac), the page finds it again by itself. Nobody has to press Reload. It can still
// change things then, although a pass is good for one run of the server (server/pass.mjs).
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer } from "../../server/tests/helpers.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let s;

before(async () => {
  needsTheTool();
  s = await startServer();
});

after(async () => {
  await s?.stop();
});

test("after the server restarts, the page finds it again by itself and shows what is said next", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Said before the restart.", to: [] });
  const read = `{
    lostNote: !document.querySelector("#offline").hidden,
    sent: window.__sent || 0,
    shows: ["Said before the restart.", "Said after the restart."].filter((words) => document.querySelector("#thread").innerText.includes(words)),
  }`;
  // It also sends a line by itself then, the way its own box does.
  const first = `(async () => { await new Promise((done) => setTimeout(done, 11000)); const res = await fetch("/api/rooms/${room}/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Sent from the page.", to: [] }) }); window.__sent = res.status; })(); "started"`;
  const page = watchPage(`${s.base}/#${room}`, { first, open: 14_000, read, dir: s.dir });
  await sleep(4000); // the page is open and listens
  await s.restart();
  await sleep(6000); // a page that lost the server tries again every 3 seconds
  await s.post(`/api/rooms/${room}/messages`, { text: "Said after the restart.", to: [] });
  const { lostNote, shows, sent } = await page;
  assert.deepEqual(shows, ["Said before the restart.", "Said after the restart."], "the page shows what was said after the restart, without a reload");
  assert.equal(sent, 200, "and it can change things: it was let in again");
  assert.equal(lostNote, false, 'the "Lost the connection" note is gone again');
});

/** Open a chat, take away what passes are made from while the server restarts, then let the page send a line by itself. */
async function afterOtherPasses(s) {
  const room = await s.newRoom();
  // The page sends a line by itself, the way its own box does, a few seconds after the server is back.
  const first = `(async () => { const wait = (ms) => new Promise((done) => setTimeout(done, ms)); await wait(11000); const res = await fetch("/api/rooms/${room}/messages", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "Sent from the page after the restart.", to: [] }) }); window.__sent = res.status; })(); "started"`;
  const read = `({ sent: window.__sent || 0, shows: document.querySelector("#thread").innerText.includes("Sent from the page after the restart."), note: document.querySelector("#offline").hidden ? "" : document.querySelector("#offline").textContent })`;
  const page = watchPage(`${s.base}/#${room}`, { first, open: 16_000, read, dir: s.dir });
  await sleep(4000); // the page is open, with the pass it was handed when it loaded
  // What passes are made from is gone (an update that brought passes, a data folder put back): the server
  // comes back with others, and the one the page holds is good for nothing.
  fs.rmSync(path.join(s.home, "pass"));
  await s.restart();
  return page;
}

test("a machine from before: a page that stayed open while the server came back with other passes can still change things, without a reload", async (t) => {
  const before = await startServer({ legacy: true });
  t.after(() => before.stop());
  const { sent, shows, note } = await afterOtherPasses(before);
  assert.equal(sent, 200, "the page was handed its new pass with its own next request, and the line went through");
  assert.equal(shows, true);
  assert.equal(note, "");
});

test("a server that answers its owner only: such a page is refused, and says what to do instead of trying for ever", async () => {
  const { sent, shows, note } = await afterOtherPasses(s);
  assert.equal(sent, 403, "a pass that is good for nothing changes nothing, and no page is handed a new one for asking");
  assert.equal(shows, false);
  assert.equal(note, "This window is signed out. Reload it.");
});
