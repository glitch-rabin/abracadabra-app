// How the Socials deck reads TikTok, Instagram, YouTube and LinkedIn: through ScrapeCreators, with your own key
// (server/feeds-scrapecreators.mjs). Checked against a stand-in on this Mac that answers as the service's
// reference describes: nothing goes online and nothing is charged.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { fakeScrapeCreators } from "./fake-scrapecreators.mjs";
import { ScrapeCreators, Unreachable } from "../feeds-scrapecreators.mjs";

const KEY = "stand-in-key-0001";
let stand;
let sc;

before(async () => {
  stand = await fakeScrapeCreators({ key: KEY });
});
after(() => stand.stop());
beforeEach(() => {
  sc = new ScrapeCreators({ base: stand.base, key: KEY });
  Object.assign(stand.control, { key: KEY, credits: 100, down: false, broken: "" });
  stand.calls.length = 0;
});

const refused = async (run) => {
  try {
    await run();
  } catch (err) {
    return err;
  }
  return assert.fail("it should have been refused");
};
/** An item with its time as minutes ago, so it can be compared as a whole. */
const aged = (item) => ({ ...item, at: Math.round((Date.now() - Date.parse(item.at)) / 60_000) });

test("what is trending on TikTok: one request for a country, the key in the service's own header", async () => {
  const found = await sc.tiktokTrending({ region: "US" });
  assert.deepEqual(stand.calls, [{ path: "/v1/tiktok/get-trending-feed", key: KEY, query: { region: "US" } }]);
  assert.deepEqual(found.credits, { charged: 1, left: 99 });
  assert.equal(found.items.length, 3);
});

test("a TikTok video comes back with its address, words, author, numbers, cover, sound and length", async () => {
  const { items } = await sc.tiktokTrending({ region: "US" });
  assert.deepEqual(aged(items[0]), {
    id: "7500000000000000001",
    network: "tiktok",
    kind: "video",
    url: "https://www.tiktok.com/@skatefilmer/video/7500000000000000001",
    text: "POV: the filmer never puts the camera down #skate",
    at: 300,
    author: { name: "Skate filmer", handle: "skatefilmer", avatar: "https://127.0.0.1:9/tiktok/avatar-101.jpeg", url: "https://www.tiktok.com/@skatefilmer" },
    stats: { views: 2_100_000, likes: 310_000, replies: 4100, shares: 12_000 },
    cover: "https://127.0.0.1:9/tiktok/cover-1.jpeg",
    sound: "original sound",
    seconds: 14,
  });
});

test("a video the service hands over without a handle, a face or a cover still comes: what is missing is left empty", async () => {
  const { items } = await sc.tiktokTrending({ region: "US" });
  assert.deepEqual(
    { author: items[1].author, cover: items[1].cover, url: items[1].url, text: items[1].text },
    { author: { name: "Founder, dev tools", handle: "", avatar: "", url: "" }, cover: "", url: "https://www.tiktok.com/@102/video/7500000000000000002", text: "I asked 3 AIs the same question. They disagreed." },
  );
});

test("a search on TikTok: what to look for, how to sort and how old, and the mark for more", async () => {
  const first = await sc.tiktokSearch({ query: "ai agents" });
  assert.deepEqual(stand.calls[0], { path: "/v1/tiktok/search/keyword", key: KEY, query: { query: "ai agents", sort_by: "relevance", date_posted: "this-week" } });
  assert.deepEqual([first.items.map((item) => item.id), first.next], [["7500000000000000001", "7500000000000000002"], "2"]);
  assert.equal(first.items[0].url, "https://www.tiktok.com/@skatefilmer/video/7500000000000000001", "a search names the address differently: it is read all the same");
  const second = await sc.tiktokSearch({ query: "ai agents", sort: "most-liked", posted: "this-month", next: first.next });
  assert.deepEqual(stand.calls[1].query, { query: "ai agents", sort_by: "most-liked", date_posted: "this-month", cursor: "2" });
  assert.deepEqual([second.items.map((item) => item.id), second.next], [["7500000000000000003"], "3"]);
  const none = await sc.tiktokSearch({ query: "nothing like this" });
  assert.deepEqual([none.items, none.next], [[], ""]);
});

