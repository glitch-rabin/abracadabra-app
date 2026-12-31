// The Socials board as a place to read feeds: each network's Ideas, and your own topics.
// - A trend with a long name keeps its buttons in sight.
// - Ideas shows one feed at a time: with two or more, a key per feed brings another to the front.
// - Your drafts are on the first screen, however many feeds a network has: the three columns share the width.
// - + in Ideas adds a feed of that network. A new search asks what to look for in Ideas itself.
// - Trends can be those of one country. While no column looks for your own topics, Ideas asks for them.
// - A video without words shows none; one without a cover still reads as a video.
// The stand-ins here hold what real feeds hold: long names, names in other scripts, videos without words or
// without a cover. (The first real feed broke a row that every check with short sample names had passed.)
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on private servers
// with stand-ins for X, ScrapeCreators and Zernio on this Mac: nothing goes online, nothing is billed.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../../server/tests/helpers.mjs";
import { fakeZernio } from "../../server/tests/fake-zernio.mjs";
import { fakeX } from "../../server/tests/fake-x.mjs";
import { fakeScrapeCreators, TIKTOKS } from "../../server/tests/fake-scrapecreators.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
const TRENDS = [
  { trend_name: "#みんなでつくるクリスマスのかざり", tweet_count: 20_000 },
  { trend_name: "ZED GALLERY RIVER OPENING NIGHT", tweet_count: 169_000 },
  { trend_name: "Claude" },
  { trend_name: "GTM engineer", tweet_count: 3100 },
];
const COVER = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"; // one point, as a picture
const PLACES = ["United States", "United Kingdom", "Canada", "Australia", "Germany", "France", "Netherlands", "Spain", "United Arab Emirates", "India", "Japan", "Brazil"];
let x;
let sc;
let zernio;
let s; // with a Zernio key: your accounts are there
let bare; // without one, and with a deck nobody changed yet

before(async () => {
  needsTheTool();
  // A video without words, as TikTok hands them out too. (The second sample one has no cover and no handle.)
  // Its cover is the one sample picture that does come: the picture is in the address itself, so nothing is fetched.
  TIKTOKS.push({ aweme_id: "7500000000000000009", desc: "", ago: 30, author: { uid: "109", unique_id: "footstep.diary", nickname: "Footsteps" }, statistics: { play_count: 9_200_000, digg_count: 800_000, comment_count: 3000, share_count: 9000 }, video: { cover: { url_list: [COVER] }, duration: 9000 } });
  x = await fakeX({ key: KEY, trends: TRENDS });
  sc = await fakeScrapeCreators({ key: KEY });
  zernio = await fakeZernio({ key: KEY });
  const feeds = { x: { base: x.base }, scrapecreators: { base: sc.base } };
  s = await startServer({ config: { socials: { base: zernio.base, pollMs: 40 }, feeds }, env: { ZERNIO_API_KEY: KEY, X_BEARER_TOKEN: KEY, SCRAPECREATORS_API_KEY: KEY } });
  bare = await startServer({ config: { socials: { base: zernio.base, pollMs: 40 }, feeds }, env: { X_BEARER_TOKEN: KEY, SCRAPECREATORS_API_KEY: KEY } });
  for (const server of [s, bare]) for (const column of (await server.get("/api/feeds")).body.columns) assert.equal((await server.post(`/api/feeds-columns/${column.id}/refresh`, {})).status, 200);
});
after(async () => {
  TIKTOKS.pop();
  await s?.stop();
  await bare?.stop();
  for (const stand of [x, sc, zernio]) await stand?.stop();
});

