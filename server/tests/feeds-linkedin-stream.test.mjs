// LinkedIn's stream in the Socials deck (server/feeds.mjs): the posts worth a comment come in by themselves.
// - Your people: a feed of the people whose followers you want to reach, given by their LinkedIn addresses. A read
//   looks at each profile for the latest posts, and reads a post for its numbers only the first time it shows.
// - The stream: once you switch it on, your LinkedIn searches and your people are read by themselves, every hour
//   between 8:00 and 20:00 on this Mac's clock, while today's requests stay under the limit you set. Off, nothing is
//   read by itself.
// - Every post a feed shows says when it first came in, so the page can mark what is new.
// Checked against a stand-in for ScrapeCreators on this Mac, with a clock of its own: nothing goes online, nothing
// is billed.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakeScrapeCreators } from "./fake-scrapecreators.mjs";
import { Feeds } from "../feeds.mjs";
import { titleOf, priceWords } from "../../web/feeds-rules.js";

const KEY = "stand-in-key-0001";
let sc;
let dir;
let now;

/** A post of someone's: its address, its first words, how long ago it went up (minutes) and its numbers. */
const post = (who, n, ago, comments) => ({ url: `https://www.linkedin.com/posts/${who}_post-activity-74200000000000000${n}-Xx${n}`, title: `Post ${n} by ${who}…`, description: `Post ${n} by ${who}, whole.`, ago, likeCount: comments * 5, commentCount: comments, image: "", author: { name: `Name of ${who}`, url: `https://www.linkedin.com/in/${who}` } });
const PEOPLE = { "cto-one": [post("cto-one", 11, 30, 40), post("cto-one", 12, 3000, 9)], "vp-two": [post("vp-two", 21, 90, 120)] };
const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime(); // on this Mac's clock
const reads = () => sc.calls.map((call) => (call.path.endsWith("/search/posts") ? `search ${call.query.query}` : `${call.path.replace("/v1/linkedin/", "")} ${call.query.url.replace(/^https:\/\/www\.linkedin\.com\/(in|posts)\//, "").replace(/_post-activity.*/, "").replace(/\/$/, "")}`));

before(async () => {
  process.env.SCRAPECREATORS_API_KEY = KEY;
  sc = await fakeScrapeCreators({ key: KEY, credits: 1000 });
  sc.control.people = PEOPLE;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-stream-"));
});
after(async () => {
  delete process.env.SCRAPECREATORS_API_KEY;
  await sc.stop();
});

const feedsAt = (home) => new Feeds({ home, config: { scrapecreators: { base: sc.base }, now: () => now, streamMs: 0 } });

test("your people are a feed: their addresses as you would type them, each profile read for its latest posts, each post read once", async () => {
  now = at(8, 9);
  const feeds = feedsAt(fs.mkdtempSync(path.join(dir, "people-")));
  const refused = await feeds.add({ kind: "linkedin-people", people: "linkedin.com/in/cto-one\nnot an address!" }).catch((err) => err);
  assert.deepEqual([refused.status, refused.message], [400, "“not an address!” is not a LinkedIn address. Say each one like linkedin.com/in/name."]);
  const { column } = await feeds.add({ kind: "linkedin-people", people: " linkedin.com/in/cto-one \n\nhttps://www.linkedin.com/in/vp-two/\ncto-one" });
  assert.deepEqual([column.title, column.people, titleOf({ kind: "linkedin-people", people: ["a", "b"] })], ["Your people", ["cto-one", "vp-two"], "Your people"]);
  assert.equal(priceWords("linkedin-people", { people: ["a", "b"] }), "up to 8 requests");
  sc.calls.length = 0;
  const first = (await feeds.refresh(column.id)).column;
  assert.deepEqual(reads(), ["profile cto-one", "post cto-one", "post cto-one", "profile vp-two", "post vp-two"]);
  // Newest first, whoever wrote it: who, and how much is said under it.
  assert.deepEqual(first.items.map((item) => [item.author.name, item.stats.replies, item.person]), [["Name of cto-one", 40, "cto-one"], ["Name of vp-two", 120, "vp-two"], ["Name of cto-one", 9, "cto-one"]]);
  assert.deepEqual(first.cost, { requests: 5 });
  // Read again: the profiles only. A post that came up since is read; the ones read before are not again.
  sc.control.people = { ...PEOPLE, "vp-two": [post("vp-two", 22, 5, 3), ...PEOPLE["vp-two"]] };
  sc.calls.length = 0;
  const again = (await feeds.refresh(column.id)).column;
  assert.deepEqual(reads(), ["profile cto-one", "profile vp-two", "post vp-two"]);
  assert.deepEqual(again.items.map((item) => item.text), ["Post 22 by vp-two, whole.", "Post 11 by cto-one, whole.", "Post 21 by vp-two, whole.", "Post 12 by cto-one, whole."]);
  assert.deepEqual(again.cost, { requests: 3 });
  sc.control.people = PEOPLE;
});

