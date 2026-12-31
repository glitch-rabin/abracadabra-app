// The feeds of Socials show good posts, not just any: what a search feed asks for is a choice you can see.
// A feed stands in the Ideas of its network's board, one feed in front at a time: a check brings its feed there.
// - A search on X says under its name which posts it asks for: how many likes at least, the language, and the
//   order. A press lists the choices. X itself is asked for what passes, so only that is read and paid for.
// - When nothing passes the bar the column says so, and one press lowers the bar.
// - When X does not take a filter from this app, the column says so.
// - A search on TikTok or LinkedIn has its choices too: the order, and how old a video or a post may be.
// - Your bookmarks on X are a column: what you saved yourself. X hands them only to an app you signed in to, so
//   the column shows the steps of a sign-in with X first, and Refresh reads your bookmarks once you are signed in.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on private servers
// with stand-ins for X, ScrapeCreators, Zernio and the Mac's Keychain on this Mac: nothing goes online, nobody
// is signed in anywhere, nothing is billed. No check touches what you copied last: the press that copies is
// handed a stand-in to copy to.
// Run with: npm run test:page
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKeychain } from "../../server/tests/helpers.mjs";
import { fakeZernio } from "../../server/tests/fake-zernio.mjs";
import { fakeX, POSTS, BOOKMARKS } from "../../server/tests/fake-x.mjs";
import { fakeScrapeCreators } from "../../server/tests/fake-scrapecreators.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
let x;
let sc;
let zernio;
let s;
const start = () => startServer({ config: { socials: { base: zernio.base, pollMs: 40 }, feeds: { x: { base: x.base }, scrapecreators: { base: sc.base } } }, env: { X_BEARER_TOKEN: KEY, SCRAPECREATORS_API_KEY: KEY } });

before(async () => {
  needsTheTool();
  x = await fakeX({ key: KEY });
  sc = await fakeScrapeCreators({ key: KEY });
  zernio = await fakeZernio({ key: KEY });
  s = await start();
});
after(async () => {
  await s?.stop();
  for (const stand of [x, sc, zernio]) await stand?.stop();
});
beforeEach(() => {
  Object.assign(x.control, { posts: POSTS, refuses: [], refusesPlainly: false, bookmarks: BOOKMARKS, denies: false });
  x.signin.revoke();
  x.calls.length = 0;
  sc.calls.length = 0;
});