// What a check does in the page. The window never shows, so after about four seconds its timers tick only once
// a second: a wait then costs a second.
const HELP = `
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const q = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => [...root.querySelectorAll(sel)];
  const text = (node) => (node ? node.textContent.replace(/\\s+/g, " ").trim() : "");
  const until = async (what, ms = 6000) => { for (let from = Date.now(); Date.now() - from < ms && !what(); ) await wait(100); };
  // open(net): the Socials tab with that network in front (X when none is said: a check does not lean on which one
  // the page remembers). feed(title): bring that feed of the network to the front in Ideas.
  const front = () => q('#net-tabs [aria-selected="true"]')?.dataset.net || "";
  const go = async (net) => { if (front() !== net) q('#net-tabs [data-net="' + net + '"]').click(); await until(() => front() === net && q("#deck .deck-ideas")); await wait(200); };
  const open = async (net = "x") => { all("#side-tabs [role=tab]")[3].click(); await until(() => q("#net-tabs .net-tab") && q("#deck .deck-ideas")); await go(net); await until(() => q("#deck .deck-ideas .feed-col, #deck .deck-ideas .ideas-none")); await wait(200); };
  const col = (kind, at = 0) => all("#deck .feed-col").filter((one) => one.dataset.kind === kind)[at];
  const feeds = () => all("#deck .ideas-feed").map((key) => text(key) + (key.getAttribute("aria-pressed") === "true" ? " (front)" : ""));
  const feed = async (title) => { all("#deck .ideas-feed").find((key) => text(key) === title).click(); await wait(250); };
  // What stands in Ideas under its head: the feed in front by its kind, a column being added ("new"), the question about your topics.
  const ideas = () => all("#deck .deck-ideas > *").filter((one) => !one.classList.contains("ideas-bar") && !one.classList.contains("ideas-feeds")).map((one) => one.dataset.kind || (one.classList.contains("feed-topics") ? "topics" : one.classList.contains("feed-adder") ? "new" : "none"));
  const type = (field, words) => { field.focus(); field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const labels = () => all("#menu .menu-item .menu-label").map(text);
  const menuItem = (words) => all("#menu .menu-item").find((item) => text(q(".menu-label", item)) === words);
  const pressIn = (node) => node.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  // A press as a mouse makes it: down on the thing, up wherever the pointer is then, and a click only when that is still
  // the thing that was pressed. A browser sends no click to a button that was taken away under the pointer.
  const press = (node) => { const b = node.getBoundingClientRect(); const at = { bubbles: true, cancelable: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, pointerId: 1, isPrimary: true, button: 0 }; node.dispatchEvent(new PointerEvent("pointerdown", at)); node.dispatchEvent(new MouseEvent("mousedown", at)); const under = document.elementFromPoint(at.clientX, at.clientY) || document.body; under.dispatchEvent(new PointerEvent("pointerup", at)); under.dispatchEvent(new MouseEvent("mouseup", at)); if (node.isConnected && (under === node || node.contains(under))) node.click(); };
  const inWindow = (node) => { const b = node.getBoundingClientRect(); return b.width > 0 && b.left >= 0 && b.right <= innerWidth + 0.5 && b.top >= 0 && b.bottom <= innerHeight + 0.5; };
`;
const flow = (body) => `(async () => { ${HELP} try { ${body} } catch (err) { window.__failed = String((err && err.stack) || err); } })(); "started"`;
const look = async (server, body, open = 8000, more = {}) => {
  const got = await watchPage(`${server.base}/`, { first: flow(body), open, read: `({ failed: window.__failed || "", seen: window.__seen || null, slip: /\\[object \\w+\\]/.exec(document.querySelector("#socials")?.textContent || "")?.[0] || "" })`, dir: server.dir, ...more });
  assert.equal(got.failed, "", "the steps of the check ran through");
  assert.equal(got.slip, "", "no part of Socials shows a label of the code in place of what it holds");
  assert.ok(got.seen, "the steps of the check got to their end");
  return got.seen;
};
const columns = async (server) => (await server.get("/api/feeds")).body.columns;

