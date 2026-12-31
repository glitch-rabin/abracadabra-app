// Your own TikTok in the Socials deck: a column of your own videos, newest first, each with its numbers, read
// through ScrapeCreators with your own key (no sign-in at TikTok: what anyone can see of your account).
// Checked on a private server against a stand-in for ScrapeCreators on this Mac: nothing goes online, nothing is
// billed.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.mjs";
import { fakeScrapeCreators } from "./fake-scrapecreators.mjs";
import { KINDS, titleOf, priceShort } from "../../web/feeds-rules.js";

const KEY = "stand-in-key-0001";
let sc;
let s;

before(async () => {
  sc = await fakeScrapeCreators({ key: KEY });
  s = await startServer({ config: { feeds: { scrapecreators: { base: sc.base } } }, env: { SCRAPECREATORS_API_KEY: KEY } });
});

after(async () => {
  await s?.stop();
  await sc?.stop();
});

beforeEach(() => {
  sc.calls.length = 0;
});

const add = (fields) => s.post("/api/feeds-columns", fields);
const refresh = (id, body = {}) => s.post(`/api/feeds-columns/${id}/refresh`, body);
const columnOf = async (id) => (await s.get("/api/feeds")).body.columns.find((column) => column.id === id);

test("your TikTok is a kind of column: it asks for your handle, its head names it, and a refresh costs one request", () => {
  assert.deepEqual(KINDS["tiktok-profile"], { source: "scrapecreators", network: "tiktok", name: "Your TikTok", title: "Your TikTok", needs: "handle", hint: "Your handle, like @yourname", shows: "videos" });
  assert.equal(titleOf({ kind: "tiktok-profile", query: "yourhandle" }), "@yourhandle");
  assert.equal(priceShort("tiktok-profile"), "1 request");
});

test("a handle is taken as you would type it: with or without @, or the address of the profile; anything else is refused", async () => {
  for (const typed of ["yourhandle", " @yourhandle ", "https://www.tiktok.com/@yourhandle?lang=en"]) {
    const column = (await add({ kind: "tiktok-profile", query: typed })).body.column;
    assert.deepEqual([column.query, column.title], ["yourhandle", "@yourhandle"], typed);
  }
  const refused = await add({ kind: "tiktok-profile", query: "not a handle!" });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /TikTok handle/);
  assert.equal(sc.calls.length, 0, "adding a column reads nothing");
});

test("your TikTok shows your own videos, newest first, each with its views, likes, replies and shares; More reads on", async () => {
  const column = (await add({ kind: "tiktok-profile", query: "@yourhandle" })).body.column;
  await refresh(column.id);
  const first = await columnOf(column.id);
  assert.deepEqual(
    sc.calls.map((call) => [call.path, call.query.handle, call.query.sort_by]),
    [["/v3/tiktok/profile/videos", "yourhandle", "latest"]],
  );
  assert.equal(first.items.length, 2);
  assert.ok(first.items.every((item) => item.author.handle === "yourhandle"), "they are yours");
  assert.deepEqual(first.items.find((item) => item.id === "7500000000000000001").stats, { views: 2_100_000, likes: 310_000, replies: 4100, shares: 12_000 });
  assert.equal(first.more, true, "there are more of your videos");
  await refresh(column.id, { more: true });
  const both = await columnOf(column.id);
  assert.equal(sc.calls[1].query.max_cursor, "2", "More reads on from where the last page ended");
  assert.equal(both.items.length, 3);
  assert.equal(both.more, false, "all of them are read");
});

test("your TikTok column does not hide the question about your topics: a handle is not a topic", async () => {
  const deck = (await s.get("/api/feeds")).body;
  assert.ok(deck.columns.some((column) => column.kind === "tiktok-profile"));
  assert.ok(deck.columns.every((column) => column.kind !== "tiktok-profile" || KINDS[column.kind].needs !== "query"));
});