// What a check does in the page.
const HELP = `
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const q = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => [...root.querySelectorAll(sel)];
  const text = (node) => (node ? node.textContent.replace(/\\s+/g, " ").trim() : "");
  const until = async (what, ms = 6000) => { for (let from = Date.now(); Date.now() - from < ms && !what(); ) await wait(100); };
  // open(net): the Socials tab with that network in front. bring(id): that feed of the network in front in Ideas.
  const front = () => q('#net-tabs [aria-selected="true"]')?.dataset.net || "";
  // LinkedIn opens on Today: a check of the board presses Board first (web/socials-linkedin.js).
  const toBoard = async () => { const key = all("#deck .li-view").find((one) => text(one) === "Board"); if (key && key.getAttribute("aria-selected") !== "true") { key.click(); await until(() => q("#deck .deck-ideas")); } };
  const go = async (net) => { if (front() !== net) q('#net-tabs [data-net="' + net + '"]').click(); await until(() => front() === net && q("#deck .deck-ideas, #deck .li-today")); await toBoard(); await wait(200); };
  const open = async (net = "x") => { all("#side-tabs [role=tab]")[3].click(); await until(() => q("#net-tabs .net-tab") && q("#deck .deck-ideas, #deck .li-today")); await go(net); await until(() => q("#deck .deck-ideas .feed-col, #deck .deck-ideas .ideas-none")); await wait(150); };
  const bring = async (id) => { const key = q('#deck [data-feed-pick="' + id + '"]'); if (key && key.getAttribute("aria-pressed") !== "true") key.click(); await until(() => feed(id)); };
  const feed = (id) => all("#deck .feed-col").find((one) => one.dataset.feed === id);
  const pick = (id) => q(".feed-pick", feed(id));
  // The open list, line by line: a title in brackets, a line as "-", a choice that is in use with a tick.
  const menu = () => all("#menu > *").map((node) => (node.tagName === "HR" ? "-" : node.classList.contains("menu-title") ? "[" + text(node) + "]" : (node.getAttribute("aria-checked") === "true" ? "✓ " : "") + text(q(".menu-label", node))));
  const menuItem = (words) => all("#menu .menu-item").find((item) => text(q(".menu-label", item)) === words);
  const choose = async (id, words, then) => { pick(id).click(); await wait(150); menuItem(words).click(); await until(() => text(pick(id)) === then); };
`;
const flow = (body) => `(async () => { ${HELP} try { ${body} } catch (err) { window.__failed = String((err && err.stack) || err); } })(); "started"`;
const look = async (server, body, open = 8000) => {
  const got = await watchPage(`${server.base}/`, { first: flow(body), open, read: `({ failed: window.__failed || "", seen: window.__seen || null, slip: /\\[object \\w+\\]/.exec(document.querySelector("#socials")?.textContent || "")?.[0] || "" })`, dir: server.dir });
  assert.equal(got.failed, "", "the steps of the check ran through");
  assert.equal(got.slip, "", "no part of Socials shows a label of the code in place of what it holds");
  assert.ok(got.seen, "the steps of the check got to their end");
  return got.seen;
};
const add = async (fields, server = s) => (await server.post("/api/feeds-columns", fields)).body.column;
const refresh = (id, server = s) => server.post(`/api/feeds-columns/${id}/refresh`, {});
const columnOf = async (id, server = s) => (await server.get("/api/feeds")).body.columns.find((column) => column.id === id);
const NOT_READ = "Nothing is read until you press Refresh. One refresh costs about $0.15.";

test("a search on X says under its name which posts it asks for; a press lists the choices, and another bar of likes is another feed that is read when you press Refresh", async () => {
  const column = await add({ kind: "x-search", query: "agents" });
  await refresh(column.id);
  x.calls.length = 0;
  const seen = await look(
    s,
    `await open("x");
     const id = ${JSON.stringify(column.id)};
     // The trends are the feed in front at first: they have a place, and no choice of posts.
     const trends = { shown: !!q('#deck [data-kind="x-trends"]'), pick: !!q('#deck [data-kind="x-trends"] .feed-pick'), place: text(q('#deck [data-kind="x-trends"] .feed-place')) };
     await bring(id);
     const first = { says: text(pick(id)), posts: all(".feed-post", feed(id)).length, trends };
     pick(id).click(); await wait(150);
     const list = menu();
     menuItem("200+ likes").click();
     await until(() => text(pick(id)) === "200+ likes · English");
     const changed = { says: text(pick(id)), posts: all(".feed-post", feed(id)).length, empty: text(q(".deck-empty", feed(id))) };
     q(".feed-refresh", feed(id)).click();
     await until(() => all(".feed-post", feed(id)).length);
     const read = all(".feed-post", feed(id)).length;
     q(".feed-more", feed(id)).click(); await wait(150);
     window.__seen = { first, list, changed, read, own: menu() };`,
  );
  assert.deepEqual(seen.first, { says: "50+ likes · English", posts: 5, trends: { shown: true, pick: false, place: "Worldwide" } }, "a new search starts with good posts only; the trends keep their place there");
  assert.deepEqual(seen.list, ["[Which posts]", "Any post", "✓ 50+ likes", "200+ likes", "1K+ likes", "-", "✓ English only", "✓ Without replies", "-", "✓ Most relevant first", "Newest first"]);
  assert.deepEqual(seen.changed, { says: "200+ likes · English", posts: 0, empty: NOT_READ }, "what the column showed is gone, and nothing was read for it");
  assert.equal(seen.read, 3, "the three posts with 200 likes or more");
  assert.deepEqual(x.calls.map((call) => call.query.query), ["agents -is:retweet -is:reply lang:en min_likes:200 -is:nullcast"], "X was asked once, when Refresh was pressed, for what passes");
  assert.ok(!seen.own.some((line) => /first$/.test(line)), `the order is one of the choices now, not in the column's own list: ${seen.own.join(" | ")}`);
});