test("a trend with a long name keeps its buttons in sight: the name is cut, and the Draft and the plus stay inside the column", async () => {
  const seen = await look(
    s,
    `await open(); await until(() => all(".feed-trend", col("x-trends")).length);
     const list = q(".deck-list", col("x-trends")).getBoundingClientRect();
     window.__seen = all(".feed-trend", col("x-trends")).map((row) => {
       const name = q(".feed-trend-name", row);
       const inside = (node) => { const b = node.getBoundingClientRect(); return b.width > 10 && b.left >= list.left - 0.5 && b.right <= list.right + 0.5; };
       return { name: text(name).slice(0, 12), row: inside(row), draft: inside(q(".feed-trend-draft", row)), plus: inside(q(".feed-trend-add", row)), cut: name.scrollWidth > name.clientWidth + 1 };
     });`,
  );
  assert.deepEqual(seen, [
    { name: "#みんなでつくるクリスマ", row: true, draft: true, plus: true, cut: true },
    { name: "ZED GALLERY ", row: true, draft: true, plus: true, cut: true },
    { name: "Claude", row: true, draft: true, plus: true, cut: false },
    { name: "GTM engineer", row: true, draft: true, plus: true, cut: false },
  ]);
});

test("the three columns share the width, so your drafts are on the first screen: nothing runs sideways, and the editor opens beside them", async () => {
  const seen = await look(
    s,
    `await open();
     const deck = q("#deck .deck-in");
     const parts = all("#deck .deck-in > *").map((part) => { const b = part.getBoundingClientRect(); return { part: part.dataset.part || part.dataset.list, width: Math.round(b.width), top: Math.round(b.top), inSight: inWindow(part) || (b.left >= 0 && b.right <= innerWidth + 0.5) }; });
     const board = { parts, sideways: deck.scrollWidth > deck.clientWidth, feed: Math.round(col("x-trends").getBoundingClientRect().width), newPost: inWindow(q("#post-new")) };
     q("#post-new").click(); await until(() => !q("#post").hidden); await wait(150);
     const post = q('#deck [data-part="post"]').getBoundingClientRect(), editor = q("#post").getBoundingClientRect();
     const editing = { shown: all("#deck .deck-in > *").filter((part) => part.offsetParent !== null).map((part) => part.dataset.part || part.dataset.list), beside: editor.left >= post.right && editor.right <= innerWidth + 0.5, keys: inWindow(q("#post-send")) };
     press(q("#post-close")); await until(() => q("#post").hidden);
     window.__seen = { board, editing, closed: all("#deck .deck-in > *").filter((part) => part.offsetParent !== null).length };`,
  );
  const [ideas, post, posted] = seen.board.parts;
  assert.deepEqual([ideas.part, post.part, posted.part], ["ideas", "post", "posted"]);
  assert.ok(ideas.width >= 240 && ideas.width === post.width && post.width === posted.width, `each has its share: ${[ideas.width, post.width, posted.width]}`);
  assert.ok(ideas.top === post.top && post.top === posted.top, "their heads stand on one line");
  assert.deepEqual([ideas.inSight, post.inSight, posted.inSight, seen.board.sideways, seen.board.newPost], [true, true, true, false, true]);
  assert.equal(seen.board.feed, ideas.width, "the feed in Ideas fills its column");
  // The editor: beside To post, in the place of the other two columns, and the whole board is back when it goes.
  assert.deepEqual(seen.editing, { shown: ["post"], beside: true, keys: true });
  assert.equal(seen.closed, 3);
});

test("without a Zernio key To post shows the step for it in every network you can post to, and what you typed stays when you go to another", async () => {
  const seen = await look(
    bare,
    `await open();
     const first = { head: text(q("#post-setup b")), inSight: inWindow(q("#post-key")), old: Boolean(q("#post-connect") || q("#post-idle")) };
     press(q("#post-key")); type(q("#post-key"), "half-a-key"); await wait(150);
     await go("tiktok");
     const there = { head: text(q("#post-setup b")), typed: q("#post-key").value };
     await go("youtube");
     window.__seen = { first, there, youtube: Boolean(q("#post-setup")) };`,
  );
  assert.deepEqual(seen.first, { head: "Connect your social accounts", inSight: true, old: false });
  assert.deepEqual(seen.there, { head: "Connect your social accounts", typed: "half-a-key" });
  assert.equal(seen.youtube, false, "YouTube is not posted to: its tab asks for no key");
});

