// How the Socials deck reads X: through X's own API, with your own token (server/feeds-x.mjs).
// Checked against a stand-in on this Mac that answers as X's reference describes: nothing goes online and
// nothing is billed.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fakeX, POSTS } from "./fake-x.mjs";
import { X, Unreachable, costOf } from "../feeds-x.mjs";

const KEY = "stand-in-token-0001";
let stand;
let x;

before(async () => {
  stand = await fakeX({ key: KEY });
});
after(() => stand.stop());
beforeEach(() => {
  x = new X({ base: stand.base, key: KEY });
  Object.assign(stand.control, { key: KEY, busy: false, capped: false, down: false, newNames: false, posts: POSTS, refuses: [], refusesPlainly: false });
  stand.calls.length = 0;
  X.forgetNames();
});

const refused = async (run) => {
  try {
    await run();
  } catch (err) {
    return err;
  }
  return assert.fail("it should have been refused");
};

test("a search asks X for ten posts, newest first, without reposts and without ads, with the token in the Authorization header", async () => {
  await x.search({ query: "forward deployed engineer" });
  assert.deepEqual(stand.calls, [
    {
      path: "/2/tweets/search/recent",
      key: KEY,
      query: { query: "forward deployed engineer -is:retweet -is:nullcast", max_results: "10", sort_order: "recency", expansions: "author_id,attachments.media_keys", "tweet.fields": "created_at,public_metrics,author_id,lang,in_reply_to_user_id", "user.fields": "name,username,profile_image_url", "media.fields": "type,url,preview_image_url" },
    },
  ]);
});

test("a search that already says what to do with reposts is left as you wrote it, and it can ask for the most relevant first", async () => {
  await x.search({ query: "agents is:retweet", sort: "relevancy" });
  assert.equal(stand.calls[0].query.query, "agents is:retweet -is:nullcast");
  assert.equal(stand.calls[0].query.sort_order, "relevancy");
});

test("a post comes back with its address, words, time, author and numbers; a picture or a video's still comes along", async () => {
  const { items } = await x.search({ query: "agents" });
  assert.equal(items.length, 5);
  const [first, second, , fourth] = items;
  const minutesAgo = Math.round((Date.now() - Date.parse(first.at)) / 60_000);
  assert.deepEqual(
    { ...first, at: minutesAgo },
    {
      id: "1990000000000000005",
      network: "x",
      kind: "post",
      url: "https://x.com/founder_devtools/status/1990000000000000005",
      text: "Hot take: forward deployed engineer is the only AI job title that still exists in three years.",
      at: 12,
      author: { name: "Founder, dev tools", handle: "founder_devtools", avatar: "https://127.0.0.1:9/x/profile_images/9001/face_normal.jpg", url: "https://x.com/founder_devtools" },
      stats: { replies: 48, reposts: 131, likes: 1200, views: 88_000 },
      media: [],
    },
  );
  assert.deepEqual(second.media, [{ type: "photo", url: "https://127.0.0.1:9/x/media/771.jpg" }]);
  assert.deepEqual(fourth.media, [{ type: "video", url: "https://127.0.0.1:9/x/ext_tw_video_thumb/772/pu/img/still.jpg" }]);
});

test("what a search costs is counted from what came back: every post, and every author once", async () => {
  const found = await x.search({ query: "agents" });
  assert.deepEqual(found.billed, { posts: 5, users: 3 });
  assert.equal(costOf(found.billed), 0.055); // 5 posts at $0.005, 3 authors at $0.01
  assert.equal(costOf({ trends: 1 }), 0.01);
});

test("a search that finds nothing gives an empty list and costs nothing", async () => {
  assert.deepEqual(await x.search({ query: "nothing like this" }), { items: [], next: "", billed: { posts: 0, users: 0 }, dropped: [] });
});

test("more of a search: the mark for the next ten is handed back, and taken", async () => {
  stand.control.posts = Array.from({ length: 25 }, (_, index) => ({ ...POSTS[index % POSTS.length], id: String(1_990_000_000_000_001_000n - BigInt(index)) }));
  const first = await x.search({ query: "agents" });
  assert.deepEqual([first.items.length, first.next], [10, "n10"]);
  const second = await x.search({ query: "agents", next: first.next });
  assert.equal(stand.calls[1].query.next_token, "n10");
  assert.deepEqual([second.items.length, second.next, second.items[0].id], [10, "n20", String(1_990_000_000_000_001_000n - 10n)]);
  const third = await x.search({ query: "agents", next: second.next });
  assert.deepEqual([third.items.length, third.next], [5, ""]);
});