test("every post says when it first came in: one read again keeps that time, a new one has the time it came", async () => {
  now = at(8, 9);
  const feeds = feedsAt(fs.mkdtempSync(path.join(dir, "seen-")));
  const { column } = await feeds.add({ kind: "linkedin-people", people: "cto-one" });
  const first = (await feeds.refresh(column.id)).column.items;
  assert.ok(first.every((item) => item.seen === new Date(at(8, 9)).toISOString()));
  now = at(8, 11);
  sc.control.people = { ...PEOPLE, "cto-one": [post("cto-one", 13, 1, 2), ...PEOPLE["cto-one"]] };
  const later = (await feeds.refresh(column.id)).column.items;
  assert.deepEqual(later.map((item) => [item.text, item.seen]), [["Post 13 by cto-one, whole.", new Date(at(8, 11)).toISOString()], ["Post 11 by cto-one, whole.", new Date(at(8, 9)).toISOString()], ["Post 12 by cto-one, whole.", new Date(at(8, 9)).toISOString()]]);
  sc.control.people = PEOPLE;
});

test("the stream reads your LinkedIn searches and your people by itself: only when on, every hour between 8 and 20, under today's limit", async () => {
  const home = fs.mkdtempSync(path.join(dir, "stream-"));
  now = at(8, 9);
  let feeds = feedsAt(home);
  await feeds.add({ kind: "linkedin-search", query: "ai agents" });
  await feeds.add({ kind: "linkedin-people", people: "cto-one\nvp-two" });
  await feeds.add({ kind: "tiktok-search", query: "ai agents" });
  const stream = async () => (await feeds.about()).stream;
  assert.deepEqual(await stream(), { on: false, every: 60, from: 8, to: 20, cap: 300, used: 0, at: "", next: "", stopped: "" });
  sc.calls.length = 0;
  await feeds.tick();
  assert.deepEqual(reads(), [], "off: nothing is read");

  await feeds.setStream({ on: true });
  await feeds.tick();
  assert.deepEqual(reads(), ["search ai agents", "profile cto-one", "post cto-one", "post cto-one", "profile vp-two", "post vp-two"], "LinkedIn only: the search on TikTok is not read");
  assert.deepEqual(await stream(), { on: true, every: 60, from: 8, to: 20, cap: 300, used: 6, at: new Date(at(8, 9)).toISOString(), next: new Date(at(8, 10)).toISOString(), stopped: "" });
  sc.calls.length = 0;
  now = at(8, 9, 40);
  await feeds.tick();
  assert.deepEqual(reads(), [], "not before the hour is over");
  now = at(8, 10, 1);
  await feeds.tick();
  assert.deepEqual(reads(), ["search ai agents", "profile cto-one", "profile vp-two"], "the posts read before are not read again");
  sc.calls.length = 0;
  now = at(8, 20, 30);
  await feeds.tick();
  assert.deepEqual(reads(), [], "not after 20:00");
  assert.equal((await stream()).next, new Date(at(9, 8)).toISOString(), "the next read is tomorrow at 8:00");

  // A low limit: what would go over it waits for tomorrow, and that is said.
  await feeds.setStream({ cap: 8 });
  now = at(9, 8, 5);
  sc.calls.length = 0;
  await feeds.tick();
  assert.deepEqual(reads(), ["search ai agents"], "a new day starts from nothing; your people (up to 8 requests) would go over the 7 left");
  assert.deepEqual(await stream().then((one) => [one.used, one.stopped]), [1, "Today's limit of 8 requests would be passed: the rest waits for tomorrow."]);

  // The switch, the limit and what was used today stay when the app starts again.
  feeds = feedsAt(home);
  assert.deepEqual(await stream().then((one) => [one.on, one.cap, one.used]), [true, 8, 1]);
  const off = await feeds.setStream({ on: false });
  assert.deepEqual([off.stream.on, off.stream.next], [false, ""]);
  const wrong = await feeds.setStream({ cap: -4 }).catch((err) => err);
  assert.deepEqual([wrong.status, wrong.message], [400, "The limit for a day is a number of requests between 5 and 5000."]);
});
