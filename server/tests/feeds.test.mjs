// The feeds of the Socials deck on the server (server/feeds.mjs): columns of what the networks show, read through
// X's own API and through ScrapeCreators, with your own keys.
// - Nothing is read by itself: a column is read when you refresh it, and what it showed last is kept.
// - Reading X costs money at X: every refresh is counted in dollars, and a limit for one day stops the next one.
// - The keys are in the Mac's Keychain: in no file, no log and no answer.
// Checked on a private server against stand-ins for both services on this Mac: nothing goes online, nothing is
// billed.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, fakeKeychain, listen } from "./helpers.mjs";
import { fakeX, POSTS } from "./fake-x.mjs";
import { fakeScrapeCreators } from "./fake-scrapecreators.mjs";
import { Feeds } from "../feeds.mjs";
import { pickWords, placeOf } from "../../web/feeds-rules.js";

const X_KEY = "stand-in-token-0001";
const SC_KEY = "stand-in-key-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let x;
let sc;
let s;

before(async () => {
  x = await fakeX({ key: X_KEY });
  sc = await fakeScrapeCreators({ key: SC_KEY });
  s = await startServer({ config: { feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } }, env: { X_BEARER_TOKEN: X_KEY, SCRAPECREATORS_API_KEY: SC_KEY } });
});
after(async () => {
  await s?.stop();
  await x?.stop();
  await sc?.stop();
});
beforeEach(() => {
  Object.assign(x.control, { key: X_KEY, busy: false, capped: false, down: false, newNames: false, slowMs: 0, posts: POSTS, refuses: [], refusesPlainly: false });
  Object.assign(sc.control, { key: SC_KEY, credits: 100, down: false, broken: "" });
  x.calls.length = 0;
  sc.calls.length = 0;
});

const about = async (server = s) => (await server.get("/api/feeds")).body;
const add = async (fields, server = s) => (await server.post("/api/feeds-columns", fields)).body.column;
const refresh = (id, body = {}, server = s) => server.post(`/api/feeds-columns/${id}/refresh`, body);
const columnOf = async (id, server = s) => (await about(server)).columns.find((column) => column.id === id);
const cents = (usd) => Math.round(usd * 1000) / 1000;

test("a new deck starts with two columns, and nothing is read for them: trending on TikTok and the trends on X", async () => {
  const deck = await about();
  assert.deepEqual(
    deck.columns.map(({ kind, network, title, items, at, more, price, error }) => ({ kind, network, title, items, at, more, price, error })),
    [
      { kind: "tiktok-trending", network: "tiktok", title: "Trending", items: [], at: "", more: false, price: { requests: 1 }, error: "" },
      { kind: "x-trends", network: "x", title: "Trends", items: [], at: "", more: false, price: { usd: 0.01 }, error: "" },
    ],
  );
  assert.deepEqual(deck.sources, { x: { state: "ready", spent: 0, limit: 1 }, scrapecreators: { state: "ready", left: null }, "x-user": { state: "client", name: "", callback: `${s.base}/api/x-signin` } });
  assert.deepEqual([x.calls.length, sc.calls.length], [0, 0]);
});

test("a column of trends names its place, and one written down without a place names the one it is read with: the whole world on X, the United States on TikTok", () => {
  assert.deepEqual([placeOf({ kind: "x-trends", woeid: 1 }), placeOf({ kind: "x-trends", woeid: 23424975 }), placeOf({ kind: "tiktok-trending", region: "JP" })], ["Worldwide", "United Kingdom", "Japan"]);
  // The server reads a column without a place as the whole world (X) or the United States (TikTok): the page says so.
  assert.deepEqual([placeOf({ kind: "x-trends" }), placeOf({ kind: "tiktok-trending" })], ["Worldwide", "United States"]);
  // A place the list does not hold is not passed off as one it does.
  assert.deepEqual([placeOf({ kind: "x-trends", woeid: 5 }), placeOf({ kind: "tiktok-trending", region: "ZZ" })], ["Another place", "ZZ"]);
  assert.equal(placeOf({ kind: "x-search", query: "ai agents" }), "", "a column that is not about a place names none");
});

