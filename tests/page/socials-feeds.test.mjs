// The feeds of the Socials tab: what a network shows, in the Ideas of that network's board, one feed in front.
// - Nothing is read until you press Refresh, and the button says what one refresh costs.
// - A feed whose service has no key yet shows the one step for it, in its own column.
// - What a feed shows has a Draft button (its own checks: socials-writers.test.mjs). "Write it yourself" in its
//   list opens the editor with it. A trend can be made a search feed.
// - The head of Ideas says what reading that network cost today, or what is left.
// - Your own account's feed (your TikTok) stands as Posted, with how each video did.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with stand-ins for X's API, ScrapeCreators and Zernio on this Mac: nothing goes online, nothing is billed.
// Run with: npm run test:page
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKeychain } from "../../server/tests/helpers.mjs";
import { fakeZernio } from "../../server/tests/fake-zernio.mjs";
import { fakeX, POSTS } from "../../server/tests/fake-x.mjs";
import { fakeScrapeCreators, TIKTOKS } from "../../server/tests/fake-scrapecreators.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
let x;
let sc;
let zernio;
let s;

before(async () => {
  needsTheTool();
  x = await fakeX({ key: KEY });
  sc = await fakeScrapeCreators({ key: KEY });
  zernio = await fakeZernio({ key: KEY });
  s = await startServer({ config: { socials: { base: zernio.base, pollMs: 40 }, feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } }, env: { ZERNIO_API_KEY: KEY, X_BEARER_TOKEN: KEY, SCRAPECREATORS_API_KEY: KEY } });
});
after(async () => {
  await s?.stop();
  for (const stand of [x, sc, zernio]) await stand?.stop();
});
beforeEach(async () => {
  Object.assign(x.control, { key: KEY, busy: false, capped: false, down: false, newNames: false, slowMs: 0, posts: POSTS });
  Object.assign(sc.control, { key: KEY, credits: 100, down: false, broken: "" });
  x.calls.length = 0;
  sc.calls.length = 0;
  await s.post("/api/feeds-limit", { usd: 5 });
});

// What a check does in the page. The window never shows, so after about four seconds its timers tick only once
// a second: a wait then costs a second.
const HELP = `
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const q = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => [...root.querySelectorAll(sel)];
  const text = (node) => (node ? node.textContent.replace(/\\s+/g, " ").trim() : "");
  const until = async (what, ms = 6000) => { for (let from = Date.now(); Date.now() - from < ms && !what(); ) await wait(100); };
  // open(net): the Socials tab with that network in front (X when none is said). feed(title): bring that feed of
  // the network to the front in Ideas.
  const front = () => q('#net-tabs [aria-selected="true"]')?.dataset.net || "";
  const go = async (net) => { if (front() !== net) q('#net-tabs [data-net="' + net + '"]').click(); await until(() => front() === net && q("#deck .deck-ideas")); await wait(200); };
  const open = async (net = "x") => { all("#side-tabs [role=tab]")[3].click(); await until(() => q("#net-tabs .net-tab") && q("#deck .deck-ideas")); await go(net); await until(() => q("#deck .deck-ideas .feed-col, #deck .deck-ideas .ideas-none")); await wait(150); };
  const col = (kind, at = 0) => all("#deck .feed-col").filter((one) => one.dataset.kind === kind)[at];
  const feeds = () => all("#deck .ideas-feed").map((key) => text(key) + (key.getAttribute("aria-pressed") === "true" ? " (front)" : ""));
  const feed = async (title) => { await until(() => all("#deck .ideas-feed").some((key) => text(key) === title)); all("#deck .ideas-feed").find((key) => text(key) === title).click(); await wait(250); };
  const ideas = () => all("#deck .deck-ideas > *").filter((one) => !one.classList.contains("ideas-bar") && !one.classList.contains("ideas-feeds")).map((one) => one.dataset.kind || (one.classList.contains("feed-topics") ? "topics" : one.classList.contains("feed-adder") ? "new" : "none"));
  const type = (field, words) => { field.focus(); field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); };
  const menuItem = (words) => all("#menu .menu-item").find((item) => text(item).startsWith(words));
`;
const flow = (body) => `(async () => { ${HELP} try { ${body} } catch (err) { window.__failed = String((err && err.stack) || err); } })(); "started"`;
const look = async (server, body, open = 6000, more = {}) => {
  const got = await watchPage(`${server.base}/`, { first: flow(body), open, read: `({ failed: window.__failed || "", seen: window.__seen || null, slip: /\\[object \\w+\\]/.exec(document.querySelector("#socials")?.textContent || "")?.[0] || "" })`, dir: server.dir, ...more });
  assert.equal(got.failed, "", "the steps of the check ran through");
  assert.equal(got.slip, "", "no part of Socials shows a label of the code in place of what it holds");
  assert.ok(got.seen, "the steps of the check got to their end");
  return got.seen;
};
const deck = async (server = s) => (await server.get("/api/feeds")).body;
const add = async (fields, server = s) => (await server.post("/api/feeds-columns", fields)).body.column;
const refresh = (id, server = s) => server.post(`/api/feeds-columns/${id}/refresh`, {});
const kindOf = async (kind, server = s) => (await deck(server)).columns.find((column) => column.kind === kind);