// ---------------------------------------------------------------- good posts only
const FILTERED = "agents -is:retweet -is:reply lang:en min_likes:200 -is:nullcast";
const ODD_ONES = [
  { id: "1990000000000000010", author_id: "9003", ago: 5, text: "エージェントの話", lang: "ja", metrics: { reply: 1, repost: 2, like: 900, quote: 0, bookmark: 0, impression: 5000 } },
  { id: "1990000000000000011", author_id: "9002", ago: 6, text: "Agreed, agents all the way.", reply_to: "9001", metrics: { reply: 0, repost: 0, like: 700, quote: 0, bookmark: 0, impression: 3000 } },
  { id: "1990000000000000012", author_id: "9002", ago: 7, text: "Agents are eating the world.", repost: "staff_engineer", metrics: { reply: 0, repost: 0, like: 800, quote: 0, bookmark: 0, impression: 3000 } },
];

test("good posts only: X itself is asked for posts with at least so many likes, in one language, without replies; only what passes comes back and is paid for", async () => {
  stand.control.posts = [...POSTS, ...ODD_ONES];
  const found = await x.search({ query: "agents", sort: "relevancy", likes: 200, lang: "en", replies: "without" });
  assert.deepEqual([stand.calls.length, stand.calls[0].query.query, stand.calls[0].query.sort_order], [1, FILTERED, "relevancy"]);
  assert.deepEqual(found.items.map((item) => item.stats.likes), [1200, 301, 520]);
  assert.deepEqual([found.billed, costOf(found.billed), found.dropped], [{ posts: 3, users: 2 }, 0.035, []]);
});

test("what your own words already say about likes, language or replies is left as you wrote it", async () => {
  stand.control.posts = [...POSTS, ...ODD_ONES];
  const found = await x.search({ query: "agents min_likes:5 lang:ja", likes: 1000, lang: "en", replies: "without" });
  assert.equal(stand.calls[0].query.query, "agents min_likes:5 lang:ja -is:retweet -is:reply -is:nullcast");
  assert.deepEqual(found.items.map((item) => item.id), ["1990000000000000010"], "the Japanese post with 900 likes: your words count, not the column's choices");
  stand.calls.length = 0;
  await x.search({ query: "agents is:reply", replies: "without" });
  assert.equal(stand.calls[0].query.query, "agents is:reply -is:retweet -is:nullcast");
});

test("X does not take the filter for likes: the search is asked once more without it, what is under the bar is left out here, and the answer says which filter X did not take", async () => {
  stand.control.refuses = ["min_likes"];
  const found = await x.search({ query: "agents", likes: 200, lang: "en", replies: "without" });
  assert.deepEqual(stand.calls.map((call) => call.query.query), [FILTERED, "agents -is:retweet -is:reply lang:en -is:nullcast"]);
  assert.deepEqual(found.items.map((item) => item.stats.likes), [1200, 301, 520]);
  assert.deepEqual(found.dropped, ["min_likes"]);
  assert.deepEqual(found.billed, { posts: 5, users: 3 }, "every post X handed out is paid for, shown or not");
  // It is remembered: the next search does not ask for it again.
  stand.calls.length = 0;
  const next = await new X({ base: stand.base, key: KEY }).search({ query: "agents", likes: 50 });
  assert.deepEqual(stand.calls.map((call) => call.query.query), ["agents -is:retweet -is:nullcast"]);
  assert.deepEqual([next.items.length, next.dropped], [5, ["min_likes"]]);
});

test("X does not say which filter it does not take: the search is asked once more with your own words alone, and likes, language, replies and reposts are kept to here", async () => {
  Object.assign(stand.control, { refuses: ["lang"], refusesPlainly: true, posts: [...POSTS, ...ODD_ONES] });
  const found = await x.search({ query: "agents", likes: 200, lang: "en", replies: "without" });
  assert.deepEqual(stand.calls.map((call) => call.query.query), [FILTERED, "agents"]);
  assert.deepEqual(found.items.map((item) => item.stats.likes), [1200, 301, 520], "the Japanese post, the reply, the repost and the ones under 200 likes are left out");
  assert.deepEqual(found.dropped, ["is:retweet", "is:reply", "lang", "min_likes", "is:nullcast"]);
  assert.deepEqual(found.billed, { posts: 8, users: 3 });
});

