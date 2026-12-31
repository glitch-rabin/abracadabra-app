// The page is open all day, also while you cannot see its window. So what it does over and over
// (the tick every second, a time on every message) has to cost next to nothing.
// One thing that does cost is building a time formatter: each one takes about 30 KB, and the
// engine is slow to give that back. One per second is about 110 MB for every hour the page runs.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen,
// on a private server.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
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

/** From here on, counts every time formatter the page builds: asked for by name, or through a date's own "to words". */
const COUNT = `
  window.__built = 0;
  for (const name of ["toLocaleTimeString", "toLocaleDateString", "toLocaleString"]) {
    const real = Date.prototype[name];
    Date.prototype[name] = function (...args) { window.__built += 1; return real.apply(this, args); };
  }
  Intl.DateTimeFormat = new Proxy(Intl.DateTimeFormat, {
    construct: (target, args) => { window.__built += 1; return new target(...args); },
    apply: (target, self, args) => { window.__built += 1; return target(...args); },
  });
  window.__timesAtStart = document.querySelectorAll("#thread time").length;
  "counting";
`;

test("while the page just sits there, nothing builds a time formatter", async () => {
  // There was a clock in the top bar that built one every second. The clock is gone; this keeps it from coming back the costly way.
  const room = await s.newRoom();
  const seen = await watchPage(`${s.base}/#${room}`, { first: COUNT, open: 5000, read: `{ built: window.__built }`, dir: s.dir });
  assert.equal(seen.built, 0, "time formatters built in those 5 seconds");
});

test("a new message shows its time, and no new time formatter is built for it", async () => {
  const room = await s.newRoom();
  const page = watchPage(`${s.base}/#${room}`, {
    first: COUNT,
    open: 8000,
    read: `{ built: window.__built, timesAtStart: window.__timesAtStart, times: [...document.querySelectorAll("#thread time")].map((node) => node.textContent) }`,
    dir: s.dir,
  });
  await sleep(6000); // the page is open and counting
  await s.post(`/api/rooms/${room}/messages`, { text: "One.", to: [] });
  await s.post(`/api/rooms/${room}/messages`, { text: "Two.", to: [] });
  const seen = await page;
  assert.equal(seen.timesAtStart, 0, "setup: the messages came after the counting began");
  assert.equal(seen.times.length, 2, "both messages show a time");
  for (const time of seen.times) assert.match(time, /^\d\d:\d\d$/, "a message's time is hours and minutes");
  assert.equal(seen.built, 0, "time formatters built while the page was open");
});