test("a network's board starts with its feed in Ideas, and nothing is read: the feed says so, and what a refresh costs", async () => {
  const seen = await look(
    s,
    `const read = () => ({ ideas: ideas(), status: all("#deck .feed-status-words").map(text), refresh: all("#deck .feed-refresh").map(text), says: all("#deck .feed-col .deck-empty").map(text), yours: q('#deck [data-part="post"]').classList.contains("is-yours") });
     await open("tiktok"); const tiktok = read();
     await go("x");
     window.__seen = { tiktok, x: read() };`,
  );
  assert.deepEqual(seen, {
    // The feed, and the question about your topics (no feed looks for them yet). To post is the column where you act.
    tiktok: { ideas: ["tiktok-trending", "topics"], status: ["Not read yet"], refresh: ["Refresh · 1 request"], says: ["Nothing is read until you press Refresh. One refresh costs 1 request."], yours: true },
    x: { ideas: ["x-trends", "topics"], status: ["Not read yet"], refresh: ["Refresh · $0.01"], says: ["Nothing is read until you press Refresh. One refresh costs about $0.01."], yours: true },
  });
  assert.deepEqual([x.calls.length, sc.calls.length], [0, 0], "opening the tab read nothing");
});

test("Refresh reads a feed: TikTok's videos show as tiles, with their words, who made them and how often they were seen", async () => {
  const seen = await look(
    s,
    `await open("tiktok");
     q(".feed-refresh", col("tiktok-trending")).click();
     await until(() => all(".feed-tile", col("tiktok-trending")).length);
     const tiles = all(".feed-tile", col("tiktok-trending"));
     window.__seen = { tiles: tiles.length, first: { words: text(q(".feed-tile-words", tiles[0])), by: text(q(".feed-tile-meta", tiles[0])), seen: text(q(".feed-tile-views", tiles[0])), opens: q(".feed-tile-open", tiles[0]).href, newWindow: q(".feed-tile-open", tiles[0]).target }, noHandle: text(q(".feed-tile-meta", tiles[1])), count: text(q(".deck-count", col("tiktok-trending"))), status: text(q(".feed-status-words", col("tiktok-trending"))) };`,
    8000,
  );
  assert.deepEqual(seen, {
    tiles: 3,
    first: { words: "POV: the filmer never puts the camera down #skate", by: "@skatefilmer · ♪ original sound", seen: "2.1M", opens: "https://www.tiktok.com/@skatefilmer/video/7500000000000000001", newWindow: "_blank" },
    noHandle: "Founder, dev tools · ♪ lo-fi keys",
    count: "3",
    status: "Read just now",
  });
  assert.deepEqual(sc.calls.map((call) => call.path), ["/v1/tiktok/get-trending-feed"]);
});