test("the language, replies and the order are choices too: each press changes one, and the words under the name follow", async () => {
  const column = await add({ kind: "x-search", query: "agents again" });
  const seen = await look(
    s,
    `await open("x");
     const id = ${JSON.stringify(column.id)};
     await bring(id);
     await choose(id, "English only", "50+ likes");
     await choose(id, "Newest first", "50+ likes · newest first");
     await choose(id, "Any post", "Any post · newest first");
     pick(id).click(); await wait(150);
     menuItem("Without replies").click(); await wait(500);
     pick(id).click(); await wait(150);
     window.__seen = { says: text(pick(id)), list: menu() };`,
    9000,
  );
  assert.equal(seen.says, "Any post · newest first");
  assert.deepEqual(seen.list, ["[Which posts]", "✓ Any post", "50+ likes", "200+ likes", "1K+ likes", "-", "English only", "Without replies", "-", "Most relevant first", "✓ Newest first"]);
  const kept = await columnOf(column.id);
  assert.deepEqual([kept.likes, kept.lang, kept.replies, kept.sort], [0, "any", "with", "recency"], "and the column is written down that way");
  assert.equal(x.calls.length, 0, "none of it reads anything");
});

test("when no post passes the bar the column says so, and one press lowers the bar: nothing is read for it until you press Refresh", async () => {
  // The stand-in finds nothing for a search with "nothing" in it.
  const high = await add({ kind: "x-search", query: "nothing here", likes: 1000 });
  const low = await add({ kind: "x-search", query: "nothing there" });
  const any = await add({ kind: "x-search", query: "nothing at all", likes: 0 });
  for (const column of [high, low, any]) assert.equal((await refresh(column.id)).status, 200);
  x.calls.length = 0;
  const seen = await look(
    s,
    `await open("x");
     const [high, low, any] = ${JSON.stringify([high.id, low.id, any.id])};
     // One feed is in front at a time: each is brought there, then read.
     const says = async (id) => { await bring(id); return text(q(".deck-empty", feed(id))); };
     const first = [await says(high), await says(low), await says(any)];
     const button = !!q(".feed-lower", feed(any));
     await bring(high);
     const sizes = [getComputedStyle(q(".feed-lower", feed(high))).fontSize, getComputedStyle(q(".deck-empty", feed(high))).fontSize];
     q(".feed-lower", feed(high)).click();
     await until(() => text(pick(high)) === "200+ likes · English");
     window.__seen = { first, sizes, lowered: [text(pick(high)), await says(high)], button };`,
  );
  assert.deepEqual(seen.first, ["No post with 1K+ likes was found in the last 7 days. Try 200+ likes", "No post with 50+ likes was found in the last 7 days. Try any post", "Nothing was found."]);
  assert.equal(seen.sizes[0], seen.sizes[1], "the press that lowers the bar is as large as the words it stands in");
  assert.deepEqual(seen.lowered, ["200+ likes · English", NOT_READ]);
  assert.equal(seen.button, false, "a column that takes any post has no bar to lower");
  assert.equal(x.calls.length, 0, "lowering the bar reads nothing");
});