test("trending reels on Instagram: the same shape, with what a reel has", async () => {
  const { items, credits } = await sc.instagramTrending();
  assert.deepEqual(stand.calls, [{ path: "/v1/instagram/reels/trending", key: KEY, query: {} }]);
  assert.equal(credits.charged, 1);
  assert.deepEqual(aged(items[0]), {
    id: "3700000000000000001",
    network: "instagram",
    kind: "video",
    url: "https://www.instagram.com/reel/DAbc123/",
    text: "The gas station at 2 am. One light on, boards against the wall.",
    at: 400,
    author: { name: "Night skate", handle: "nightskate", avatar: "https://127.0.0.1:9/instagram/face-201.jpg", url: "https://www.instagram.com/nightskate/" },
    stats: { views: 620_000, likes: 50_800, replies: 412 },
    cover: "https://127.0.0.1:9/instagram/reel-1.jpg",
    sound: "Original audio",
    seconds: 0,
  });
  assert.deepEqual([items[1].text, items[1].author.name, items[1].sound], ["", "", ""]);
});

test("trending Shorts on YouTube: the title is its words, the channel its author", async () => {
  const { items } = await sc.youtubeTrending();
  assert.deepEqual(stand.calls, [{ path: "/v1/youtube/shorts/trending", key: KEY, query: {} }]);
  assert.deepEqual(aged(items[0]), {
    id: "yt000000001",
    network: "youtube",
    kind: "video",
    url: "https://www.youtube.com/watch?v=yt000000001",
    text: "Three agents, one question",
    at: 800,
    author: { name: "Builder Daily", handle: "builderdaily", avatar: "", url: "https://www.youtube.com/@builderdaily" },
    stats: { views: 1_250_000, likes: 48_000, replies: 900 },
    cover: "https://127.0.0.1:9/youtube/vi/yt000000001/hq720.jpg",
    sound: "",
    seconds: 42,
  });
  assert.deepEqual(items[1].stats, { views: 310_000, replies: 120 }, "a number the service does not have is left out, not shown as zero");
});

test("a search on LinkedIn: posts with who wrote them and how many follow them, and a post's own number as its name", async () => {
  const found = await sc.linkedinSearch({ query: "ai agents" });
  assert.deepEqual(stand.calls, [{ path: "/v1/linkedin/search/posts", key: KEY, query: { query: "ai agents", date_posted: "last-day" } }]);
  assert.deepEqual(aged(found.items[0]), {
    id: "7400000000000000001",
    network: "linkedin",
    kind: "post",
    url: "https://www.linkedin.com/posts/coo-logistics_ai-agents-activity-7400000000000000001-AbCd",
    text: "We ran a 6 week pilot with AI agents in support. What surprised me was not the speed.",
    at: 120,
    // How many follow the writer comes with the post: it says whose readers a comment would reach.
    author: { name: "COO, logistics", handle: "", avatar: "https://127.0.0.1:9/linkedin/face-301.jpg", url: "https://www.linkedin.com/in/coo-logistics", followers: 18_400 },
    stats: { likes: 412, replies: 57 },
    media: [{ type: "photo", url: "https://127.0.0.1:9/linkedin/post-1.jpg" }],
  });
  assert.deepEqual([found.items[1].media, found.next], [[], "2"]);
  await sc.linkedinSearch({ query: "ai agents", posted: "last-day", next: "2" });
  assert.deepEqual(stand.calls[1].query, { query: "ai agents", date_posted: "last-day", cursor: "2" });
});

test("how many requests are left is asked without spending one", async () => {
  assert.deepEqual(await sc.balance(), { left: 100 });
  assert.deepEqual(stand.calls.map((call) => call.path), ["/v1/account/credit-balance"]);
  assert.equal(stand.control.credits, 100);
});

test("a key the service does not take, used-up requests, a read that failed and no connection are told apart", async () => {
  const wrong = await refused(() => new ScrapeCreators({ base: stand.base, key: "another-key-0002" }).tiktokTrending({ region: "US" }));
  assert.deepEqual([wrong.status, wrong.message], [401, "ScrapeCreators did not take your key. Copy it again from your ScrapeCreators account."]);

  stand.control.credits = 0;
  const empty = await refused(() => sc.tiktokTrending({ region: "US" }));
  assert.deepEqual([empty.status, empty.message], [402, "Your requests at ScrapeCreators are used up. Buy more there, then refresh again."]);

  Object.assign(stand.control, { credits: 100, broken: "TikTok did not answer" });
  const failed = await refused(() => sc.tiktokTrending({ region: "US" }));
  assert.deepEqual([failed.status, failed.message], [502, "ScrapeCreators could not read this: TikTok did not answer"]);
  assert.equal(stand.control.credits, 100, "a read that failed takes no request");

  Object.assign(stand.control, { broken: "", down: true });
  await assert.rejects(() => sc.tiktokTrending({ region: "US" }), Unreachable);
});