test("To post holds your drafts and what is scheduled in one column: each says so while it is empty, and a draft you keep stands there", async () => {
  const seen = await look(
    s,
    `await open();
     const lists = () => ["draft", "scheduled", "posted"].map((list) => { const one = q('#deck [data-list="' + list + '"]'); return [list, text(q(".deck-none", one)), all(".post-card", one).length]; });
     const first = { delivery: q('#deck [data-list="posted"]').getAttribute("aria-label"), lists: lists(), one: q('#deck [data-list="draft"]').closest(".deck-col") === q('#deck [data-list="scheduled"]').closest(".deck-col"), yours: q('#deck [data-part="post"]').classList.contains("is-yours") };
     q("#post-new").click(); await until(() => !q("#post").hidden);
     type(q("#post-input"), "Words of mine"); q("#post-keep").click();
     await until(() => q('#deck [data-list="draft"] .post-card') && q("#post").hidden);
     window.__seen = { first, after: lists(), count: text(q('#deck [data-part="post"] > .deck-head .deck-count')), tab: text(q('#net-tabs [data-net="x"] .net-count')) };`,
  );
  const emptyDelivery = ["posted", "Track each destination after you send a post.", 0];
  assert.deepEqual(seen.first, { delivery: "Delivery", lists: [["draft", "Nothing yet. Press New post, or Draft on an idea.", 0], ["scheduled", "Nothing yet", 0], emptyDelivery], one: true, yours: true });
  assert.deepEqual(seen.after, [["draft", "", 1], ["scheduled", "Nothing yet", 0], emptyDelivery]);
  assert.deepEqual([seen.count, seen.tab], ["1", "1"], "the column and the tab both say how many wait");
  for (const post of (await s.get("/api/socials")).body.posts) await s.post(`/api/socials-posts/${post.id}/remove`);
});

test("the trends on X and what is trending on TikTok are those of a place: it stands under the column's name as a button, and its list picks another", async () => {
  x.calls.length = 0;
  sc.calls.length = 0;
  const seen = await look(
    s,
    `const where = (kind) => text(q(".feed-place", col(kind)));
     const place = async (kind) => { const button = q(".feed-place", col(kind)); const asks = button.getAttribute("aria-haspopup"); button.click(); await wait(250); return { asks, title: text(q("#menu .menu-title")), names: labels(), ticked: all('#menu .menu-item[aria-checked="true"] .menu-label').map(text) }; };
     const after = (kind, list) => ({ where: where(kind), status: text(q(".feed-status-words", col(kind))), unread: all(list, col(kind)).length });
     await open("x");
     const xBefore = where("x-trends");
     const onX = await place("x-trends");
     menuItem("United States").click();
     await until(() => where("x-trends") === "United States");
     const xAfter = after("x-trends", ".feed-trend");
     await go("tiktok"); await until(() => col("tiktok-trending"));
     const tiktokBefore = where("tiktok-trending");
     const onTikTok = await place("tiktok-trending");
     menuItem("United Kingdom").click();
     await until(() => where("tiktok-trending") === "United Kingdom");
     window.__seen = { before: [xBefore, tiktokBefore], onX, onTikTok, xAfter, tiktokAfter: after("tiktok-trending", ".feed-tile") };`,
    9000,
  );
  assert.deepEqual(seen.before, ["Worldwide", "United States"]);
  assert.deepEqual(seen.onX, { asks: "menu", title: "Trends of", names: ["Worldwide", ...PLACES], ticked: ["Worldwide"] });
  assert.deepEqual(seen.onTikTok, { asks: "menu", title: "Trending in", names: PLACES, ticked: ["United States"] });
  // Another place is another feed: what the column showed is gone, and it is read again when you say so.
  assert.deepEqual([seen.xAfter, seen.tiktokAfter], [{ where: "United States", status: "Not read yet", unread: 0 }, { where: "United Kingdom", status: "Not read yet", unread: 0 }]);
  const now = await columns(s);
  assert.deepEqual([now.find((one) => one.kind === "x-trends").woeid, now.find((one) => one.kind === "tiktok-trending").region], [23424977, "GB"]);
  assert.deepEqual([x.calls.length, sc.calls.length], [0, 0], "picking a place read nothing");
  for (const column of now) await s.post(`/api/feeds-columns/${column.id}/refresh`, {});
  assert.deepEqual(x.calls.map((call) => call.path), ["/2/trends/by/woeid/23424977"]);
  assert.deepEqual(sc.calls.map((call) => [call.path, call.query.region]), [["/v1/tiktok/get-trending-feed", "GB"]]);
});