test("a first deck is written down at once: after the app starts again its columns are the same ones", async () => {
  // A page that stayed open over a restart still names the columns by what they were called before.
  const fresh = await startServer({ config: { feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } }, env: { X_BEARER_TOKEN: X_KEY, SCRAPECREATORS_API_KEY: SC_KEY } });
  try {
    const before = (await about(fresh)).columns.map((column) => [column.id, column.kind]);
    await fresh.restart();
    assert.deepEqual((await about(fresh)).columns.map((column) => [column.id, column.kind]), before);
    assert.deepEqual((await about(fresh)).sources.x, { state: "ready", spent: 0, limit: 1 }, "and the limit is still the one the app starts with");
    assert.deepEqual([x.calls.length, sc.calls.length], [0, 0], "nothing was read for it");
  } finally {
    await fresh.stop();
  }
});

test("a column is read when you refresh it, and only then: looking at the deck again reads nothing", async () => {
  const [tiktok] = (await about()).columns;
  const read = await refresh(tiktok.id);
  assert.equal(read.status, 200);
  assert.deepEqual([read.body.column.items.length, read.body.column.items[0].network, read.body.column.cost], [3, "tiktok", { requests: 1 }]);
  assert.ok(Date.now() - Date.parse(read.body.column.at) < 5000, "it says when it was read");
  assert.deepEqual(sc.calls.map((call) => [call.path, call.query]), [["/v1/tiktok/get-trending-feed", { region: "US" }]]);
  assert.equal(read.body.sources.scrapecreators.left, 99, "how many requests are left is kept from the answer");
  const again = await about();
  assert.deepEqual([again.columns[0].items.length, sc.calls.length], [3, 1]);
});

test("what a column showed last is still there after the app starts again, and nothing is read for it", async () => {
  await s.restart();
  const deck = await about();
  assert.deepEqual([deck.columns[0].items.length, deck.sources.scrapecreators.left, sc.calls.length], [3, 99, 0]);
});

test("a search on X: added with what to look for, read on refresh, and what it cost is counted in dollars", async () => {
  const column = await add({ kind: "x-search", query: "  forward deployed engineer " });
  assert.deepEqual([column.kind, column.query, column.title, column.network, column.price], ["x-search", "forward deployed engineer", "forward deployed engineer", "x", { usd: 0.15 }]);
  const before = (await about()).sources.x.spent;
  const read = await refresh(column.id);
  assert.equal(x.calls[0].query.query, "forward deployed engineer -is:retweet -is:reply lang:en min_likes:50 -is:nullcast");
  assert.deepEqual([read.body.column.items.length, read.body.column.cost], [5, { usd: 0.055 }]);
  assert.equal(cents((await about()).sources.x.spent - before), 0.055, "5 posts and 3 authors");
});

test("more of a column: the next ones come under the ones it has, none comes twice, and a plain refresh starts from the newest", async () => {
  x.control.posts = Array.from({ length: 25 }, (_, index) => ({ ...POSTS[index % POSTS.length], id: String(1_990_000_000_000_002_000n - BigInt(index)) }));
  const column = await add({ kind: "x-search", query: "agents" });
  const first = (await refresh(column.id)).body.column;
  assert.deepEqual([first.items.length, first.more], [10, true]);
  const second = (await refresh(column.id, { more: true })).body.column;
  assert.equal(x.calls[1].query.next_token, "n10");
  assert.deepEqual([second.items.length, new Set(second.items.map((item) => item.id)).size, second.more], [20, 20, true]);
  const third = (await refresh(column.id, { more: true })).body.column;
  assert.deepEqual([third.items.length, third.more], [25, false]);
  const newest = (await refresh(column.id)).body.column;
  assert.deepEqual([newest.items.length, newest.more, x.calls[3].query.next_token], [10, true, undefined]);
});

test("the trends on X cost a cent a refresh, and each trend names the search it opens", async () => {
  const trends = (await about()).columns.find((column) => column.kind === "x-trends");
  const read = (await refresh(trends.id)).body.column;
  assert.deepEqual(x.calls.map((call) => call.path), ["/2/trends/by/woeid/1"]);
  assert.deepEqual([read.items.length, read.items[0].kind, read.items[0].text, read.items[0].url, read.cost], [4, "trend", "#AIAgents", "https://x.com/search?q=%23AIAgents", { usd: 0.01 }]);
});

