// The LinkedIn desk of the Socials tab, on the server: your LinkedIn numbers (server/socials.mjs).
// - They are what LinkedIn counts for every post you wrote, sent from here or not, read through the posting
//   service: the last 30 days, and the 30 days before them, so the page can say which way it goes.
// - They are read once and kept for an hour. Refresh reads them again.
// - When they cannot be read, the answer says why in one word the page acts on, with the words to show:
//   "key", "account", "reconnect" (LinkedIn has not let the posting service read them), "plan", "busy", "down".
// Checked on a private server against a stand-in for the posting service on this Mac: nothing goes online.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.mjs";
import { fakeZernio } from "./fake-zernio.mjs";
import { hasLink, linkedinFold } from "../../web/socials-rules.js";

const KEY = "stand-in-key-0001";
const LINKEDIN = "1002";
let zernio;

/** The day `n` days before today, as LinkedIn's numbers are asked for: "YYYY-MM-DD", in UTC. */
const dayAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const day = (n, impressions, reach, reactions, comments, shares, saves, sends) => ({ date: dayAgo(n), impressions, reach, reactions, comments, shares, saves, sends });
const DAYS = [day(1, 1000, 700, 20, 8, 2, 4, 1), day(10, 500, 400, 10, 4, 1, 2, 1), day(40, 800, 600, 8, 2, 0, 1, 0), day(70, 9999, 9999, 99, 99, 99, 99, 99)];
const asked = () => zernio.calls.filter((call) => call.path === `/api/v1/accounts/${LINKEDIN}/linkedin-aggregate-analytics`).map((call) => call.query);

before(async () => {
  zernio = await fakeZernio({ key: KEY });
});
after(() => zernio?.stop());
beforeEach(() => {
  Object.assign(zernio.control, { key: KEY, busy: false, down: false, linkedin: { days: DAYS, scope: true, plan: true } });
  zernio.calls.length = 0;
});

test("your LinkedIn numbers: the last 30 days and the 30 before, read once and kept, and read again on Refresh", async () => {
  const s = await startServer({ config: { socials: { base: zernio.base } }, env: { ZERNIO_API_KEY: KEY } });
  try {
    const first = await s.get("/api/socials-linkedin");
    assert.equal(first.status, 200);
    const { at, ...rest } = first.body;
    assert.ok(Date.parse(at) > Date.now() - 60_000, "it says when they were read");
    assert.deepEqual(rest, {
      account: { id: LINKEDIN, name: "Sam N." },
      days: 30,
      from: dayAgo(30),
      to: dayAgo(0),
      now: { views: 1500, reach: 1100, reactions: 30, comments: 12, shares: 3, saves: 6, sends: 2, rate: 3.53 },
      before: { views: 800, reach: 600, reactions: 8, comments: 2, shares: 0, saves: 1, sends: 0, rate: 1.38 },
      problem: "",
      words: "",
    });
    // Asked as totals, the last 30 days and the 30 before them (the last day is not counted).
    assert.deepEqual(asked(), [
      { aggregation: "TOTAL", fromDate: dayAgo(30), toDate: dayAgo(0) },
      { aggregation: "TOTAL", fromDate: dayAgo(60), toDate: dayAgo(30) },
    ]);
    // A moment later they are not asked for again; Refresh asks again.
    assert.deepEqual((await s.get("/api/socials-linkedin")).body.now, rest.now);
    assert.equal(asked().length, 2);
    zernio.control.linkedin.days = [day(2, 2000, 1500, 40, 10, 5, 5, 0)];
    const fresh = (await s.get("/api/socials-linkedin?fresh=1")).body;
    assert.deepEqual(fresh.now, { views: 2000, reach: 1500, reactions: 40, comments: 10, shares: 5, saves: 5, sends: 0, rate: 3 });
    assert.deepEqual(fresh.before, { views: 0, reach: 0, reactions: 0, comments: 0, shares: 0, saves: 0, sends: 0, rate: 0 });
    assert.equal(asked().length, 4);
  } finally {
    await s.stop();
  }
});