test("a picture a network no longer hands out leaves no hole: the tile stays, with its words", async () => {
  await refresh((await kindOf("tiktok-trending")).id);
  const seen = await look(s, `await open("tiktok"); await until(() => all("#deck .feed-tile").length); await wait(1500); window.__seen = { tiles: all("#deck .feed-tile").length, pictures: all("#deck .feed-tile img").length, words: all("#deck .feed-tile-words").every((node) => node.getBoundingClientRect().height > 8) };`, 8000);
  assert.deepEqual(seen, { tiles: 3, pictures: 0, words: true });
});

test("a search on X is added from + in X's Ideas: you say what to look for, and it comes to the front, unread", async () => {
  const seen = await look(
    s,
    `await open("x");
     q("#feeds-add").click();
     await until(() => menuItem("A search on X"));
     const offered = all("#menu .menu-item").map(text);
     menuItem("A search on X").click();
     await until(() => q('#deck [data-focus="new"]'));
     const asks = { head: text(q("#deck .feed-adder .deck-head")), note: text(q("#deck .feed-adder .feed-key-note")), hint: q('#deck [data-focus="new"]').placeholder };
     type(q('#deck [data-focus="new"]'), "forward deployed engineer");
     q("#deck .feed-adder form").requestSubmit();
     await until(() => col("x-search"));
     await wait(200);
     window.__seen = { offered, asks, feeds: feeds(), ideas: ideas(), title: text(q(".feed-title b", col("x-search"))), refresh: text(q(".feed-refresh", col("x-search"))), asking: Boolean(q("#deck .feed-adder")) };`,
    8000,
  );
  // + lists what X has: the other networks' feeds are added from their own tabs.
  assert.deepEqual(seen.offered, ["A search on XA refresh costs about $0.15", "Trends on XA refresh costs about $0.01", "Your bookmarks on XA refresh costs about $0.02"]);
  assert.deepEqual(seen.asks, { head: "XA search on X", note: "Nothing is read until you press Refresh. One refresh costs about $0.15.", hint: "forward deployed engineer" });
  assert.deepEqual([seen.feeds, seen.ideas, seen.title, seen.refresh, seen.asking], [["Trends", "forward deployed engineer (front)"], ["x-search"], "forward deployed engineer", "Refresh · $0.15", false]);
  assert.equal(x.calls.length, 0, "adding a feed reads nothing");
});

test('an X post shows who wrote it, when, the words and its numbers; "Write it yourself" in its Draft list opens the editor with its address, for your X account', async () => {
  const column = await kindOf("x-search");
  await refresh(column.id);
  const seen = await look(
    s,
    `await open("x"); await feed("forward deployed engineer");
     await until(() => all(".feed-post", col("x-search")).length);
     const card = all(".feed-post", col("x-search"))[0];
     const shown = { who: text(q(".feed-post-head b", card)), under: text(q(".feed-handle", card)), words: text(q(".feed-post-words", card)), numbers: all(".feed-counts span", card).map(text), opens: all("a", card).map((link) => link.href) };
     q(".feed-draft", card).click();
     await wait(200);
     const hint = text(q("small", menuItem("Write it yourself")));
     menuItem("Write it yourself").click();
     await until(() => !q("#post").hidden); await wait(200);
     window.__seen = { shown, hint, editor: text(q("#post-title")), box: q("#post-input").value, to: all('#post-to .post-acct[aria-pressed="true"]').map(text), typingAt: [q("#post-input").selectionStart, document.activeElement === q("#post-input")] };`,
    8000,
  );
  assert.deepEqual(seen.shown, { who: "Founder, dev tools", under: "@founder_devtools · 12 min ago", words: "Hot take: forward deployed engineer is the only AI job title that still exists in three years.", numbers: ["48 replies", "131 reposts", "1.2K likes", "88K views"], opens: ["https://x.com/founder_devtools/status/1990000000000000005"] });
  assert.deepEqual([seen.hint, seen.editor], ["The editor opens with its address in it", "X post@sam_builds"]);
  assert.deepEqual([seen.box, seen.to, seen.typingAt], ["\n\nhttps://x.com/founder_devtools/status/1990000000000000005", ["X"], [0, true]]);
});

