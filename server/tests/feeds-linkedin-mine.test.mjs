// Your own LinkedIn in the Socials deck: a column of your own posts, each with its reactions and comments, read
// through ScrapeCreators with your own key (no sign-in at LinkedIn: what anyone can see of your profile). Your
// profile is read for your latest posts, then each post for its numbers: a refresh costs a request for each.
// Checked on a private server against a stand-in for ScrapeCreators on this Mac: nothing goes online, nothing is
// billed.
// Run with: npm test
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "./helpers.mjs";
import { fakeScrapeCreators, MY_LINKEDIN } from "./fake-scrapecreators.mjs";
import { KINDS, titleOf, priceWords, priceShort } from "../../web/feeds-rules.js";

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
  sc.control.missing = new Set();
});

const add = (fields) => s.post("/api/feeds-columns", fields);
const refresh = (id, body = {}) => s.post(`/api/feeds-columns/${id}/refresh`, body);
const columnOf = async (id) => (await s.get("/api/feeds")).body.columns.find((column) => column.id === id);

test("your LinkedIn is a kind of column: it asks for your address, its head names it, and a refresh costs up to 9 requests", () => {
  assert.deepEqual(KINDS["linkedin-profile"], { source: "scrapecreators", network: "linkedin", name: "Your LinkedIn", title: "Your LinkedIn", needs: "handle", hint: "Your LinkedIn address, like linkedin.com/in/yourname", shows: "posts" });
  assert.equal(titleOf({ kind: "linkedin-profile", query: "yourname" }), "in/yourname");
  assert.deepEqual([priceWords("linkedin-profile"), priceShort("linkedin-profile")], ["up to 9 requests", "9 requests"]);
  // The other columns cost what they cost before.
  assert.deepEqual([priceWords("linkedin-search"), priceShort("tiktok-profile")], ["1 request", "1 request"]);
});

test("an address is taken as you would type it; anything else is refused, and adding a column reads nothing", async () => {
  for (const typed of ["yourname", " linkedin.com/in/yourname ", "https://www.linkedin.com/in/yourname/?originalSubdomain=pt", "in/yourname/"]) {
    const column = (await add({ kind: "linkedin-profile", query: typed })).body.column;
    assert.deepEqual([column.query, column.title], ["yourname", "in/yourname"], typed);
  }
  const refused = await add({ kind: "linkedin-profile", query: "not an address!" });
  assert.equal(refused.status, 400);
  assert.equal(refused.body.error, "Say your LinkedIn address, like linkedin.com/in/yourname.");
  // A TikTok handle is still checked as one.
  assert.equal((await add({ kind: "tiktok-profile", query: "yourname" })).body.column.query, "yourname");
  assert.equal(sc.calls.length, 0, "adding a column reads nothing");
});

test("your LinkedIn shows your own posts as your profile lists them, each with its reactions and comments", async () => {
  const column = (await add({ kind: "linkedin-profile", query: "linkedin.com/in/yourname" })).body.column;
  // One post cannot be read: it still shows, with what your profile says of it, and without numbers.
  sc.control.missing = new Set([MY_LINKEDIN[2].url]);
  const left = sc.control.credits;
  await refresh(column.id);
  const read = await columnOf(column.id);
  assert.deepEqual(
    sc.calls.map((call) => [call.path, call.query.url]),
    [["/v1/linkedin/profile", "https://www.linkedin.com/in/yourname/"], ...MY_LINKEDIN.map((post) => ["/v1/linkedin/post", post.url])],
  );
  assert.deepEqual(
    read.items.map((item) => [item.id, item.text, item.stats]),
    [
      ["7410000000000000001", MY_LINKEDIN[0].description, { likes: 48, replies: 12 }],
      ["7410000000000000002", MY_LINKEDIN[1].description, { likes: 31, replies: 9 }],
      ["7410000000000000003", MY_LINKEDIN[2].title, {}],
      ["7410000000000000004", MY_LINKEDIN[3].description, { likes: 112, replies: 41 }],
    ],
  );
  const first = read.items[0];
  assert.deepEqual([first.network, first.kind, first.url, first.author.name], ["linkedin", "post", MY_LINKEDIN[0].url, "Your Name"]);
  assert.ok(Date.parse(first.at) < Date.now() && Date.parse(first.at) > Date.now() - 3 * 86_400_000, "it says when it was posted");
  assert.deepEqual(first.media, [{ type: "photo", url: MY_LINKEDIN[0].image }]);
  // The profile and the three posts that were read: four requests. The one that could not be read cost none here.
  assert.deepEqual(read.cost, { requests: 4 });
  assert.equal(left - sc.control.credits, 4);
  assert.equal(read.more, false, "there is no More: a refresh reads your latest posts");
});