test("a video without words shows none, and one without a cover still reads as a video", async () => {
  const seen = await look(
    s,
    `await open("tiktok"); await until(() => all(".feed-tile", col("tiktok-trending")).length);
     await wait(1500);
     // "mark": the sign of a video is in sight on the tile (not only there).
     window.__seen = all(".feed-tile", col("tiktok-trending")).map((tile) => ({ words: text(q(".feed-tile-words", tile)), picture: Boolean(q(".feed-tile-pic", tile)), bare: tile.classList.contains("is-bare"), mark: q(".feed-tile-mark", tile).getClientRects().length > 0, by: text(q(".feed-tile-meta", tile)).slice(0, 14) }));`,
    8000,
  );
  // The first and the third sample cover are at an address that hands out nothing, the second video has none:
  // those tiles end up without a picture, and wear the sign of a video. The last one's cover comes.
  assert.deepEqual(seen, [
    { words: "POV: the filmer never puts the camera down #skate", picture: false, bare: true, mark: true, by: "@skatefilmer ·" },
    { words: "I asked 3 AIs the same question. They disagreed.", picture: false, bare: true, mark: true, by: "Founder, dev t" },
    { words: "Day in the life: building at 2 am", picture: false, bare: true, mark: true, by: "@indiedev · ♪ " },
    { words: "", picture: true, bare: false, mark: false, by: "@footstep.diar" },
  ]);
});

test("while no column looks for your own topics Ideas asks what you write about: one field, a button for the network you are on, and it makes a search there", async () => {
  const seen = await look(
    bare,
    `await open("x");
     const card = () => q("#deck .feed-topics");
     const first = { ideas: ideas(), head: text(q(".deck-head b", card())), away: text(q(".feed-topics-not", card())), says: text(q(".feed-topics-says", card())), hint: q("input", card()).placeholder, on: all(".feed-topic-on button", card()).map(text), costs: all(".feed-topic-on button", card()).map((button) => button.title) };
     all(".feed-topic-on button", card())[0].click(); await wait(400);
     const empty = { says: text(q(".feed-wrong", card())), elsewhere: q("#post-flash").hidden ? "" : text(q("#post-flash")), feeds: feeds() };
     type(q("input", card()), "ai agents");
     all(".feed-topic-on button", card())[0].click();
     await until(() => col("x-search"));
     const onX = { feeds: feeds(), title: text(q(".feed-title b", col("x-search"))), unread: text(q(".feed-status-words", col("x-search"))) };
     // The words stay in the field: the same topic can be looked for on the next network too.
     await go("tiktok"); await until(() => card());
     const there = { kept: q("input", card()).value, on: all(".feed-topic-on button", card()).map(text), costs: all(".feed-topic-on button", card()).map((button) => button.title) };
     all(".feed-topic-on button", card())[0].click();
     await until(() => col("tiktok-search"));
     const onTikTok = { feeds: feeds(), title: text(q(".feed-title b", col("tiktok-search"))), unread: text(q(".feed-status-words", col("tiktok-search"))) };
     await go("youtube");
     window.__seen = { first, empty, onX, there, onTikTok, youtube: Boolean(card()) };`,
    10000,
  );
  assert.deepEqual(seen.first, {
    ideas: ["x-trends", "topics"],
    head: "Your topics",
    away: "Not now",
    says: "These feeds show what everyone talks about. Add what you write about.",
    hint: "AI agents",
    on: ["X"],
    costs: ["A search on X. A refresh costs about $0.15."],
  });
  // Without words nothing is asked of the server: the card says so itself, once, and no feed comes of it.
  assert.deepEqual(seen.empty, { says: "Say what you write about first.", elsewhere: "", feeds: [] });
  // The new search comes to the front of X's Ideas, unread: with two feeds there is a key for each.
  assert.deepEqual(seen.onX, { feeds: ["Trends", "ai agents (front)"], title: "ai agents", unread: "Not read yet" });
  assert.deepEqual(seen.there, { kept: "ai agents", on: ["TikTok"], costs: ["A search on TikTok. A refresh costs 1 request."] });
  assert.deepEqual(seen.onTikTok, { feeds: ["Trending", "ai agents (front)"], title: "ai agents", unread: "Not read yet" });
  assert.equal(seen.youtube, false, "YouTube has no search: its Ideas does not ask");
  assert.deepEqual([x.calls.filter((call) => call.path.includes("search")).length], [0], "nothing was read for them");
  // Once a column looks for your topics, the question is gone.
  const later = await look(bare, `await open("x"); await until(() => q("#deck .ideas-feed")); const onX = { topics: Boolean(q("#deck .feed-topics")), feeds: feeds() }; await go("tiktok"); window.__seen = { onX, onTikTok: Boolean(q("#deck .feed-topics")) };`);
  assert.deepEqual(later, { onX: { topics: false, feeds: ["Trends (front)", "ai agents"] }, onTikTok: false });
});