test("when X does not take a filter from this app the column says so: what does not pass is left out here, and every post X hands out is paid for", async () => {
  // A server of its own: what X refused is remembered until the app starts again.
  const own = await start();
  try {
    // First X only refuses the filter for ads: nothing can be left out here for that, so nothing is said.
    x.control.refuses = ["is:nullcast"];
    const plain = await add({ kind: "x-search", query: "agents too", likes: 0, lang: "any", replies: "with" }, own);
    assert.deepEqual((await refresh(plain.id, own)).body.column.notAsked, ["is:nullcast"]);
    // Then the one for likes too.
    x.control.refuses = ["is:nullcast", "min_likes"];
    const column = await add({ kind: "x-search", query: "agents", likes: 200 }, own);
    const unread = await add({ kind: "x-search", query: "agents three" }, own);
    assert.deepEqual((await refresh(column.id, own)).body.column.notAsked, ["min_likes", "is:nullcast"]);
    const seen = await look(
      own,
      `await open("x");
       const [id, plain, unread] = ${JSON.stringify([column.id, plain.id, unread.id])};
       await bring(id);
       const told = { note: text(q(".feed-not-asked", feed(id))), posts: all(".feed-post", feed(id)).length };
       await bring(plain);
       const adsAlone = !!q(".feed-not-asked", feed(plain));
       await bring(unread);
       window.__seen = { ...told, adsAlone, unread: !!q(".feed-not-asked", feed(unread)) };`,
    );
    assert.deepEqual(seen, { note: "X does not take every filter from this app. What does not pass is left out here, after it was read: every post X hands out is paid for.", posts: 3, adsAlone: false, unread: false });
  } finally {
    await own.stop();
  }
});

test("a search on TikTok and one on LinkedIn say what they ask for too: the most liked videos of this week at first; the order and how old a video or a post may be are choices", async () => {
  const tiktok = await add({ kind: "tiktok-search", query: "ai agents" });
  const linkedin = await add({ kind: "linkedin-search", query: "ai agents" });
  const seen = await look(
    s,
    `await open("tiktok");
     const [tiktok, linkedin] = ${JSON.stringify([tiktok.id, linkedin.id])};
     // Each search stands on its own network's board: TikTok's first, then LinkedIn's.
     await bring(tiktok);
     const first = [text(pick(tiktok))];
     pick(tiktok).click(); await wait(150);
     const videos = menu();
     menuItem("This month").click();
     await until(() => text(pick(tiktok)) === "Most liked · this month");
     q(".feed-refresh", feed(tiktok)).click();
     await until(() => all(".feed-tile", feed(tiktok)).length);
     const after = [text(pick(tiktok))];
     const tiles = all(".feed-tile", feed(tiktok)).length;
     await go("linkedin");
     await until(() => feed(linkedin));
     first.push(text(pick(linkedin)));
     pick(linkedin).click(); await wait(150);
     const posts = menu();
     menuItem("The last month").click();
     await until(() => text(pick(linkedin)) === "The last month");
     after.push(text(pick(linkedin)));
     window.__seen = { first, videos, posts, after, tiles };`,
    10_000,
  );
  assert.deepEqual(seen.first, ["Most liked · this week", "The last day"]);
  assert.deepEqual(seen.videos, ["[Which videos]", "✓ Most liked first", "Most relevant first", "Newest first", "[Posted]", "Since yesterday", "✓ This week", "This month", "The last 3 months", "The last 6 months", "Any time"]);
  assert.deepEqual(seen.posts, ["[Posted in]", "✓ The last day", "The last week", "The last month", "The last year"]);
  assert.deepEqual(seen.after, ["Most liked · this month", "The last month"]);
  assert.equal(seen.tiles, 2);
  // TikTok's last read, by name: on its way to the board LinkedIn opens on Today, which reads a new topic once.
  const asked = sc.calls.filter((call) => call.path === "/v1/tiktok/search/keyword").at(-1).query;
  assert.deepEqual([asked.sort_by, asked.date_posted], ["most-liked", "this-month"]);
  assert.equal((await columnOf(linkedin.id)).posted, "last-month");
});