test("the limit for a day stops a refresh that would go over it, before X is asked; raising it lets the refresh through", async () => {
  const column = await add({ kind: "x-search", query: "limit" });
  const spent = (await about()).sources.x.spent;
  const tight = await s.post("/api/feeds-limit", { usd: cents(spent + 0.1) });
  assert.equal(tight.body.sources.x.limit, cents(spent + 0.1));
  const stopped = await refresh(column.id);
  assert.equal(stopped.status, 402);
  assert.match(stopped.body.error, /^Today's limit for reading X would be passed: \$\d+\.\d\d of \$\d+\.\d\d is spent, and this refresh can cost up to \$0\.15\. Raise the limit to go on\.$/);
  assert.equal(x.calls.length, 0, "X was not asked");
  // A cent for the trends still fits.
  const trends = (await about()).columns.find((one) => one.kind === "x-trends");
  assert.equal((await refresh(trends.id)).status, 200);
  await s.post("/api/feeds-limit", { usd: 5 });
  assert.equal((await refresh(column.id)).status, 200);
});

test("the limit is a sum of money from nothing to a hundred dollars; at nothing, X is not read at all", async () => {
  for (const usd of [-1, 101, "a lot", null]) {
    const wrong = await s.post("/api/feeds-limit", { usd });
    assert.deepEqual([wrong.status, wrong.body.error], [400, "The limit for a day is a sum between $0 and $100."]);
  }
  await s.post("/api/feeds-limit", { usd: 0 });
  const trends = (await about()).columns.find((one) => one.kind === "x-trends");
  const off = await refresh(trends.id);
  assert.deepEqual([off.status, off.body.error, x.calls.length], [402, "Reading X is switched off: the limit for a day is $0.00. Raise it to read X.", 0]);
  // ScrapeCreators is not X: it has no such limit.
  assert.equal((await refresh((await about()).columns[0].id)).status, 200);
  await s.post("/api/feeds-limit", { usd: 5 });
});

test("two Trends columns share the last cent while the first read is in flight", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-budget-"));
  const previous = process.env.X_BEARER_TOKEN;
  process.env.X_BEARER_TOKEN = X_KEY;
  try {
    const feeds = new Feeds({ home: dir, config: { x: { base: x.base }, scrapecreators: { base: sc.base }, limitUsd: 0.01 } });
    await feeds.add({ kind: "x-trends", woeid: 23424975 });
    const cols = (await feeds.about()).columns.filter(c => c.kind === "x-trends");
    assert.equal(cols.length, 2);
    const results = await Promise.allSettled(cols.map(c => feeds.refresh(c.id)));
    assert.deepEqual(results.map(r => r.reason?.status || 200).sort(), [200, 402]);
    assert.equal((await feeds.about()).sources.x.spent, 0.01);
  } finally {
    if (previous === undefined) delete process.env.X_BEARER_TOKEN;
    else process.env.X_BEARER_TOKEN = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a new day, as X counts it, starts the sum again", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
  let now = Date.parse("2026-11-25T23:50:00Z");
  process.env.X_BEARER_TOKEN = X_KEY;
  try {
    const feeds = new Feeds({ home: dir, config: { x: { base: x.base }, scrapecreators: { base: sc.base }, now: () => now } });
    const trends = (await feeds.about()).columns.find((column) => column.kind === "x-trends");
    await feeds.refresh(trends.id);
    assert.equal((await feeds.about()).sources.x.spent, 0.01);
    now = Date.parse("2026-11-26T00:05:00Z");
    assert.equal((await feeds.about()).sources.x.spent, 0);
  } finally {
    delete process.env.X_BEARER_TOKEN;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a key from the environment is for the checks: it never goes to the real services", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
  Object.assign(process.env, { X_BEARER_TOKEN: X_KEY, SCRAPECREATORS_API_KEY: SC_KEY, ABRACADABRA_KEYCHAIN: "0" });
  try {
    const feeds = new Feeds({ home: dir, config: {} }); // the real addresses
    assert.deepEqual([await feeds.key("x"), await feeds.key("scrapecreators")], ["", ""]);
    const deck = await feeds.about();
    assert.deepEqual([deck.sources.x.state, deck.sources.scrapecreators.state], ["key", "key"]);
    await assert.rejects(() => feeds.refresh(deck.columns[0].id), /Add your ScrapeCreators key first/);
  } finally {
    for (const name of ["X_BEARER_TOKEN", "SCRAPECREATORS_API_KEY", "ABRACADABRA_KEYCHAIN"]) delete process.env[name];
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("without a key nothing is read: the answer names the one step the column shows", async () => {
  const bare = await startServer({ config: { feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } } });
  try {
    const deck = await about(bare);
    assert.deepEqual(deck.sources, { x: { state: "key", spent: 0, limit: 1 }, scrapecreators: { state: "key", left: null }, "x-user": { state: "client", name: "", callback: `${bare.base}/api/x-signin` } });
    const [tiktok, trends] = deck.columns;
    const one = await refresh(tiktok.id, {}, bare);
    const two = await refresh(trends.id, {}, bare);
    assert.deepEqual([one.status, one.body.error], [400, "Add your ScrapeCreators key first. The column shows the one step for it."]);
    assert.deepEqual([two.status, two.body.error], [400, "Add your X API token first. The column shows the one step for it."]);
    assert.deepEqual([x.calls.length, sc.calls.length], [0, 0]);
  } finally {
    await bare.stop();
  }
});

test("a key you paste is tried at its service first, kept in the Mac's Keychain and in no file or answer, and gone when you take it away", async () => {
  const keychain = fakeKeychain();
  const token = "stand-in-key%2Bwith%2Bpercent%3Dsigns-kept-letter-for-letter";
  x.control.key = token; // X's tokens hold percent signs: one must be kept letter for letter
  const own = await startServer({ config: { feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } }, env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
  try {
    const wrong = await own.post("/api/feeds-keys/x", { key: "not-the-right-token-0009" });
    assert.deepEqual([wrong.status, wrong.body.error, keychain.get("abracadabra.x")], [401, "X did not take this token. Copy it again from X's developer console.", ""]);
    const right = await own.post("/api/feeds-keys/x", { key: `  ${token}  ` });
    assert.deepEqual([right.status, right.body.sources.x.state, keychain.get("abracadabra.x")], [200, "ready", token]);
    assert.deepEqual(x.calls.map((call) => call.path), ["/2/usage/tweets", "/2/usage/tweets"], "a token is tried without reading a post");

    const other = await own.post("/api/feeds-keys/scrapecreators", { key: "not-the-right-key-0009" });
    assert.deepEqual([other.status, other.body.error, keychain.get("abracadabra.scrapecreators")], [401, "ScrapeCreators did not take this key. Copy it again from your ScrapeCreators account.", ""]);
    const good = await own.post("/api/feeds-keys/scrapecreators", { key: SC_KEY });
    assert.deepEqual([good.body.sources.scrapecreators, keychain.get("abracadabra.scrapecreators")], [{ state: "ready", left: 100 }, SC_KEY]);

    // The keys work, are in no file the app keeps, in no answer and not in the log.
    const trends = (await about(own)).columns.find((column) => column.kind === "x-trends");
    assert.equal((await refresh(trends.id, {}, own)).status, 200);
    const files = fs.readdirSync(own.home, { recursive: true }).map((name) => path.join(own.home, String(name))).filter((file) => fs.statSync(file).isFile());
    assert.deepEqual(files.filter((file) => [token, SC_KEY].some((key) => fs.readFileSync(file).includes(key))), []);
    const answers = JSON.stringify([right.body, good.body, await about(own)]);
    assert.ok(!answers.includes(token) && !answers.includes(SC_KEY) && !own.said().includes(token) && !own.said().includes(SC_KEY));

    const gone = await own.post("/api/feeds-keys/x/forget");
    assert.deepEqual([gone.body.sources.x.state, keychain.get("abracadabra.x"), gone.body.sources.scrapecreators.state], ["key", "", "ready"]);
    const odd = await own.post("/api/feeds-keys/x", { key: "two words" });
    assert.deepEqual([odd.status, odd.body.error], [400, "That does not look like a key. Copy it again, in one piece."]);
    const none = await own.post("/api/feeds-keys/somewhere", { key: SC_KEY });
    assert.deepEqual([none.status, none.body.error], [404, "There is no such service here."]);
  } finally {
    await own.stop();
  }
});

test("a token X stops taking marks X as refused: the column says why, and the next good read clears it", async () => {
  const column = await add({ kind: "x-search", query: "refused" });
  x.control.key = "X-changed-its-mind-0003";
  const refusedRead = await refresh(column.id);
  assert.deepEqual([refusedRead.status, refusedRead.body.error], [401, "X did not take your API token. Copy it again from X's developer console."]);
  const deck = await about();
  assert.deepEqual([deck.sources.x.state, deck.columns.find((one) => one.id === column.id).error], ["refused", "X did not take your API token. Copy it again from X's developer console."]);
  x.control.key = X_KEY;
  const fine = await refresh(column.id);
  assert.deepEqual([fine.status, fine.body.sources.x.state, fine.body.column.error], [200, "ready", ""]);
});

test("a read that fails leaves what the column showed, and says what went wrong until the next good read", async () => {
  const [tiktok] = (await about()).columns;
  await refresh(tiktok.id);
  sc.control.broken = "TikTok did not answer";
  const failed = await refresh(tiktok.id);
  assert.deepEqual([failed.status, failed.body.error], [502, "ScrapeCreators could not read this: TikTok did not answer"]);
  const kept = await columnOf(tiktok.id);
  assert.deepEqual([kept.items.length, kept.error], [3, "ScrapeCreators could not read this: TikTok did not answer"]);
  sc.control.broken = "";
  assert.equal((await refresh(tiktok.id)).body.column.error, "");
});

test("one column is not read twice at the same time: the second ask is told so, and X is asked once", async () => {
  const column = await add({ kind: "x-search", query: "twice" });
  x.control.slowMs = 300;
  const both = await Promise.all([refresh(column.id), sleep(60).then(() => refresh(column.id))]);
  assert.deepEqual(both.map((answer) => answer.status), [200, 409]);
  assert.equal(both[1].body.error, "This column is being read right now.");
  assert.equal(x.calls.length, 1);
});

test("columns: added, changed, moved and taken away; what a changed search showed is dropped", async () => {
  const column = await add({ kind: "tiktok-search", query: "ai agents" });
  await refresh(column.id);
  assert.equal((await columnOf(column.id)).items.length, 2);
  const changed = (await s.post(`/api/feeds-columns/${column.id}`, { query: " skate " })).body;
  assert.deepEqual([changed.column.query, changed.column.title, changed.column.items, changed.column.at], ["skate", "skate", [], ""]);
  const first = (await about()).columns[0].id;
  const moved = (await s.post(`/api/feeds-columns/${column.id}`, { before: first })).body;
  assert.deepEqual(moved.columns.slice(0, 2).map((one) => one.id), [column.id, first]);
  const last = (await s.post(`/api/feeds-columns/${column.id}`, { before: "" })).body;
  assert.equal(last.columns.at(-1).id, column.id, "moved to the end");
  const gone = (await s.post(`/api/feeds-columns/${column.id}/remove`)).body;
  assert.ok(!gone.columns.some((one) => one.id === column.id));
});

test("a new search on X starts with good posts only: the most relevant first, 50 likes or more, in English, without replies", async () => {
  const column = await add({ kind: "x-search", query: "agents" });
  assert.deepEqual([column.sort, column.likes, column.lang, column.replies], ["relevancy", 50, "en", "without"]);
  await refresh(column.id);
  assert.deepEqual([x.calls[0].query.query, x.calls[0].query.sort_order], ["agents -is:retweet -is:reply lang:en min_likes:50 -is:nullcast", "relevancy"]);
  // Asked for with choices of its own, it starts with those.
  const own = await add({ kind: "x-search", query: "agents", sort: "recency", likes: 0, lang: "any", replies: "with" });
  assert.deepEqual([own.sort, own.likes, own.lang, own.replies], ["recency", 0, "any", "with"]);
  await refresh(own.id);
  assert.deepEqual([x.calls[1].query.query, x.calls[1].query.sort_order], ["agents -is:retweet -is:nullcast", "recency"]);
});

test("how good a post must be is a choice of the column: changing it drops what the column showed, and what is not one of the choices changes nothing", async () => {
  x.control.posts = [...POSTS, { id: "1990000000000000020", author_id: "9003", ago: 3, text: "エージェントの話", lang: "ja", metrics: { reply: 1, repost: 2, like: 900, quote: 0, bookmark: 0, impression: 5000 } }];
  const column = await add({ kind: "x-search", query: "agents" });
  assert.equal((await refresh(column.id)).body.column.items.length, 5, "every English sample has 50 likes or more");
  const change = async (fields) => (await s.post(`/api/feeds-columns/${column.id}`, fields)).body.column;
  const higher = await change({ likes: 200 });
  assert.deepEqual([higher.likes, higher.items, higher.at, higher.cost], [200, [], "", null], "another bar is another feed");
  const read = (await refresh(column.id)).body.column;
  assert.deepEqual([read.items.map((item) => item.stats.likes), read.cost], [[1200, 301, 520], { usd: 0.035 }], "three posts and two authors: only what passes is read");
  assert.equal(x.calls.at(-1).query.query, "agents -is:retweet -is:reply lang:en min_likes:200 -is:nullcast");
  const wider = await change({ lang: "any" });
  assert.deepEqual([wider.lang, wider.items], ["any", []], "another language is another feed too");
  assert.deepEqual((await refresh(column.id)).body.column.items.map((item) => item.stats.likes), [1200, 301, 520, 900], "any language: the Japanese post comes too");
  const loose = await change({ replies: "with" });
  assert.deepEqual([loose.replies, loose.items], ["with", []], "and so is one with replies");
  await refresh(column.id);
  assert.deepEqual((await change({ sort: "recency" })).items, [], "and one in another order");
  await refresh(column.id);
  assert.deepEqual([x.calls.at(-1).query.query, x.calls.at(-1).query.sort_order], ["agents -is:retweet min_likes:200 -is:nullcast", "recency"]);
  // What is not one of the choices changes nothing, and drops nothing.
  const same = await change({ likes: 7, lang: "xx", replies: "maybe", sort: "random" });
  assert.deepEqual([same.likes, same.lang, same.replies, same.sort, same.items.length], [200, "any", "with", "recency", 4]);
});

test("a filter X does not take is said on the column: it names what X was not asked for", async () => {
  // A server of its own: what X refused is remembered until the app starts again.
  const own = await startServer({ config: { feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } }, env: { X_BEARER_TOKEN: X_KEY, SCRAPECREATORS_API_KEY: SC_KEY } });
  try {
    x.control.refuses = ["min_likes"];
    const column = await add({ kind: "x-search", query: "agents", likes: 200 }, own);
    assert.equal(column.notAsked, undefined, "nothing is said before X was asked");
    const read = (await refresh(column.id, {}, own)).body.column;
    assert.deepEqual([read.notAsked, read.items.map((item) => item.stats.likes), read.cost], [["min_likes"], [1200, 301, 520], { usd: 0.055 }], "under the bar is left out here, and all five posts X handed out are paid for");
    assert.deepEqual((await columnOf(column.id, own)).notAsked, ["min_likes"], "and it is still said when the deck is looked at again");
    // Another bar is another feed: nothing was read for it yet, so nothing is said about it.
    assert.equal((await own.post(`/api/feeds-columns/${column.id}`, { likes: 50 })).body.column.notAsked, undefined);
  } finally {
    await own.stop();
  }
});

test("a new search on TikTok starts with the most liked videos of this week; the order and how old a video may be are choices of the column", async () => {
  const column = await add({ kind: "tiktok-search", query: "ai agents" });
  assert.deepEqual([column.sort, column.posted], ["most-liked", "this-week"]);
  await refresh(column.id);
  assert.deepEqual([sc.calls[0].query.sort_by, sc.calls[0].query.date_posted], ["most-liked", "this-week"]);
  const changed = (await s.post(`/api/feeds-columns/${column.id}`, { sort: "relevance", posted: "last-3-months" })).body.column;
  assert.deepEqual([changed.sort, changed.posted, changed.items], ["relevance", "last-3-months", []]);
  await refresh(column.id);
  assert.deepEqual([sc.calls[1].query.sort_by, sc.calls[1].query.date_posted], ["relevance", "last-3-months"]);
  const same = (await s.post(`/api/feeds-columns/${column.id}`, { sort: "loudest", posted: "last-century" })).body.column;
  assert.deepEqual([same.sort, same.posted, same.items.length], ["relevance", "last-3-months", 2], "what is not one of the choices changes nothing");
});

test("which posts or videos a search column asks for is said in a few words: they stand under its name", () => {
  assert.equal(pickWords({ kind: "x-search", sort: "relevancy", likes: 50, lang: "en", replies: "without" }), "50+ likes · English");
  assert.equal(pickWords({ kind: "x-search", sort: "relevancy", likes: 1000, lang: "any" }), "1K+ likes");
  // A column from before there were choices: any post, the newest first.
  assert.equal(pickWords({ kind: "x-search", query: "agents" }), "Any post · newest first");
  assert.equal(pickWords({ kind: "tiktok-search", sort: "most-liked", posted: "this-week" }), "Most liked · this week");
  assert.equal(pickWords({ kind: "tiktok-search" }), "Most relevant · this week", "a column from before there were choices is read the way the server reads it");
  assert.equal(pickWords({ kind: "tiktok-search", sort: "date-posted", posted: "all-time" }), "Newest · any time");
  assert.equal(pickWords({ kind: "linkedin-search" }), "The last day");
  assert.equal(pickWords({ kind: "linkedin-search", posted: "last-month" }), "The last month");
  assert.deepEqual([pickWords({ kind: "x-trends", woeid: 1 }), pickWords({ kind: "tiktok-trending" })], ["", ""], "a column that is no search has no such choices");
});

test("a search needs something to look for; a column that does not exist cannot be added, read or changed", async () => {
  const empty = await s.post("/api/feeds-columns", { kind: "x-search", query: "   " });
  assert.deepEqual([empty.status, empty.body.error], [400, "Say what to look for."]);
  const long = await s.post("/api/feeds-columns", { kind: "x-search", query: "x".repeat(401) });
  assert.deepEqual([long.status, long.body.error], [400, "That is too long to look for: keep it under 400 letters."]);
  const odd = await s.post("/api/feeds-columns", { kind: "everything" });
  assert.deepEqual([odd.status, odd.body.error], [400, "There is no such column."]);
  for (const address of ["/api/feeds-columns/nope/refresh", "/api/feeds-columns/nope", "/api/feeds-columns/nope/remove"]) {
    const missing = await s.post(address, {});
    assert.deepEqual([missing.status, missing.body.error], [404, "That column is gone."]);
  }
});

test("trending reels, trending Shorts and a search on LinkedIn are columns like the others", async () => {
  const reels = await add({ kind: "instagram-trending" });
  const shorts = await add({ kind: "youtube-trending" });
  const linkedin = await add({ kind: "linkedin-search", query: "ai agents" });
  const read = [];
  for (const column of [reels, shorts, linkedin]) read.push((await refresh(column.id)).body.column);
  assert.deepEqual(read.map((column) => [column.network, column.title, column.items.length, column.items[0].kind, column.cost]), [
    ["instagram", "Trending reels", 2, "video", { requests: 1 }],
    ["youtube", "Trending Shorts", 2, "video", { requests: 1 }],
    ["linkedin", "ai agents", 2, "post", { requests: 1 }],
  ]);
  assert.deepEqual(sc.calls.map((call) => call.path), ["/v1/instagram/reels/trending", "/v1/youtube/shorts/trending", "/v1/linkedin/search/posts"]);
});

test("changing anything takes the page's pass; looking at the deck does not", async () => {
  const [column] = (await about()).columns;
  for (const address of ["/api/feeds-columns", `/api/feeds-columns/${column.id}/refresh`, "/api/feeds-limit", "/api/feeds-keys/x"]) {
    const res = await fetch(s.base + address, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    assert.equal(res.status, 403, address);
  }
  assert.equal((await fetch(`${s.base}/api/feeds`)).status, 200);
  assert.equal(sc.calls.length, 0);
});

test("the open pages are told when a column was read, with the column and the sums", async () => {
  const live = listen(s);
  try {
    const [tiktok] = (await about()).columns;
    await refresh(tiktok.id);
    for (let tries = 0; tries < 80 && !live.heard().some((event) => event.type === "feeds"); tries++) await sleep(25);
    const told = live.heard().filter((event) => event.type === "feeds").at(-1).data;
    assert.deepEqual([told.column.id, told.column.items.length, typeof told.sources.x.spent], [tiktok.id, 3, "number"]);
  } finally {
    live.stop();
  }
});