test('"Not now" puts the question about your topics away, and it stays away when the page is loaded again', async () => {
  const away = await watchPage(`${s.base}/`, {
    first: flow(`await open("x"); q("#deck .feed-topics .feed-topics-not").click(); await wait(200); sessionStorage.setItem("at once", String(Boolean(q("#deck .feed-topics")))); location.reload();`),
    open: 5000,
    read: `({ atOnce: sessionStorage.getItem("at once"), later: Boolean(document.querySelector("#deck .feed-topics")), feeds: document.querySelectorAll("#deck .feed-col").length, how: performance.getEntriesByType("navigation")[0]?.type })`,
    dir: s.dir,
  });
  assert.deepEqual(away, { atOnce: "false", later: false, feeds: 1, how: "reload" });
});

test("+ in Ideas adds a feed of that network: a search asks what to look for in Ideas itself, and the new feed comes to the front", async () => {
  const seen = await look(
    s,
    `await open("x");
     const button = q("#feeds-add");
     const first = { name: button.getAttribute("aria-label"), inSight: inWindow(button), menu: button.getAttribute("aria-haspopup"), old: Boolean(q("#drafts-link") || q(".top-tools #feeds-add")), ideas: ideas(), feeds: feeds() };
     button.click(); await wait(250);
     const offered = { titles: all("#menu .menu-title").map(text), all: labels() };
     menuItem("A search on X").click();
     await until(() => q('#deck [data-focus="new"]'));
     const asking = { ideas: ideas(), inSight: inWindow(q("#deck .feed-adder")), typing: document.activeElement === q('#deck [data-focus="new"]') };
     type(q('#deck [data-focus="new"]'), "forward deployed engineer");
     q("#deck .feed-adder form").requestSubmit();
     await until(() => col("x-search"));
     const added = { ideas: ideas(), feeds: feeds(), title: text(q(".feed-title b", col("x-search"))) };
     await feed("Trends");
     const back = { ideas: ideas(), feeds: feeds() };
     await go("tiktok"); q("#feeds-add").click(); await wait(250);
     window.__seen = { first, offered, asking, added, back, onTikTok: { titles: all("#menu .menu-title").map(text), all: labels() } };`,
    10000,
  );
  assert.deepEqual(seen.first, { name: "Add a feed", inSight: true, menu: "menu", old: false, ideas: ["x-trends", "topics"], feeds: [] });
  // Only what that network has: X's three kinds here, TikTok's own on TikTok.
  assert.deepEqual(seen.offered, { titles: ["A new feed from X"], all: ["A search on X", "Trends on X", "Your bookmarks on X"] });
  assert.deepEqual(seen.onTikTok, { titles: ["A new feed from TikTok"], all: ["Trending on TikTok", "A search on TikTok", "Your TikTok"] });
  // While the new feed asks what to look for, it stands in the place of the feed in front, and the question about
  // your topics makes room: one question at a time. Once a feed searches for something, that question is gone.
  assert.deepEqual(seen.asking, { ideas: ["new"], inSight: true, typing: true });
  assert.deepEqual(seen.added, { ideas: ["x-search"], feeds: ["Trends", "forward deployed engineer (front)"], title: "forward deployed engineer" });
  assert.deepEqual(seen.back, { ideas: ["x-trends"], feeds: ["Trends (front)", "forward deployed engineer"] });
});