// ---------------------------------------------------------------- your bookmarks on X
const CLIENT = "stand-in-client-0001";
/** A server of its own with a Keychain of its own: a sign-in is not something checks share. */
const startSignedOut = () => {
  const keychain = fakeKeychain();
  return startServer({ config: { socials: { base: zernio.base, pollMs: 40 }, feeds: { x: { base: x.base, site: x.site }, scrapecreators: { base: sc.base } } }, env: { X_BEARER_TOKEN: KEY, SCRAPECREATORS_API_KEY: KEY, ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
};
/** Signs in the way it goes for real, without a page: the address is asked for, X's page sends the browser back, and that address is opened. */
async function signIn(server) {
  await server.post("/api/x-signin/client", { client: CLIENT });
  const asked = await server.post("/api/x-signin", {});
  const there = await fetch(asked.body.url, { redirect: "manual" });
  assert.equal((await fetch(there.headers.get("location"), { headers: { "Sec-Fetch-Site": "cross-site" } })).status, 200);
}
// The press that copies is handed a stand-in to copy to, and a link to another site opens nothing: both are only noted.
const STAND_INS = `Object.defineProperty(navigator, "clipboard", { value: { writeText: (words) => { window.__copied = words; return Promise.resolve(); } }, configurable: true }); window.open = (address) => { window.__opened = String(address); return null; };`;
const step = `(id) => { const box = q('.feed-key[data-key="x-user"]', feed(id)); return box ? { head: text(q("b", box)), wrong: text(q(".feed-wrong", box)), button: text(q(".feed-signin", box)), field: !!q(".feed-key-field", box) } : null; }`;

test("your bookmarks on X are one of the feeds to add from X's +: a new one shows the steps of the sign-in, with the address X is to send the browser back to and a field for your app's Client ID", async () => {
  const own = await startSignedOut();
  try {
    const seen = await look(
      own,
      `${STAND_INS}
       await open("x");
       q("#feeds-add").click(); await wait(150);
       const offered = menu().slice(0, 4);
       menuItem("Your bookmarks on X").click();
       await until(() => q('#deck [data-kind="x-bookmarks"]'));
       const id = q('#deck [data-kind="x-bookmarks"]').dataset.feed;
       const step = ${step};
       const box = () => q('.feed-key[data-key="x-user"]', feed(id));
       const first = { ...step(id), steps: all("ol li", box()).map(text), callback: text(q(".feed-callback", box())), oneLine: q(".feed-callback", box()).getBoundingClientRect().height < 20, refresh: !!q(".feed-refresh", feed(id)), title: text(q(".feed-title b", feed(id))), console: q("a.link-btn", box()).href };
       q(".feed-copy", box()).click(); await wait(150);
       const type = (words) => { const field = q(".feed-key-field", box()); field.focus(); field.value = words; field.dispatchEvent(new Event("input", { bubbles: true })); };
       type("two words"); q("form", box()).requestSubmit();
       await until(() => step(id).wrong);
       const wrong = step(id);
       type(${JSON.stringify(CLIENT)}); q("form", box()).requestSubmit();
       await until(() => step(id).button);
       window.__seen = { offered, first, copied: window.__copied, wrong, named: step(id), words: text(q("p", box())) };`,
      9000,
    );
    assert.deepEqual(seen.offered, ["[A new feed from X]", "A search on X", "Trends on X", "Your bookmarks on X"]);
    assert.deepEqual(seen.first, {
      head: "Sign in with X to see your bookmarks",
      wrong: "",
      button: "",
      field: true,
      steps: ["Open your app's user authentication settings.", "Type of app: Native App. Permission: Read.", `Callback address: Copy${own.base}/api/x-signin`, "Paste the app's Client ID here:"],
      callback: `${own.base}/api/x-signin`,
      oneLine: true,
      refresh: false,
      title: "Bookmarks",
      console: "https://console.x.com/",
    });
    assert.equal(seen.copied, `${own.base}/api/x-signin`, "the press copies the address, letter for letter");
    assert.deepEqual(seen.wrong, { head: "Sign in with X to see your bookmarks", wrong: "That does not look like a Client ID. Copy it again from your app's Keys and tokens.", button: "", field: true });
    assert.deepEqual(seen.named, { head: "Sign in with X", wrong: "", button: "Sign in with X", field: false });
    assert.equal(seen.words, "Your browser opens X and asks whether this app may read your bookmarks. It can only read: it cannot post, like or follow.");
    assert.equal(x.calls.length, 0, "none of it asks X for anything");
  } finally {
    await own.stop();
  }
});

test("Sign in with X sends your browser to X's own page; when the browser is back the column is ready, and Refresh reads what you saved, each post whole", async () => {
  const own = await startSignedOut();
  try {
    await own.post("/api/x-signin/client", { client: CLIENT });
    const column = await add({ kind: "x-bookmarks" }, own);
    const seen = await look(
      own,
      `${STAND_INS}
       await open("x");
       const id = ${JSON.stringify(column.id)};
       await bring(id);
       const step = ${step};
       q(".feed-signin", feed(id)).click();
       await until(() => window.__opened);
       const waiting = { opened: window.__opened, says: text(q(".feed-waiting", feed(id))), button: step(id).button };
       // What the browser does at X, done here: X's page sends it back to this app's own address.
       await fetch(window.__opened, { mode: "no-cors" });
       await until(() => q(".feed-refresh", feed(id)));
       const ready = { step: step(id), who: text(q(".feed-who", feed(id))), refresh: text(q(".feed-refresh", feed(id))), says: text(q(".deck-empty", feed(id))) };
       q(".feed-refresh", feed(id)).click();
       await until(() => all(".feed-post", feed(id)).length);
       const posts = all(".feed-post", feed(id));
       const next = text(q(".feed-next", feed(id)));
       q(".feed-more", feed(id)).click(); await wait(150);
       const own = menu();
       menuItem("Sign out of X (@samdesk_)").click();
       await until(() => step(id));
       window.__seen = { waiting, ready, count: posts.length, first: text(q(".feed-post-head b", posts[0])), second: text(q(".feed-post-words", posts[1])), drafts: all(".feed-draft", feed(id)).length, more: next, own, out: { step: step(id), waiting: !!q(".feed-waiting", feed(id)) } };`,
      11000,
    );
    assert.ok(seen.waiting.opened.startsWith(`${x.site}/i/oauth2/authorize?response_type=code&client_id=${CLIENT}&`), `the browser is sent to X's sign-in page: ${seen.waiting.opened.slice(0, 80)}`);
    assert.deepEqual([seen.waiting.says, seen.waiting.button], ["Waiting for X in your browser. Come back here when it says you are signed in.", "Sign in with X"]);
    assert.deepEqual(seen.ready, { step: null, who: "@samdesk_", refresh: "Refresh · $0.02", says: "Nothing is read until you press Refresh. One refresh costs about $0.02." }, "the column says whose bookmarks these are");
    assert.deepEqual([seen.count, seen.first, seen.drafts, seen.more], [10, "Staff engineer", 10, "More · about $0.02"]);
    assert.equal(seen.second, BOOKMARKS[1].note, "a long post is shown whole");
    assert.ok(seen.own.includes("Sign out of X (@samdesk_)"), `the column's own list says who is signed in: ${seen.own.join(" | ")}`);
    assert.ok(!seen.own.some((line) => /Forget/.test(line)), "and offers no key to forget: there is none");
    assert.deepEqual(seen.out, { step: { head: "Sign in with X", wrong: "", button: "Sign in with X", field: false }, waiting: false }, "signed out again: the sign-in is offered, and nothing is waited for");
  } finally {
    await own.stop();
  }
});

test("signing out is in the column's own list: the column asks to sign in again and keeps what it showed; a sign-in that ran out says so, and another Client ID can be named", async () => {
  const own = await startSignedOut();
  try {
    await signIn(own);
    const column = await add({ kind: "x-bookmarks" }, own);
    assert.equal((await refresh(column.id, own)).status, 200);
    const out = await look(
      own,
      `${STAND_INS}
       await open("x");
       const id = ${JSON.stringify(column.id)};
       await bring(id);
       const step = ${step};
       q(".feed-more", feed(id)).click(); await wait(150);
       menuItem("Sign out of X (@samdesk_)").click();
       await until(() => step(id));
       window.__seen = { step: step(id), posts: all(".feed-post", feed(id)).length, refresh: !!q(".feed-refresh", feed(id)), who: !!q(".feed-who", feed(id)) };`,
    );
    assert.deepEqual(out, { step: { head: "Sign in with X", wrong: "", button: "Sign in with X", field: false }, posts: 10, refresh: false, who: false });

    // Signed in again, and then X stops taking the sign-in: the next Refresh finds out.
    await signIn(own);
    x.signin.revoke();
    const ranOut = await look(
      own,
      `${STAND_INS}
       await open("x");
       const id = ${JSON.stringify(column.id)};
       await bring(id);
       const step = ${step};
       q(".feed-refresh", feed(id)).click();
       await until(() => step(id));
       const said = { step: step(id), posts: all(".feed-post", feed(id)).length };
       q(".feed-other", feed(id)).click();
       await until(() => step(id).field);
       window.__seen = { said, other: step(id) };`,
    );
    assert.deepEqual(ranOut.said, { step: { head: "Your sign-in with X ran out", wrong: "", button: "Sign in with X", field: false }, posts: 10 });
    assert.deepEqual(ranOut.other, { head: "Sign in with X to see your bookmarks", wrong: "", button: "", field: true });
  } finally {
    await own.stop();
  }
});

test("a server that says nothing about the sign-in yet, as one that was not started again after an update, does not break the board", async () => {
  // The page's files are new as soon as they are on the disk; the server is new only once it has started again.
  const seen = await look(
    s,
    `const real = window.fetch;
     window.fetch = async (...given) => {
       const answer = await real(...given);
       if (!String(given[0]).endsWith("/api/feeds")) return answer;
       const said = await answer.json();
       delete said.sources["x-user"];
       return new Response(JSON.stringify(said), { status: answer.status, headers: { "Content-Type": "application/json" } });
     };
     await open("x");
     window.__seen = { columns: all("#deck .feed-col").length > 0, trends: !!q('#deck [data-kind="x-trends"] .feed-refresh') };`,
  );
  assert.deepEqual(seen, { columns: true, trends: true });
});

test("a column of a kind this page does not know, as a newer server may have one, is passed over: the board draws the others, also when such a column is told of later", async () => {
  // The other way round from the check before: the server is newer than the page that is open.
  const LATER = `{ id: "from-later", kind: "x-something-new", network: "x", title: "Later", query: "", items: [], at: "", more: false, price: { usd: 0 }, cost: null, error: "", reading: false }`;
  const seen = await look(
    s,
    `const real = window.fetch;
     const answerWith = (status, said) => new Response(JSON.stringify(said), { status, headers: { "Content-Type": "application/json" } });
     window.fetch = async (...given) => {
       const answer = await real(...given);
       const address = String(given[0]);
       // The whole deck holds such a column; and an answer about one column is about such a column.
       if (address.endsWith("/api/feeds")) {
         const said = await answer.json();
         said.columns.push(${LATER});
         return answerWith(answer.status, said);
       }
       if (address.endsWith("/refresh")) return answerWith(200, { column: ${LATER}, sources: (await answer.json()).sources });
       return answer;
     };
     await open("x");
     const unknown = () => !!q('#deck [data-feed="from-later"]') || !!q('#deck [data-feed-pick="from-later"]');
     const first = { columns: all("#deck .feed-col").length, unknown: unknown(), trends: !!q('#deck [data-kind="x-trends"] .feed-refresh') };
     q('#deck [data-kind="x-trends"] .feed-refresh').click();
     await wait(900);
     window.__seen = { first, after: { columns: all("#deck .feed-col").length, unknown: unknown() } };`,
  );
  assert.equal(seen.first.unknown, false);
  assert.ok(seen.first.columns > 0 && seen.first.trends, "the columns the page knows are drawn");
  assert.deepEqual(seen.after, { columns: seen.first.columns, unknown: false }, "told of such a column later, the board stays as it is");
});