test("the head of Ideas says what reading that network cost today or what is left; on X its list sets the limit for a day", async () => {
  await refresh((await kindOf("x-trends")).id);
  await refresh((await kindOf("tiktok-trending")).id);
  const seen = await look(
    s,
    `await open("x");
     await until(() => q("#feeds-link"));
     const before = text(q("#feeds-link"));
     q("#feeds-link").click();
     await until(() => menuItem("$2.00"));
     const list = all("#menu .menu-item").map((item) => text(item) + (item.getAttribute("aria-checked") === "true" ? " (on)" : ""));
     menuItem("$2.00").click();
     await until(() => text(q("#feeds-link")).includes("of $2.00"));
     const after = text(q("#feeds-link"));
     await go("tiktok"); await until(() => q("#feeds-link"));
     window.__seen = { before, list, after, tiktok: { says: text(q("#feeds-link")), key: q("#feeds-link").tagName === "BUTTON" }, old: Boolean(q(".top-tools #feeds-link")) };`,
    8000,
  );
  assert.match(seen.before, /^X today \$0\.\d\d of \$5\.00$/);
  assert.deepEqual(seen.list, ["$1.00", "$2.00", "$5.00 (on)", "$10.00", "Nothing: do not read X"]);
  assert.match(seen.after, /^X today \$0\.\d\d of \$2\.00$/);
  // TikTok is read through ScrapeCreators: its Ideas says the requests left, and that line is no key.
  assert.match(seen.tiktok.says, /^\d+ requests left$/);
  assert.deepEqual([seen.tiktok.key, seen.old], [false, false]);
  assert.equal((await deck()).sources.x.limit, 2);
});

test("the trends on X: each name with how much is said about it, and a plus that makes a search feed for it, in front and unread", async () => {
  await refresh((await kindOf("x-trends")).id);
  x.calls.length = 0;
  const seen = await look(
    s,
    `await open("x"); await feed("Trends");
     await until(() => all(".feed-trend", col("x-trends")).length);
     const rows = all(".feed-trend", col("x-trends")).map((row) => [text(q(".feed-trend-name", row)), text(q(".feed-trend-count", row)), q(".feed-trend-add", row).getAttribute("aria-label")]);
     q(".feed-trend-add", all(".feed-trend", col("x-trends"))[0]).click();
     await until(() => feeds().includes("#AIAgents (front)"));
     const made = col("x-search");
     window.__seen = { rows, title: text(q(".feed-title b", made)), status: text(q(".feed-status-words", made)), trends: Boolean(col("x-trends")) };`,
    8000,
  );
  assert.deepEqual(seen.rows, [
    ["#AIAgents", "182K posts", "A feed that searches X for #AIAgents"],
    ["Forward Deployed", "25K posts", "A feed that searches X for Forward Deployed"],
    ["Claude", "", "A feed that searches X for Claude"],
    ["GTM engineer", "3.1K posts", "A feed that searches X for GTM engineer"],
  ]);
  assert.deepEqual([seen.title, seen.status, seen.trends, x.calls.length], ["#AIAgents", "Not read yet", false, 0]);
});