test("the feed in front is remembered for each network, and a column is never wider than its box: a long search is cut where it stands", async () => {
  const long = "forward deployed engineer versus solutions engineer versus sales engineer";
  const made = (await s.post("/api/feeds-columns", { kind: "x-search", query: long })).body.column;
  assert.equal((await s.post(`/api/feeds-columns/${made.id}/refresh`, {})).status, 200);
  try {
    const seen = await look(
      s,
      `await open("x");
       all("#deck .ideas-feed").at(-1).click();
       await until(() => all("#deck .feed-post").length);
       const one = col("x-search");
       const box = one.getBoundingClientRect(), ideasBox = q("#deck .deck-ideas").getBoundingClientRect();
       const within = (part, frame) => { const b = part.getBoundingClientRect(); return b.right <= frame.right + 0.5 && b.left >= frame.left - 0.5; };
       const parts = all("#deck .deck-in > *");
       const shown = { front: one.dataset.feed === ${JSON.stringify(made.id)}, fills: Math.round(box.width) === Math.round(ideasBox.width), inside: all(".feed-head, .feed-head > *, .feed-status > *, .deck-list > *", one).every((part) => within(part, box)), more: within(q(".feed-more", one), box), keys: all("#deck .ideas-feed").every((key) => within(key, ideasBox)), apart: parts.every((part, at) => at === 0 || part.getBoundingClientRect().left >= parts[at - 1].getBoundingClientRect().right), cut: (() => { const title = q(".feed-title b", one); return title.scrollWidth > title.clientWidth + 1; })() };
       await go("tiktok"); await go("x");
       window.__seen = { shown, again: col("x-search")?.dataset.feed === ${JSON.stringify(made.id)} };`,
      9000,
    );
    assert.deepEqual(seen.shown, { front: true, fills: true, inside: true, more: true, keys: true, apart: true, cut: true });
    assert.equal(seen.again, true, "back on X, the feed you left in front is in front");
  } finally {
    await s.post(`/api/feeds-columns/${made.id}/remove`);
  }
});

test("however many feeds a network has, your drafts stay in sight: the feeds are keys in Ideas, not columns that push yours away", async () => {
  const more = [];
  for (const query of ["one more", "and another", "a third one"]) more.push((await s.post("/api/feeds-columns", { kind: "x-search", query })).body.column.id);
  // A draft belongs to a project. One without a project is not in this list: the page offers it under "All accounts".
  const draft = (await s.post("/api/socials-posts", { project: "general", text: "Words of mine", for: "x" })).body;
  try {
    const seen = await look(
      s,
      `await open("x"); await until(() => q('#deck [data-list="draft"] .post-card'));
       const deck = q("#deck .deck-in");
       window.__seen = { feeds: all("#deck .ideas-feed").length, columns: all("#deck .feed-col").length, drafts: inWindow(q('#deck [data-list="draft"] .post-card')), sideways: deck.scrollWidth > deck.clientWidth, jump: Boolean(q("#drafts-link")) };`,
    );
    assert.ok(seen.feeds >= 4, `X has its feeds as keys: ${seen.feeds}`);
    assert.deepEqual({ columns: seen.columns, drafts: seen.drafts, sideways: seen.sideways, jump: seen.jump }, { columns: 1, drafts: true, sideways: false, jump: false });
  } finally {
    await s.post(`/api/socials-posts/${draft.id}/remove`);
    for (const id of more) await s.post(`/api/feeds-columns/${id}/remove`);
  }
});