test("words of your own that X cannot read are answered with X's own words, and no filter is given up for them", async () => {
  stand.control.refuses = ["badop"];
  const err = await refused(() => x.search({ query: "agents badop:1", likes: 50 }));
  assert.equal(err.status, 400);
  assert.match(err.message, /^X did not take this: .*invalid operator 'badop'/);
  assert.deepEqual(stand.calls.map((call) => call.query.query), ["agents badop:1 -is:retweet min_likes:50 -is:nullcast", "agents badop:1"]);
  stand.control.refuses = [];
  stand.calls.length = 0;
  await x.search({ query: "agents", likes: 50 });
  assert.equal(stand.calls[0].query.query, "agents -is:retweet min_likes:50 -is:nullcast", "the filters are asked for again");
});

test("trends: what is talked about in a place, with how many posts where X says so, and the search each one opens", async () => {
  const found = await x.trends({ woeid: 1 });
  assert.deepEqual(stand.calls, [{ path: "/2/trends/by/woeid/1", key: KEY, query: { max_trends: "20" } }]);
  assert.equal(found.place, "Worldwide");
  assert.deepEqual(found.billed, { trends: 1 });
  assert.deepEqual(found.items, [
    { id: "trend:#AIAgents", network: "x", kind: "trend", text: "#AIAgents", url: "https://x.com/search?q=%23AIAgents", stats: { posts: 182_000 } },
    { id: "trend:Forward Deployed", network: "x", kind: "trend", text: "Forward Deployed", url: "https://x.com/search?q=Forward%20Deployed", stats: { posts: 24_500 } },
    { id: "trend:Claude", network: "x", kind: "trend", text: "Claude", url: "https://x.com/search?q=Claude", stats: {} },
    { id: "trend:GTM engineer", network: "x", kind: "trend", text: "GTM engineer", url: "https://x.com/search?q=GTM%20engineer", stats: { posts: 3100 } },
  ]);
});

test("a token X does not take is said so, with the status that says it is the key", async () => {
  const err = await refused(() => new X({ base: stand.base, key: "another-token-0002" }).search({ query: "agents" }));
  assert.deepEqual([err.status, err.message], [401, "X did not take your API token. Copy it again from X's developer console."]);
});

test("when X asks to wait, the answer says until when", async () => {
  stand.control.busy = true;
  const err = await refused(() => x.search({ query: "agents" }));
  assert.equal(err.status, 429);
  assert.match(err.message, /^X asks to wait: too many calls in a row\. Try again at \d{2}:\d{2}\.$/);
  assert.ok(err.until > Date.now() + 500_000 && err.until < Date.now() + 700_000, "the time to wait until is ten minutes from now");
});

test("used-up credits at X, or the spending limit you set there, are told apart from a wait", async () => {
  stand.control.capped = true;
  const err = await refused(() => x.search({ query: "agents" }));
  assert.deepEqual([err.status, err.message], [402, "X has stopped answering: your credits there are used up, or the spending limit you set at X is reached."]);
});

test("a search X cannot read is answered with X's own words", async () => {
  const err = await refused(() => x.search({ query: "agents", count: 5 }));
  assert.deepEqual([err.status, err.message], [400, "X did not take this: The `max_results` query parameter value [5] is not between 10 and 100"]);
});

test("no connection is its own kind of trouble: nothing was read, nothing is billed", async () => {
  stand.control.down = true;
  await assert.rejects(() => x.search({ query: "agents" }), Unreachable);
});

test("X only takes the new name of the fields: the search asks once more with it, and remembers it", async () => {
  stand.control.newNames = true;
  const { items } = await x.search({ query: "agents" });
  assert.equal(items[0].stats.reposts, 131, "a repost count under its new name is read too");
  assert.deepEqual(stand.calls.map((call) => [call.query["tweet.fields"] !== undefined, call.query["post.fields"] !== undefined]), [
    [true, false],
    [false, true],
  ]);
  stand.calls.length = 0;
  await new X({ base: stand.base, key: KEY }).search({ query: "agents" });
  assert.deepEqual(stand.calls.map((call) => call.query["post.fields"]), ["created_at,public_metrics,author_id,lang,in_reply_to_user_id"]);
});

test("a token is tried without reading a single post: X is asked how much was used", async () => {
  const usage = await x.check();
  assert.deepEqual([usage.cap, typeof usage.used], [3_000_000, "number"]);
  assert.deepEqual(stand.calls.map((call) => call.path), ["/2/usage/tweets"]);
  const err = await refused(() => new X({ base: stand.base, key: "another-token-0002" }).check());
  assert.equal(err.status, 401);
});