test("over the limit for a day the feed says so in its own words, and X is not asked", async () => {
  const column = await add({ kind: "x-search", query: "over the limit" });
  const spent = (await deck()).sources.x.spent;
  await s.post("/api/feeds-limit", { usd: Math.round((spent + 0.05) * 100) / 100 });
  x.calls.length = 0;
  const seen = await look(
    s,
    `await open("x"); await feed("over the limit");
     const mine = () => all("#deck .feed-col").find((one) => one.dataset.feed === ${JSON.stringify(column.id)});
     q(".feed-refresh", mine()).click();
     await until(() => q(".feed-wrong", mine()));
     window.__seen = { says: text(q(".feed-wrong", mine())), posts: all(".feed-post", mine()).length, canTryAgain: !q(".feed-refresh", mine()).disabled };`,
    8000,
  );
  assert.match(seen.says, /^Today's limit for reading X would be passed: \$\d+\.\d\d of \$\d+\.\d\d is spent, and this refresh can cost up to \$0\.15\. Raise the limit to go on\.$/);
  assert.deepEqual([seen.posts, seen.canTryAgain, x.calls.length], [0, true, 0]);
});

test("a feed's own list: what it looks for can be changed, it can be moved among its network's feeds, and it can be taken away", async () => {
  const column = await add({ kind: "tiktok-search", query: "ai agents" });
  await refresh(column.id);
  const mine = `all("#deck .feed-col").find((one) => one.dataset.feed === ${JSON.stringify(column.id)})`;
  const seen = await look(
    s,
    `await open("tiktok"); await feed("ai agents");
     await until(() => all(".feed-tile", ${mine}).length);
     q(".feed-more", ${mine}).click();
     await until(() => menuItem("Change what it looks for"));
     const list = all("#menu .menu-item").map(text);
     menuItem("Change what it looks for").click();
     await until(() => q(".feed-line input", ${mine}));
     const was = q(".feed-line input", ${mine}).value;
     type(q(".feed-line input", ${mine}), "skate");
     q(".feed-line", ${mine}).requestSubmit();
     await until(() => text(q(".feed-title b", ${mine})) === "skate");
     const changed = { title: text(q(".feed-title b", ${mine})), tiles: all(".feed-tile", ${mine}).length, status: text(q(".feed-status-words", ${mine})), feeds: feeds() };
     q(".feed-more", ${mine}).click();
     await until(() => menuItem("Move left"));
     menuItem("Move left").click();
     await until(() => feeds()[0] === "skate (front)");
     const moved = feeds();
     q(".feed-more", ${mine}).click();
     await until(() => menuItem("Take this feed away"));
     const last = all("#menu .menu-item").map(text);
     menuItem("Take this feed away").click();
     await until(() => !${mine});
     window.__seen = { list, was, changed, moved, last, gone: !${mine}, left: { feeds: feeds(), ideas: ideas() } };`,
    10_000,
  );
  // It stands after Trending: it can move left, in front of it. (Your own TikTok is no idea: it is not among them.)
  assert.deepEqual(seen.list, ["Change what it looks for", "Move left", "Forget the ScrapeCreators key", "Take this feed away"]);
  assert.deepEqual([seen.was, seen.changed], ["ai agents", { title: "skate", tiles: 0, status: "Not read yet", feeds: ["Trending", "skate (front)"] }]);
  assert.deepEqual([seen.moved, seen.last], [["skate (front)", "Trending"], ["Change what it looks for", "Move right", "Forget the ScrapeCreators key", "Take this feed away"]]);
  // Taken away: the network's other feed is in front again, and with one feed there are no keys to pick from.
  assert.deepEqual([seen.gone, seen.left], [true, { feeds: [], ideas: ["tiktok-trending"] }]);
  assert.ok(!(await deck()).columns.some((one) => one.id === column.id));
});

test("without a key a feed shows the one step in its own column: a key the service does not take says so, the right one connects", async () => {
  const keychain = fakeKeychain();
  const bare = await startServer({ config: { socials: { base: zernio.base }, feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } }, env: { ZERNIO_API_KEY: KEY, ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
  try {
    const seen = await look(
      bare,
      `await open("x");
       const onX = { how: text(q(".feed-key-how", col("x-trends"))), head: text(q(".feed-key b", col("x-trends"))) };
       await go("tiktok"); await until(() => col("tiktok-trending"));
       const step = () => q(".feed-key", col("tiktok-trending"));
       const first = { head: text(q("b", step())), about: text(q("p", step())), how: text(q(".feed-key-how", step())), note: text(q(".feed-key-note", step())), link: q(".feed-key-note a", step()).href, hidden: q("input", step()).type, noRefresh: !q(".feed-refresh", col("tiktok-trending")), noCost: !q("#feeds-link") };
       type(q("input", step()), "not-the-right-key-0009");
       q("form", step()).requestSubmit();
       await until(() => q(".feed-wrong", step()));
       const wrong = { says: text(q(".feed-wrong", step())), kept: q("input", step()).value };
       type(q("input", step()), ${JSON.stringify(KEY)});
       q("form", step()).requestSubmit();
       await until(() => !step());
       const connected = { refresh: text(q(".feed-refresh", col("tiktok-trending"))), left: text(q("#feeds-link")) };
       await go("x");
       window.__seen = { onX, first, wrong, connected, xStillAsks: Boolean(q(".feed-key", col("x-trends"))) };`,
      10_000,
    );
    assert.deepEqual(seen.onX, { how: "In X's developer console, open your app and copy its Bearer Token.", head: "Paste your X API token" });
    assert.deepEqual(seen.first, {
      head: "Paste your ScrapeCreators key",
      about: "A service that reads what is public on TikTok, Instagram, YouTube and LinkedIn. One refresh is one request.",
      how: "Your key is in your ScrapeCreators account. The first 100 requests are free.",
      note: "The key is kept in this Mac's Keychain and only ever goes to ScrapeCreators. Open ScrapeCreators",
      link: "https://scrapecreators.com/",
      hidden: "password",
      noRefresh: true,
      noCost: true,
    });
    assert.deepEqual(seen.wrong, { says: "ScrapeCreators did not take this key. Copy it again from your ScrapeCreators account.", kept: "not-the-right-key-0009" });
    assert.deepEqual([seen.connected, seen.xStillAsks], [{ refresh: "Refresh · 1 request", left: "100 requests left" }, true]);
    assert.equal(keychain.get("abracadabra.scrapecreators"), KEY);
  } finally {
    await bare.stop();
  }
});

test("drawing the board again moves nothing: where a column stands stays, and so does what is being typed", async () => {
  const more = Array.from({ length: 9 }, (_, index) => ({ ...TIKTOKS[index % 3], aweme_id: `75000000000000001${index}` }));
  TIKTOKS.push(...more);
  try {
    const tiktok = await kindOf("tiktok-trending");
    await refresh(tiktok.id);
    // Another window reads a feed: this page is told, and draws its board again. NODE: something on the board that a
    // new drawing replaces.
    const drawnAgain = (node) => `const was = ${node}; await fetch("/api/feeds-columns/${tiktok.id}/refresh", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); await until(() => ${node} !== was); const drawnAgain = ${node} !== was;`;
    const stood = await look(
      s,
      `await open("tiktok");
       await until(() => all(".feed-tile", col("tiktok-trending")).length > 6);
       q(".deck-list", col("tiktok-trending")).scrollTop = 120;
       const before = q(".deck-list", col("tiktok-trending")).scrollTop;
       ${drawnAgain('col("tiktok-trending")')}
       window.__seen = { drawnAgain, before, after: q(".deck-list", col("tiktok-trending")).scrollTop };`,
      10_000,
    );
    assert.deepEqual(stood, { drawnAgain: true, before: 120, after: 120 });

    // A field you are typing in keeps its words, the cursor and its place in the window.
    const typed = await look(
      s,
      `await open("tiktok");
       await until(() => all(".feed-tile", col("tiktok-trending")).length > 6);
       q("#feeds-add").click();
       await until(() => menuItem("A search on TikTok"));
       menuItem("A search on TikTok").click();
       await until(() => q('#deck [data-focus="new"]'));
       type(q('#deck [data-focus="new"]'), "half a thou");
       q('#deck [data-focus="new"]').setSelectionRange(4, 4);
       await wait(700); // the engine brings a field with the cursor into view by itself: let it
       const before = q("#deck .deck-in").scrollLeft;
       const at = q('#deck [data-focus="new"]').getBoundingClientRect();
       const inView = at.left >= 0 && at.right <= innerWidth;
       ${drawnAgain('q("#deck .feed-adder")')}
       const field = q('#deck [data-focus="new"]');
       window.__seen = { drawnAgain, inView, moved: q("#deck .deck-in").scrollLeft - before, words: field.value, stillIn: document.activeElement === field, cursor: field.selectionStart };`,
      10_000,
    );
    assert.deepEqual(typed, { drawnAgain: true, inView: true, moved: 0, words: "half a thou", stillIn: true, cursor: 4 });
  } finally {
    TIKTOKS.splice(TIKTOKS.length - more.length, more.length);
    await refresh((await kindOf("tiktok-trending")).id);
  }
});

test("in a narrow window the board runs sideways: a column is nearly as wide as the window, and nothing runs off the page", async () => {
  const FITS = `await open("tiktok"); await until(() => col("tiktok-trending")); await wait(300); const deck = q("#deck .deck-in"); const column = col("tiktok-trending").getBoundingClientRect(); window.__seen = { pageRunsOff: document.documentElement.scrollWidth > innerWidth, deckRuns: deck.scrollWidth > deck.clientWidth, columnFits: column.width <= innerWidth && column.left >= 0, share: Math.round((column.width / deck.clientWidth) * 100), zernio: q("#socials-link").getBoundingClientRect().right <= innerWidth + 1 };`;
  const small = await look(s, FITS, 7000, { size: "700x800" });
  assert.deepEqual({ ...small, share: small.share > 30 && small.share < 60 }, { pageRunsOff: false, deckRuns: true, columnFits: true, share: true, zernio: true });
  const smallest = await look(s, FITS, 7000, { size: "420x480" });
  assert.deepEqual({ ...smallest, share: smallest.share >= 60 && smallest.share <= 90 }, { pageRunsOff: false, deckRuns: true, columnFits: true, share: true, zernio: true });
});

test("Your TikTok checks the selected handle and shows its videos in Delivery", async () => {
  const seen = await look(
    s,
    `await open("tiktok");
     // An isolated run has no topic searches from the preceding tests.
     q("#deck .feed-topics-not")?.click();
     const before = { posted: text(q('#deck [data-list="posted"] > .deck-head, #deck [data-list="posted"] .feed-title')), feed: Boolean(q('#deck [data-list="posted"].feed-col')) };
     q("#feeds-add").click();
     await until(() => menuItem("Your TikTok"));
     menuItem("Your TikTok").click();
     await until(() => q('#deck [data-focus="new"]'));
     const field = q('#deck [data-focus="new"]');
     const asks = { head: text(q("#deck .feed-adder .deck-head")), hint: field.placeholder, label: field.getAttribute("aria-label") };
     type(field, "@yourhandle");
     q("#deck .feed-adder form").requestSubmit();
     const mismatch = text(q("#deck .feed-adder [role=alert]"));
     type(field, "@northwind");
     q("#deck .feed-adder form").requestSubmit();
     await until(() => col("tiktok-profile"));
     q(".feed-refresh", col("tiktok-profile")).click();
     await until(() => all(".feed-tile", col("tiktok-profile")).length);
     await wait(200);
     const mine = q('.feed-tile[data-item="7500000000000000001"]', col("tiktok-profile"));
     window.__seen = { before, asks, mismatch, where: col("tiktok-profile").dataset.list, title: text(q(".feed-title b", col("tiktok-profile"))), whose: text(q(".feed-whose", col("tiktok-profile"))), tiles: all(".feed-tile", col("tiktok-profile")).length, views: text(q(".feed-tile-views", mine)), how: text(q(".feed-tile-meta", mine)), ideas: ideas(), feeds: feeds() };`,
    9000,
  );
  assert.deepEqual(seen, {
    before: { posted: "Delivery", feed: false },
    mismatch: "Use @northwind for this account, or switch accounts first.",
    asks: { head: "TikTokYour TikTok", hint: "Your handle, like @yourname", label: "Your TikTok handle" },
    // Delivery displays this account only, separate from Ideas.
    where: "posted",
    title: "Delivery",
    whose: "@northwind",
    tiles: 2,
    views: "2.1M",
    // Your own videos say how each one did, not who made them.
    how: "310K likes · 4.1K replies · 12K shares",
    ideas: ["tiktok-trending"],
    feeds: [],
  });
  assert.deepEqual((await deck()).columns.filter(c=>c.kind==="tiktok-profile").map(c=>c.query),["northwind"]);
  assert.deepEqual(sc.calls.map((call) => call.path), ["/v3/tiktok/profile/videos"]);
});