test("when LinkedIn has not let the posting service read them, or the plan has none, or it asks to wait: said, with what to do", async () => {
  const s = await startServer({ config: { socials: { base: zernio.base, linkedinMs: 0 } }, env: { ZERNIO_API_KEY: KEY } });
  try {
    const said = async () => (await s.get("/api/socials-linkedin")).body;
    zernio.control.linkedin.scope = false;
    assert.deepEqual(await said(), {
      account: { id: LINKEDIN, name: "Sam N." },
      problem: "reconnect",
      words: "LinkedIn does not let the posting service read your numbers yet. Connect LinkedIn again and allow it there: your posts stay.",
      now: null,
      before: null,
    });
    zernio.control.linkedin.scope = true;
    zernio.control.linkedin.plan = false;
    const plan = await said();
    assert.deepEqual([plan.problem, plan.words, plan.now], ["plan", "Your plan at the posting service has no numbers. They come with its analytics: add it there, then press Refresh.", null]);
    zernio.control.linkedin.plan = true;
    zernio.control.busy = true;
    const busy = await said();
    assert.deepEqual([busy.problem, busy.words], ["busy", "The posting service asks to wait: Rate limit exceeded. Retry in 49 seconds."]);
    zernio.control.busy = false;
    zernio.control.down = true;
    const down = await said();
    assert.deepEqual([down.problem, down.words], ["down", "The posting service could not be reached. Press Refresh in a moment."]);
  } finally {
    zernio.control.down = false;
    await s.stop();
  }
});

test("without a LinkedIn account, or without a posting key, nothing is asked: it says what is missing", async () => {
  const all = zernio.control.accounts;
  zernio.control.accounts = all.filter((one) => one.platform !== "linkedin");
  const s = await startServer({ config: { socials: { base: zernio.base } }, env: { ZERNIO_API_KEY: KEY } });
  const keyless = await startServer({ config: { socials: { base: zernio.base } } });
  try {
    const none = (await s.get("/api/socials-linkedin")).body;
    assert.deepEqual(none, { account: null, problem: "account", words: "Connect LinkedIn first: your numbers come from your own account.", now: null, before: null });
    const nokey = (await keyless.get("/api/socials-linkedin")).body;
    assert.deepEqual(nokey, { account: null, problem: "key", words: "Add your posting key first. The Socials tab shows the one step for it.", now: null, before: null });
    assert.deepEqual(asked(), []);
  } finally {
    zernio.control.accounts = all;
    await s.stop();
    await keyless.stop();
  }
});

test("the editor shows where LinkedIn's feed cuts a post with …see more: on a phone, on a computer, or after the third line", () => {
  const short = "One line that fits.";
  assert.deepEqual(linkedinFold(short, "phone"), { shown: short, cut: false });
  // A long paragraph is cut at a space, before 140 letters on a phone and before 210 on a computer.
  const long = "Forward deployed engineers are the new sales engineers, and most founders hire their first one far too late, after the deal is lost and the pilot has stalled for a month or two.";
  const phone = linkedinFold(long, "phone");
  const computer = linkedinFold(long, "computer");
  assert.equal(phone.cut, true);
  assert.ok([...phone.shown].length <= 140 && long.startsWith(phone.shown) && long[phone.shown.length] === " ", phone.shown);
  assert.deepEqual(computer, { shown: long, cut: false }, "it fits on a computer");
  // Short lines: the fourth line is under the cut, whatever the screen.
  const lines = "Hook line.\n\nSecond thought.\nThird.\nFourth line.";
  assert.deepEqual(linkedinFold(lines, "phone"), { shown: "Hook line.\n\nSecond thought.", cut: true });
  assert.deepEqual(linkedinFold(lines, "computer"), { shown: "Hook line.\n\nSecond thought.", cut: true });
});

test("a link in the words is noticed, and words that only look like one are not", () => {
  for (const words of ["Read it here: https://northwind.studio/learn", "www.example.com has it", "see example.com/page"]) assert.equal(hasLink(words), true, words);
  for (const words of ["No link here.", "The file is notes.txt", "e.g. this", "3.5 times more"]) assert.equal(hasLink(words), false, words);
});
