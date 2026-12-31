// The Socials tab: what you post to your social accounts.
// - It is the fourth tab. The top bar holds a tab per network, the ones you connected first. The network in front
//   shows its board: Ideas (its feeds, tests/page/socials-feeds.test.mjs), To post (your drafts and what is
//   scheduled) and Posted. On the side: your accounts.
// - A post is made in the editor, beside its drafts: New post or Open on a draft opens it. At its foot stands what is
//   in the way. Post and Schedule ask once more, with where it goes, before anything is sent. Return is a new
//   line, never a post. Closing the editor keeps what is in it as a draft.
// - A card says how each account's post stands; a scheduled one can be taken back, a draft opened or removed.
// - Without a key To post shows the one step it needs. With it, a network without an account shows Connect.
// - For TikTok, Post asks for your OK to TikTok's terms: nothing goes to TikTok without it.
// - TikTok's editor is TikTok's own post screen, in its order: a title for slides, the description, how it goes out
//   (from here, or finished in the TikTok app), the sound, then who can watch it, what people may do and the labels.
//   Who can watch it is never preset, and the choices are the ones TikTok says the account has.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server
// with a stand-in for Zernio on this Mac: nothing goes online, and nothing is posted.
// Run with: npm run test:page
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { startServer, fakeKeychain, fakeKie, png } from "../../server/tests/helpers.mjs";
import { fakeZernio, CREATOR, TRACKS } from "../../server/tests/fake-zernio.mjs";
import { TINY_VIDEO } from "../../server/tests/media.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
const X = "1001";
const LINKEDIN = "1002";
const TIKTOK = "1003";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let zernio;
let kie;
let s;

before(async () => {
  needsTheTool();
  zernio = await fakeZernio({ key: KEY });
  kie = await fakeKie();
  s = await startServer({ config: { studio: { base: kie.base, uploads: kie.base, pollMs: 40 }, socials: { base: zernio.base, pollMs: 40, leadMs: 300, creatorMs: 0 } }, env: { KIE_API_KEY: "stand-in-key", ZERNIO_API_KEY: KEY } });
});
after(async () => {
  await s?.stop();
  kie?.stop();
  zernio?.stop();
});
beforeEach(() => {
  Object.assign(zernio.control, { key: KEY, hold: false, busy: false, down: false, steps: 1, failFor: {}, refuse: {}, pay: {}, tracks: TRACKS, noMusic: "", creator: { ...CREATOR }, lose: 0 });
  zernio.calls.length = 0;
  zernio.uploads.length = 0;
});

// What a check does in the page. The window never shows, so after about four seconds its timers tick only once
// a second: a wait then costs a second.
// open(net): the Socials tab, with that network in front (X when none is said: a check does not lean on which one
// the page remembers). write(): the editor, for a new post on the network in front.
const HELP = `
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const q = (sel) => document.querySelector(sel);
  const all = (sel) => [...document.querySelectorAll(sel)];
  const text = (node) => (node ? node.textContent.replace(/\\s+/g, " ").trim() : "");
  const until = async (what, ms = 6000) => { for (let from = Date.now(); Date.now() - from < ms && !what(); ) await wait(100); };
  const front = () => q('#net-tabs [aria-selected="true"]')?.dataset.net || "";
  // LinkedIn opens on Today: a check of the board presses Board first (web/socials-linkedin.js).
  const toBoard = async () => { const key = all("#deck .li-view").find((one) => text(one) === "Board"); if (key && key.getAttribute("aria-selected") !== "true") { key.click(); await until(() => q("#deck .deck-col")); } };
  const go = async (net) => { if (front() !== net) q('#net-tabs [data-net="' + net + '"]').click(); await until(() => front() === net && q("#deck .deck-col, #deck .li-today")); await toBoard(); await wait(150); };
  const open = async (net = "x") => { all("#side-tabs [role=tab]")[3].click(); await until(() => q("#net-tabs .net-tab") && q("#deck .deck-col, #deck .li-today")); await go(net); };
  const chooseProject = name => {
    q("#socials-scope").click();
    all(".menu-label").find(n=>text(n)===name).closest("button").click();
  };
  const openLegacy = async net => {
    await open(net);
    // The older board fixtures include unassigned posts from before project scoping.
    chooseProject("All accounts");
  };
  const write = async () => { q("#post-new").click(); await until(() => !q("#post").hidden); await wait(100); };
  const type = (words) => { const box = q("#post-input"); box.value = words; box.dispatchEvent(new Event("input", { bubbles: true })); };
  const account = (name) => all("#post-to .post-acct").find((node) => text(node) === name);
  const pick = async (...names) => { for (const name of names) { if (account(name).getAttribute("aria-pressed") !== "true") account(name).click(); await wait(50); } };
  const button = (root, words) => all(root + " button").find((node) => text(node) === words);
  const cardOf = (words) => all("#deck .post-card").find((card) => text(card.querySelector(".post-words")) === words);
  const listOf = (card) => card?.closest("[data-list]")?.dataset.list || "";
  const read = (card) => card ? { list: listOf(card), when: text(card.querySelector(".post-when")), to: all(".post-to-line").filter((node) => card.contains(node)).map(text), lines: all(".post-target").filter((node) => card.contains(node)).map((node) => node.className.replace("post-target is-", "") + ": " + text(node)), links: all(".post-open").filter((node) => card.contains(node)).map((node) => node.getAttribute("href")), problem: text(card.querySelector(".post-problem")), acts: all(".post-act").filter((node) => card.contains(node)).map(text) } : null;
  // A press as a mouse makes it: down on the thing, up wherever the pointer is then, and a click only when that is still
  // the thing that was pressed. A browser sends no click to a button that was taken away under the pointer.
  const press = (node) => { const b = node.getBoundingClientRect(); const at = { bubbles: true, cancelable: true, clientX: b.left + b.width / 2, clientY: b.top + b.height / 2, pointerId: 1, isPrimary: true, button: 0 }; node.dispatchEvent(new PointerEvent("pointerdown", at)); node.dispatchEvent(new MouseEvent("mousedown", at)); const under = document.elementFromPoint(at.clientX, at.clientY) || document.body; under.dispatchEvent(new PointerEvent("pointerup", at)); under.dispatchEvent(new MouseEvent("mouseup", at)); if (node.isConnected && (under === node || node.contains(under))) node.click(); };
  const shownParts = () => all("#deck .deck-in > *").filter((part) => part.offsetParent !== null).map((part) => part.dataset.part || part.dataset.list || "");
  const box = () => ({ open: !q("#post").hidden, title: text(q("#post-title")), words: q("#post-input").value, to: all("#post-to .post-acct").map((node) => text(node) + (node.getAttribute("aria-pressed") === "true" ? " (on)" : "")), side: all("#post-send-side > *").map((node) => text(node) || node.id), waits: all("#post-send-side button").filter((node) => node.disabled).map(text), hint: text(q("#post-hint")), wrong: q("#post-hint").classList.contains("is-wrong"), room: q("#post-count").hidden ? "" : text(q("#post-count")), flash: q("#post-flash").hidden ? "" : text(q("#post-flash")) });`;
const flow = (body) => `(async () => { ${HELP} try { ${body} } catch (err) { window.__failed = String((err && err.message) || err) + " at " + String((err && err.stack) || ""); } })(); "started"`;
const look = async (server, body, open = 6000, more = {}) => {
  const got = await watchPage(`${server.base}/`, { first: flow(body), open, read: `({ failed: window.__failed || "", seen: window.__seen || null, slip: /\\[object \\w+\\]/.exec(document.querySelector("#socials")?.textContent || "")?.[0] || "" })`, dir: server.dir, ...more });
  assert.equal(got.failed, "", "the steps of the check ran through");
  assert.equal(got.slip, "", "no part of Socials shows a label of the code in place of what it holds");
  assert.ok(got.seen, "the steps of the check got to their end");
  return got.seen;
};
const ordered = () => zernio.calls.filter((call) => call.method === "POST" && call.path === "/api/v1/posts").map((call) => call.body);
const postsOf = async () => (await s.get("/api/socials")).body.posts;
const draft = async (fields) => (await s.post("/api/socials-posts", fields)).body;
async function settled(id, good, ms = 5000) {
  for (const from = Date.now(); Date.now() - from < ms; ) {
    const post = (await postsOf()).find((one) => one.id === id);
    if (post && good(post)) return post;
    await sleep(25);
  }
  throw new Error("the post did not get there in time");
}
/** A JPEG picture inside a project of its own. */
async function pictureIn(name = "harbour.jpg") {
  const project = (await s.post("/api/projects", { name: `Pictures ${Math.random().toString(36).slice(2, 7)}` })).body;
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), Cookie: s.pass }, body: png(24, 18, [40, 90, 160]) }).then((res) => res.json());
  return { project: project.id, file: up.file };
}

test("Socials is the fourth tab: a tab per network with the ones you connected first, the board of the one in front, and your accounts on the side", async () => {
  const seen = await look(
    s,
    `const before = { stage: !q("#stage").hidden, socials: !q("#socials").hidden };
     await open();
     window.__seen = { before, tabs: all("#side-tabs [role=tab]").map((node) => text(node) + (node.getAttribute("aria-selected") === "true" ? " (open)" : "")), stage: !q("#stage").hidden, socials: !q("#socials").hidden, title: text(q("#socials h1")),
       nets: all("#net-tabs .net-tab").map((node) => text(node) + (node.getAttribute("aria-selected") === "true" ? " (front)" : "") + (node.querySelector(".net-dot.is-on") ? "" : " (not connected)")),
       parts: shownParts(), heads: [text(q(".ideas-name")), text(q('#deck [data-part="post"] > .deck-head')), text(q('#deck [data-part="post"] .deck-sub')), text(q('#deck [data-list="posted"] > .deck-head'))],
       sideways: q("#deck .deck-in").scrollWidth > q("#deck .deck-in").clientWidth, newPost: text(q("#post-new")), editor: !q("#post").hidden, oldBox: Boolean(q("#post-idle") || q(".desk.post")),
       accounts: all(".socials-account").map(text), note: all(".socials-side-note").map(text), link: text(q("#socials-link")) };`,
  );
  assert.deepEqual(seen.before, { stage: true, socials: false });
  assert.deepEqual(seen.tabs, ["Inbox", "Chats", "Studio", "Socials (open)", "Growth"]);
  assert.deepEqual({ stage: seen.stage, socials: seen.socials, title: seen.title }, { stage: false, socials: true, title: "Socials" });
  // The networks you connected come first, with a lit point; the one in front shows its account. YouTube has feeds only.
  assert.deepEqual(seen.nets, ["X@sam_builds (front)", "LinkedIn", "TikTok", "Instagram", "YouTube (not connected)"]);
  // The board of the network in front: three columns in the order of the work, and no running sideways at this size.
  assert.deepEqual(seen.parts, ["ideas", "post", "posted"]);
  assert.deepEqual(seen.heads, ["Ideas", "DraftsNew post", "Scheduled", "Delivery"]);
  assert.equal(seen.sideways, false);
  // A post is made in the editor, which stays away until you ask for it. The chat-like box at the bottom is gone.
  assert.deepEqual({ newPost: seen.newPost, editor: seen.editor, oldBox: seen.oldBox }, { newPost: "New post", editor: false, oldBox: false });
  assert.deepEqual(seen.accounts, ["X@sam_builds", "LinkedInSam N.", "TikTok@northwind", "Instagram@northwind.studio"]);
  assert.deepEqual(seen.note, ["Also connected, not used here yet: Threads."]);
  assert.equal(seen.link, "4 accounts connected");
});

test("the board shows each post in its list, with how each account's post stands, and only on the networks it is for", async () => {
  zernio.control.failFor = { [LINKEDIN]: "The account needs to be connected again" };
  const out = await draft({ text: "Deck: out on two, failed on one", to: [X, LINKEDIN] });
  await s.post(`/api/socials-posts/${out.id}/send`);
  await settled(out.id, (post) => post.targets.every((target) => ["published", "failed"].includes(target.state)));
  const later = await draft({ text: "Deck: waits for its time", to: [X, LINKEDIN] });
  const tomorrow = new Date(Date.now() + 24 * 3_600_000);
  tomorrow.setHours(9, 0, 0, 0);
  await s.post(`/api/socials-posts/${later.id}/send`, { when: tomorrow.toISOString() });
  await settled(later.id, (post) => post.targets.every((target) => target.state === "scheduled"));
  await draft({ text: `Deck: too long ${"x".repeat(280)}`, to: [X] });
  await draft({ text: "Deck: nobody picked yet" });
  const seen = await look(
    s,
    `await openLegacy(); await until(() => cardOf("Deck: nobody picked yet"));
     const here = { out: read(cardOf("Deck: out on two, failed on one")), later: read(cardOf("Deck: waits for its time")), long: read(all("#deck .post-card").find((card) => text(card.querySelector(".post-words")).startsWith("Deck: too long"))), nobody: read(cardOf("Deck: nobody picked yet")), count: text(q('#net-tabs [data-net="x"] .net-count')) };
     await go("linkedin");
     const there = { out: listOf(cardOf("Deck: out on two, failed on one")), later: listOf(cardOf("Deck: waits for its time")), long: Boolean(all("#deck .post-card").find((card) => text(card.querySelector(".post-words")).startsWith("Deck: too long"))), nobody: listOf(cardOf("Deck: nobody picked yet")) };
     await go("youtube");
     window.__seen = { here, there, youtube: { cards: all("#deck .post-card").length, says: text(q('#deck [data-part="post"] .deck-none')), newPost: Boolean(q("#post-new")) } };`,
    8000,
  );
  const { here } = seen;
  assert.equal(here.out.list, "posted");
  assert.equal(here.out.lines[0], "published: X @sam_buildsPublishedOpen");
  assert.equal(here.out.lines[1], "failed: LinkedIn Sam N.Failed · The account needs to be connected again");
  assert.match(here.out.links[0], /^https:\/\/social\.example\/twitter\/post-\d+$/);
  assert.match(here.out.to[0], /^Partially published · today, /);
  assert.deepEqual(here.out.acts, ["Draft it again", "Take off the list"]);
  assert.equal(here.later.list, "scheduled");
  assert.match(here.later.when, /^Goes out tomorrow, 9:00/);
  assert.deepEqual([here.later.to, here.later.lines, here.later.acts], [["To X @sam_builds and LinkedIn Sam N."], [], ["Take back"]]);
  assert.deepEqual([here.long.list, here.long.to, here.long.problem, here.long.acts], ["draft", ["To X @sam_builds"], "15 letters too long for X: it takes 280.", ["Open", "Remove"]]);
  assert.deepEqual([here.nobody.list, here.nobody.to, here.nobody.problem], ["draft", ["No account picked yet"], "Pick at least one account to post to."]);
  assert.equal(here.count, "2", "the tab says how many drafts wait there");
  // LinkedIn's board: what went or goes to LinkedIn too, not what is X's alone. A draft that is nobody's yet shows on both.
  assert.deepEqual(seen.there, { out: "posted", later: "scheduled", long: false, nobody: "draft" });
  // YouTube is not posted to from here: its tab has ideas only.
  assert.deepEqual(seen.youtube, { cards: 0, says: "Nothing is posted to YouTube from here yet. Its feeds are ideas for your other networks.", newPost: false });
});

test('"Draft it again" writes what failed down as a new draft, on the network that did not get it', async () => {
  zernio.control.failFor = { [LINKEDIN]: "The account needs to be connected again" };
  const out = await draft({ text: "Again: failed on LinkedIn", to: [X, LINKEDIN] });
  await s.post(`/api/socials-posts/${out.id}/send`);
  await settled(out.id, (post) => post.targets.every((target) => ["published", "failed"].includes(target.state)));
  const seen = await look(
    s,
    `await openLegacy(); await until(() => cardOf("Again: failed on LinkedIn"));
     button('#deck [data-id="' + cardOf("Again: failed on LinkedIn").dataset.id + '"]', "Draft it again").click(); await wait(600);
     const same = (words) => all("#deck .post-card").filter((card) => text(card.querySelector(".post-words")) === words).map(read);
     const onX = same("Again: failed on LinkedIn").map((card) => card.list);
     await go("linkedin"); await until(() => same("Again: failed on LinkedIn").length === 2);
     window.__seen = { onX, cards: same("Again: failed on LinkedIn") };`,
    8000,
  );
  assert.deepEqual(seen.onX, ["posted"], "X got it: the new draft is not X's");
  assert.deepEqual(seen.cards.map((card) => card.list).sort(), ["draft", "posted"]);
  assert.deepEqual(seen.cards.find((card) => card.list === "draft").to, ["To LinkedIn Sam N."]);
  assert.equal(ordered().length, 2, "nothing was posted by it");
});

test("New post opens the editor beside the drafts; what is in the way stands at its foot, and Post and Schedule wait for it", async () => {
  const seen = await look(
    s,
    `await open(); await write();
     const empty = { ...box(), board: shownParts(), label: text(q("#post-words-label")), add: text(q("#post-attach")) };
     type("Just words"); await wait(100); const fine = box();
     await pick("Instagram"); const noPicture = box();
     account("Instagram").click(); await wait(80); const back = box();
     account("X").click(); await wait(80); const stays = box().to;
     type("y".repeat(290)); await wait(100); const long = box();
     window.__seen = { empty, fine, noPicture, back, stays, long };`,
  );
  // The editor is X's: its account is on, and stays on. While it is open the board shows only To post.
  assert.deepEqual({ open: seen.empty.open, title: seen.empty.title, board: seen.empty.board, label: seen.empty.label, add: seen.empty.add }, { open: true, title: "X post@sam_builds", board: ["post"], label: "Words", add: "Add pictures or a videoNot needed" });
  assert.deepEqual(seen.empty.to, ["X (on)", "LinkedIn", "TikTok", "Instagram"]);
  assert.deepEqual([seen.empty.side, seen.empty.waits], [["Save draft", "Schedule", "Post to X"], ["Save draft", "Schedule", "Post to X"]]);
  assert.deepEqual([seen.fine.hint, seen.fine.wrong, seen.fine.waits, seen.fine.room], ["Nothing goes out until you press Post.", false, [], "270 letters left on X"]);
  assert.deepEqual([seen.noPicture.hint, seen.noPicture.wrong, seen.noPicture.waits], ["Instagram takes no post without a picture or a video.", true, ["Schedule", "Post to X and Instagram"]]);
  assert.deepEqual(seen.noPicture.to, ["X (on)", "LinkedIn", "TikTok", "Instagram (on)"]);
  assert.deepEqual([seen.back.hint, seen.back.waits], ["Nothing goes out until you press Post.", []]);
  assert.deepEqual(seen.stays, ["X (on)", "LinkedIn", "TikTok", "Instagram"], "the post is X's: a press on X does not take it off");
  assert.deepEqual([seen.long.hint, seen.long.wrong, seen.long.waits, seen.long.room], ["10 letters too long for X: it takes 280.", true, ["Schedule", "Post to X"], ""]);
});

test('Post asks once more, with where it goes. "Not yet" sends nothing, and what you wrote is kept as a draft', async () => {
  const seen = await look(
    s,
    `await open(); await write(); type("Asked first, then not yet"); await pick("LinkedIn");
     q("#post-send").click(); await wait(200); const asked = box();
     button("#post-send-side", "Not yet").click(); await wait(200); const back = box();
     await until(() => cardOf("Asked first, then not yet"), 5000);
     window.__seen = { asked, back, card: read(cardOf("Asked first, then not yet")), still: box().words };`,
    8000,
  );
  assert.deepEqual(seen.asked.side, ["Post now to X @sam_builds and LinkedIn Sam N.?", "Not yet", "Post now"]);
  assert.deepEqual(seen.back.side, ["Save draft", "Schedule", "Post to X and LinkedIn"]);
  assert.equal(seen.back.words, "Asked first, then not yet", "what was written is still in the editor");
  assert.deepEqual(ordered(), []);
  // A moment after you stop typing it is kept by itself: its card stands in Drafts and says it is in the editor.
  assert.deepEqual([seen.card.list, seen.card.to, seen.card.acts, seen.still], ["draft", ["To X @sam_builds and LinkedIn Sam N."], ["In the editor", "Remove"], "Asked first, then not yet"]);
  assert.equal((await postsOf()).find((post) => post.text === "Asked first, then not yet").where, "draft");
});

test('"Post now" sends it: the editor goes, the card stands in Posted and says when each account\'s post is out', async () => {
  const seen = await look(
    s,
    `await open(); await write(); type("Said yes: out it goes"); await pick("LinkedIn");
     q("#post-send").click(); await wait(200); button("#post-send-side", "Post now").click();
     await until(() => read(cardOf("Said yes: out it goes"))?.lines.every((line) => line.startsWith("published")) && read(cardOf("Said yes: out it goes")).lines.length === 2, 7000);
     window.__seen = { card: read(cardOf("Said yes: out it goes")), editor: !q("#post").hidden, flash: q("#post-flash").hidden ? "" : text(q("#post-flash")), board: shownParts() };`,
    8000,
  );
  assert.equal(seen.card.list, "posted");
  assert.deepEqual(seen.card.lines, ["published: X @sam_buildsPublishedOpen", "published: LinkedIn Sam N.PublishedOpen"]);
  assert.deepEqual(ordered().map((body) => [body.platforms[0].accountId, body.content]), [[X, "Said yes: out it goes"], [LINKEDIN, "Said yes: out it goes"]]);
  assert.deepEqual([seen.editor, seen.flash, seen.board], [false, "", ["ideas", "post", "posted"]], "the editor has done its work: the whole board is back");
});

test("Return is a new line, never a post: only ⌘Return asks to post", async () => {
  const seen = await look(
    s,
    `await open(); await write(); type("Return does not post");
     const key = (more) => q("#post-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...more }));
     key({}); await wait(150); const plain = box();
     key({ metaKey: true }); await wait(150);
     window.__seen = { plain, withCommand: box() };`,
  );
  assert.deepEqual(seen.plain.side, ["Save draft", "Schedule", "Post to X"]);
  assert.deepEqual(seen.withCommand.side, ["Post now to X @sam_builds?", "Not yet", "Post now"]);
  assert.deepEqual(ordered(), [], "and still nothing is sent before you say so");
});

test('Schedule asks for a time: the post waits in Scheduled, and "Take back" makes it a draft again', async () => {
  const tomorrow = new Date(Date.now() + 24 * 3_600_000);
  const field = `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, "0")}-${String(tomorrow.getDate()).padStart(2, "0")}T09:00`;
  const seen = await look(
    s,
    `await open(); await write(); type("For tomorrow morning"); await pick("LinkedIn");
     q("#post-later").click(); await wait(200); const asked = box();
     const time = q("#post-time"); time.value = ${JSON.stringify(field)}; time.dispatchEvent(new Event("input", { bubbles: true }));
     q("#post-go").click(); await until(() => listOf(cardOf("For tomorrow morning")) === "scheduled", 6000);
     const waiting = read(cardOf("For tomorrow morning"));
     button('#deck [data-list="scheduled"]', "Take back").click(); await until(() => listOf(cardOf("For tomorrow morning")) === "draft", 6000);
     window.__seen = { asked, waiting, back: read(cardOf("For tomorrow morning")) };`,
    9000,
  );
  assert.deepEqual(seen.asked.side.filter((part) => part !== "post-time"), ["To X @sam_builds and LinkedIn Sam N., at", "Not yet", "Schedule"]);
  assert.equal(seen.waiting.list, "scheduled");
  assert.match(seen.waiting.when, /^Goes out tomorrow, 9:00/);
  const sent = ordered().filter((body) => body.content === "For tomorrow morning");
  assert.equal(sent.length, 2);
  const due = new Date(tomorrow.getFullYear(), tomorrow.getMonth(), tomorrow.getDate(), 9, 0).toISOString();
  assert.deepEqual(sent.map((body) => body.scheduledFor), [due, due], "the time you picked, in your own time, went to Zernio");
  assert.deepEqual([seen.back.list, seen.back.to, seen.back.acts], ["draft", ["To X @sam_builds and LinkedIn Sam N."], ["Open", "Remove"]]);
  assert.deepEqual([...zernio.posts.values()].filter((post) => post.body.content === "For tomorrow morning").map((post) => post.deleted), [true, true]);
});

test('"Save draft" keeps it without posting; "Open" puts it back into the editor; closing keeps a change; "Remove" takes it away', async () => {
  const seen = await look(
    s,
    `await open(); await write(); type("Kept for later");
     button("#post-send-side", "Save draft").click(); await until(() => cardOf("Kept for later") && q("#post").hidden);
     const kept = { card: read(cardOf("Kept for later")), editor: !q("#post").hidden };
     button('#deck [data-list="draft"] [data-id="' + cardOf("Kept for later").dataset.id + '"]', "Open").click(); await until(() => !q("#post").hidden); await wait(150);
     const opened = { box: box(), marked: cardOf("Kept for later").classList.contains("is-editing"), acts: read(cardOf("Kept for later")).acts };
     type("Kept for later, and changed"); await wait(100);
     press(q("#post-close")); await until(() => cardOf("Kept for later, and changed") && q("#post").hidden);
     const closed = { old: Boolean(cardOf("Kept for later")), editor: !q("#post").hidden, flash: q("#post-flash").hidden ? "" : text(q("#post-flash")), cards: all("#deck .post-card").filter((card) => text(card.querySelector(".post-words")).startsWith("Kept for later")).length };
     button('#deck [data-id="' + cardOf("Kept for later, and changed").dataset.id + '"]', "Remove").click(); await until(() => !cardOf("Kept for later, and changed"));
     window.__seen = { kept, opened, closed, gone: !cardOf("Kept for later, and changed") };`,
    9000,
  );
  assert.deepEqual([seen.kept.card.list, seen.kept.card.to, seen.kept.card.acts, seen.kept.editor], ["draft", ["To X @sam_builds"], ["Open", "Remove"], false]);
  assert.deepEqual([seen.opened.box.words, seen.opened.box.title, seen.opened.marked, seen.opened.acts], ["Kept for later", "X post@sam_builds", true, ["In the editor", "Remove"]]);
  assert.deepEqual(seen.opened.box.to, ["X (on)", "LinkedIn", "TikTok", "Instagram"]);
  assert.deepEqual(seen.closed, { old: false, editor: false, flash: "Kept in Drafts.", cards: 1 }, "the same draft was changed: there is no second one");
  assert.equal(seen.gone, true);
  assert.deepEqual(ordered(), []);
  assert.equal((await postsOf()).some((post) => post.text.startsWith("Kept for later")), false);
});

test("a picture made in the Studio is added from the shelf, shows in the editor, and goes out with the post", async () => {
  const project = (await s.post("/api/projects", { name: "Launch film" })).body;
  const job = (await s.post("/api/studio-jobs", { project: project.id, kind: "picture", model: "nano-banana", prompt: "A red kite over a harbour" })).body;
  for (let tries = 0; tries < 200 && (await s.get("/api/studio")).body.jobs.find((one) => one.id === job.id)?.state !== "done"; tries++) await sleep(25);
  const seen = await look(
    s,
    `await open(); chooseProject("Launch film"); await write(); type("With a picture from the Studio"); await pick("Instagram");
     const before = box().hint;
     q("#post-attach").click(); await until(() => q(".post-shelf-item"));
     const shelf = { project: text(q(".post-shelf-project")), things: all(".post-shelf-item").length };
     q(".post-shelf-item").click(); await wait(200);
     const added = { things: all("#post-media .post-thing").length, on: all(".post-shelf-item.is-on").length, shown: Boolean(q("#post-preview > img")), more: text(q("#post-attach")), hint: box().hint, waits: box().waits };
     q("#post-send").click(); await wait(200); button("#post-send-side", "Post now").click();
     await until(() => read(cardOf("With a picture from the Studio"))?.lines.filter((line) => line.startsWith("published")).length === 2, 7000);
     window.__seen = { before, shelf, added, card: read(cardOf("With a picture from the Studio")), pictures: all("#deck .post-card").find((card) => card === cardOf("With a picture from the Studio")).querySelectorAll(".post-pic img").length };`,
    9000,
  );
  assert.equal(seen.before, "Instagram takes no post without a picture or a video.");
  // The shelf opens on the project selected on the board.
  assert.deepEqual(seen.shelf, { project: "Launch film", things: 1 });
  assert.deepEqual(seen.added, { things: 1, on: 1, shown: true, more: "Add more", hint: "Nothing goes out until you press Post.", waits: [] });
  assert.deepEqual([seen.card.list, seen.pictures], ["posted", 1]);
  assert.equal(zernio.uploads.length, 1, "the picture was handed to Zernio once");
  const sent = ordered().filter((body) => body.content === "With a picture from the Studio");
  assert.deepEqual(sent.map((body) => body.mediaItems.length), [1, 1]);
});

test("TikTok's own settings stand in its editor by name; Post asks for your OK to TikTok's terms, and it all goes along", async () => {
  const shot = await pictureIn("clip-cover.jpg");
  await draft({ text: "For TikTok, with its settings", to: [TIKTOK], media: [shot] });
  const seen = await look(
    s,
    `await openLegacy("x"); await write(); const onX = all("#post-rows .edit-row").length; press(q("#post-close")); await until(() => q("#post").hidden);
     await go("tiktok"); await until(() => cardOf("For TikTok, with its settings"));
     button('#deck [data-id="' + cardOf("For TikTok, with its settings").dataset.id + '"]', "Open").click(); await until(() => !q("#post").hidden); await wait(150);
     const rows = () => all("#post-rows .edit-row").map((row) => text(row.querySelector(".edit-label")) + ": " + all(".make-pill").filter((key) => row.contains(key)).map((key) => text(key) + (key.getAttribute("aria-pressed") === "true" ? " (on)" : "")).join(", "));
     const shown = { title: text(q("#post-title")), label: text(q("#post-words-label")), shape: q("#post-preview").className, over: text(q("#post-preview .edit-over")), rows: rows() };
     q(".post-comment").click(); await wait(100);
     q(".post-seen").click(); await wait(200);
     const choices = all("#menu .menu-item").map(text);
     all("#menu .menu-item").find((node) => text(node) === "Friends").click(); await wait(150);
     const picked = rows();
     q("#post-send").click(); await wait(200);
     const asked = { side: box().side, waits: q("#post-go").disabled };
     q("#post-agree").click(); await wait(150);
     const agreed = { waits: q("#post-go").disabled, ticked: q("#post-agree").checked, link: q(".post-agree a").getAttribute("href") };
     button("#post-send-side", "Post now").click();
     await until(() => read(cardOf("For TikTok, with its settings"))?.lines[0]?.startsWith("published"), 7000);
     window.__seen = { onX, shown, choices, picked, asked, agreed, card: read(cardOf("For TikTok, with its settings")) };`,
    10000,
  );
  assert.equal(seen.onX, 0, "a post for X has none of TikTok's settings in the way");
  // The editor is TikTok's: the picture in TikTok's upright shape with the account's name and your words on it, and
  // each setting by its name. Pictures: duets and stitches are a video's, so they are not offered. Nothing is
  // switched on for you, and nobody is picked to watch it: that is yours to pick, from what TikTok offers the account.
  assert.deepEqual({ title: seen.shown.title, label: seen.shown.label, shape: seen.shown.shape, over: seen.shown.over }, { title: "TikTok postNorth Wind · @northwind · Unassigned", label: "Description", shape: "edit-preview is-tall", over: "North WindFor TikTok, with its settings" });
  assert.deepEqual(seen.shown.rows, ["Who can watch: Pick who can watch", "Let people: Comment", "Labels: Made with AI, Promotes something"]);
  assert.deepEqual(seen.choices, ["Everyone", "Friends", "Only me"]);
  assert.deepEqual(seen.picked, ["Who can watch: Friends", "Let people: Comment (on)", "Labels: Made with AI, Promotes something"]);
  assert.deepEqual(seen.asked, { side: ["Post now to TikTok @northwind?", "I looked at the post, and agree to TikTok's Music Usage Confirmation", "Not yet", "Post now"], waits: true });
  assert.deepEqual(seen.agreed, { waits: false, ticked: true, link: "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en" });
  assert.equal(seen.card.list, "posted");
  const settings = ordered().find((body) => body.content === "For TikTok, with its settings").tiktokSettings;
  assert.deepEqual(settings, { privacy_level: "MUTUAL_FOLLOW_FRIENDS", allow_comment: true, media_type: "photo", description: "For TikTok, with its settings", content_preview_confirmed: true, express_consent_given: true });
});

test("a video stands in TikTok's editor as a video, with a button that plays or stops it; duets and stitches are offered for it", async () => {
  const project = (await s.post("/api/projects", { name: "Clips" })).body;
  // Not a real film: the page only has to stand it up as one.
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "clip.mp4", Cookie: s.pass }, body: Buffer.from("a stand-in for a film") }).then((res) => res.json());
  await draft({ text: "A clip for TikTok", to: [TIKTOK], media: [{ project: project.id, file: up.file }] });
  const seen = await look(
    s,
    `await openLegacy("tiktok"); await until(() => cardOf("A clip for TikTok"));
     button('#deck [data-id="' + cardOf("A clip for TikTok").dataset.id + '"]', "Open").click(); await until(() => !q("#post").hidden); await wait(150);
     const preview = q("#post-preview");
     window.__seen = {
       shape: preview.className,
       parts: [...preview.children].map((node) => node.tagName.toLowerCase() + (node.className ? "." + node.className.split(" ")[0] : "")),
       words: [...preview.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent),
       film: q("#post-preview video")?.getAttribute("src") || "",
       play: q("#post-preview .edit-play")?.getAttribute("aria-label") || "",
       lets: all("#post-rows .post-tt").map(text),
     };`,
    8000,
  );
  assert.deepEqual(seen.words, [], "nothing but the video and what lies on it stands in the preview");
  assert.deepEqual(seen.parts, ["video", "button.edit-play", "div.edit-over"]);
  assert.equal(seen.shape, "edit-preview is-tall");
  assert.match(seen.film, /^\/api\/projects\/.+\/artifact\?path=.+clip\.mp4&view=[0-9a-f]{64}$/);
  assert.equal(seen.play, "Play or stop the video");
  assert.deepEqual(seen.lets, ["Comment", "Duet", "Stitch"]);
});

test("TikTok's editor asks what kind of TikTok it is. A kind brings the hook and the script; what you type is kept with the draft, and the card and the foot say calmly what it still needs", async () => {
  const HOOK = "I let 3 AIs argue about my launch plan. One of them lied.";
  const seen = await look(
    s,
    `await openLegacy("tiktok");
     await write();
     const kinds = () => all("#post-plan .plan-kind").map((node) => text(node) + (node.getAttribute("aria-pressed") === "true" ? " (on)" : ""));
     const set = (node, words) => { node.value = words; node.dispatchEvent(new Event("input", { bubbles: true })); };
     window.__seen = { kinds: kinds(), fields: all("#post-plan .edit-line").length };
     all("#post-plan .plan-kind").find((node) => text(node) === "Talking head").click();
     await until(() => q("#plan-hook"));
     set(q("#plan-hook"), "A first go at the hook");
     const [time, say, show] = all("#plan-script .plan-beat:not(.plan-heads) .edit-line");
     set(time, "0-2 s"); set(say, "3 AIs argued."); set(show, "Text: 1 liar");
     set(q("#plan-sound"), "lo-fi keys");
     // Typing draws nothing again: the cursor stays where it is.
     q("#plan-hook").focus();
     set(q("#plan-hook"), ${JSON.stringify(HOOK)});
     Object.assign(window.__seen, {
       on: kinds(),
       stays: document.activeElement === q("#plan-hook"),
       // A long hook wraps and is read whole: nothing of it is hidden inside its field.
       whole: q("#plan-hook").scrollHeight <= q("#plan-hook").clientHeight + 1 && q("#plan-hook").offsetHeight > q("#plan-sound").offsetHeight,
       labels: all("#post-plan .edit-label").map(text),
       heads: all("#plan-script .plan-heads span").map(text).filter(Boolean),
       lines: all("#plan-script .plan-beat:not(.plan-heads)").length,
       slot: text(q("#post-preview .edit-drop")),
       foot: { hint: text(q("#post-hint")), fault: q("#post-hint").classList.contains("is-wrong"), waits: all("#post-send-side button").filter((node) => node.disabled).map(text) },
     });
     // A moment later it is kept by itself, and the card in the list says the kind and what it still needs.
     await until(() => q("#deck .post-card .post-kind"), 5000);
     const card = q("#deck .post-card");
     window.__seen.card = { kind: text(card.querySelector(".post-kind")), words: text(card.querySelector(".post-words")), needs: all(".post-need").filter((node) => card.contains(node)).map((node) => text(node) + (node.classList.contains("is-ok") ? " (ok)" : "")), fault: text(card.querySelector(".post-problem")) };`,
    10000,
  );
  assert.deepEqual([seen.kinds, seen.fields], [["Talking head", "Voiceover", "Slides"], 0], "nothing is picked for you, and there is nothing to fill in before it");
  assert.deepEqual(seen.on, ["Talking head (on)", "Voiceover", "Slides"]);
  assert.equal(seen.stays, true);
  assert.equal(seen.whole, true);
  assert.deepEqual(seen.labels, ["Kind", "Hook: the first two seconds", "Script", "Sound idea"]);
  assert.deepEqual([seen.heads, seen.lines], [["Time", "You say", "On screen"], 3]);
  assert.equal(seen.slot, "Your clip goes here");
  assert.deepEqual(seen.foot, { hint: "The script is ready. It needs your clip before it can go out.", fault: false, waits: ["Schedule", "Post to TikTok"] });
  assert.deepEqual(seen.card, { kind: "Talking head", words: HOOK, needs: ["Script (ok)", "Your clip"], fault: "" });
  const kept = (await postsOf()).find((post) => post.plan?.hook === HOOK);
  assert.deepEqual([kept.for, kept.where, kept.plan], ["tiktok", "draft", { kind: "talk", hook: HOOK, script: [{ time: "0-2 s", say: "3 AIs argued.", show: "Text: 1 liar" }], slides: [], sound: "lo-fi keys" }]);

  // Opened again it is all there. The kind that is on, pressed once more, takes the plan off the draft.
  const again = await look(
    s,
    `await openLegacy("tiktok");
     const card = all("#deck .post-card").find((one) => text(one.querySelector(".post-words")) === ${JSON.stringify(HOOK)});
     all(".post-act").find((node) => card.contains(node) && text(node) === "Open").click();
     await until(() => q("#plan-hook"));
     window.__seen = { hook: q("#plan-hook").value, line: all("#plan-script .plan-beat:not(.plan-heads) .edit-line").map((node) => node.value), sound: q("#plan-sound").value, lines: all("#plan-script .plan-beat:not(.plan-heads)").length };
     q("#plan-add").click();
     await wait(100);
     window.__seen.more = all("#plan-script .plan-beat:not(.plan-heads)").length;
     all("#post-plan .plan-kind").find((node) => text(node) === "Talking head").click();
     await wait(150);
     window.__seen.off = { fields: all("#post-plan .edit-line").length, on: all('#post-plan .plan-kind[aria-pressed="true"]').length, slot: text(q("#post-preview .edit-drop")) };
     q("#post-input").value = "Only a caption now"; q("#post-input").dispatchEvent(new Event("input", { bubbles: true }));
     await until(() => all("#deck .post-card .post-words").some((node) => text(node) === "Only a caption now"), 5000);
     window.__seen.card = all("#deck .post-card").filter((one) => text(one.querySelector(".post-words")) === "Only a caption now").map((one) => text(one.querySelector(".post-kind")));`,
    10000,
  );
  assert.deepEqual([again.hook, again.line, again.sound, again.lines, again.more], [HOOK, ["0-2 s", "3 AIs argued.", "Text: 1 liar"], "lo-fi keys", 1, 2]);
  assert.deepEqual(again.off, { fields: 0, on: 0, slot: "Add a video or pictures" });
  assert.deepEqual(again.card, [""]);
  const plain = (await postsOf()).find((post) => post.id === kept.id);
  assert.deepEqual([plain.text, Object.hasOwn(plain, "plan")], ["Only a caption now", false]);
});

test("Slides are one line per slide: lines are added and taken off, and the card counts the pictures against them", async () => {
  const shots = [await pictureIn("slide-1.jpg"), await pictureIn("slide-2.jpg")];
  const made = await draft({ text: "3 jobs I gave my AI agents this week.", to: [TIKTOK], for: "tiktok", media: shots, options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE" } }, plan: { kind: "slides", hook: "3 jobs I gave my AI agents", slides: ["3 jobs I gave my AI agents", "Sort my inbox", "Check each other's numbers"] } });
  const seen = await look(
    s,
    `await openLegacy("tiktok");
     const card = all("#deck .post-card").find((one) => text(one.querySelector(".post-kind")) === "Slides · 3");
     window.__seen = { needs: all(".post-need").filter((node) => card.contains(node)).map((node) => text(node) + (node.classList.contains("is-ok") ? " (ok)" : "")) };
     all(".post-act").find((node) => card.contains(node) && text(node) === "Open").click();
     await until(() => q("#plan-slides"));
     const lines = () => all("#plan-slides .plan-slide").map((row) => text(row.querySelector("i")) + " " + row.querySelector(".edit-line").value);
     Object.assign(window.__seen, { on: all('#post-plan .plan-kind[aria-pressed="true"]').map(text), labels: all("#post-plan .edit-label").map(text), lines: lines(), hint: text(q("#post-hint")), waits: all("#post-send-side button").filter((node) => node.disabled).map(text) });
     // One more line, and the second one taken off: the numbers follow.
     q("#plan-add").click();
     await wait(100);
     const fresh = all("#plan-slides .plan-slide .edit-line").at(-1);
     fresh.value = "Follow for the prompts"; fresh.dispatchEvent(new Event("input", { bubbles: true }));
     all("#plan-slides .plan-drop")[1].click();
     await wait(150);
     window.__seen.after = lines();`,
    9000,
  );
  assert.deepEqual(seen.needs, ["Slides (ok)", "Pictures: 2 of 3"]);
  assert.deepEqual([seen.on, seen.labels], [["Slides"], ["Kind", "Hook: the first two seconds", "Slides: one line each, in order", "Sound idea"]]);
  assert.deepEqual(seen.lines, ["1 3 jobs I gave my AI agents", "2 Sort my inbox", "3 Check each other's numbers"]);
  assert.deepEqual([seen.hint, seen.waits], ["Nothing goes out until you press Post.", []], "with pictures on it, and who can watch it picked, it can go out");
  assert.deepEqual(seen.after, ["1 3 jobs I gave my AI agents", "2 Check each other's numbers", "3 Follow for the prompts"]);
  const kept = await settled(made.id, (post) => post.plan.slides.length === 3 && post.plan.slides[2] === "Follow for the prompts");
  assert.deepEqual(kept.plan.slides, ["3 jobs I gave my AI agents", "Check each other's numbers", "Follow for the prompts"]);
});

test("pictures are moved earlier and later in the editor's strip; on TikTok the first one is the cover, and the lines of a slides plan move along", async () => {
  const shots = [await pictureIn("a.jpg"), await pictureIn("b.jpg"), await pictureIn("c.jpg")];
  const made = await draft({ text: "Three slides", to: [TIKTOK], for: "tiktok", media: shots, plan: { kind: "slides", slides: ["Line A", "Line B", "Line C"] } });
  const seen = await look(
    s,
    `await openLegacy("tiktok");
     const card = all("#deck .post-card").find((one) => text(one.querySelector(".post-kind")) === "Slides · 3");
     all(".post-act").find((node) => card.contains(node) && text(node) === "Open").click();
     await until(() => q("#plan-slides") && q("#post-media .post-thing"));
     const things = () => all("#post-media .post-thing");
     const names = () => things().map((thing) => /Take (.+) off the post/.exec(thing.querySelector(".post-drop").getAttribute("aria-label"))[1]);
     const lines = () => all("#plan-slides .plan-slide .edit-line").map((node) => node.value);
     const keys = () => things().map((thing) => [...thing.querySelectorAll(".post-move")].map((key) => key.getAttribute("aria-label").replace(/^Move .+ /, "")).join("+"));
     const state = () => ({ names: names(), lines: lines(), cover: things().map((thing) => text(thing.querySelector(".post-cover"))), shown: decodeURIComponent(q("#post-preview img")?.getAttribute("src") || "").split("/").pop().split("&view=")[0] });
     window.__seen = { start: state(), keys: keys() };
     things()[0].querySelector(".post-later").click();
     await wait(150);
     window.__seen.later = state();
     things()[2].querySelector(".post-earlier").click();
     await wait(150);
     window.__seen.earlier = state();`,
    9000,
  );
  assert.deepEqual(seen.start, { names: ["a.jpg", "b.jpg", "c.jpg"], lines: ["Line A", "Line B", "Line C"], cover: ["Cover", "", ""], shown: "a.jpg" });
  assert.deepEqual(seen.keys, ["later", "earlier+later", "earlier"], "the first cannot go earlier, the last cannot go later");
  assert.deepEqual(seen.later, { names: ["b.jpg", "a.jpg", "c.jpg"], lines: ["Line B", "Line A", "Line C"], cover: ["Cover", "", ""], shown: "b.jpg" });
  assert.deepEqual(seen.earlier, { names: ["b.jpg", "c.jpg", "a.jpg"], lines: ["Line B", "Line C", "Line A"], cover: ["Cover", "", ""], shown: "b.jpg" });
  const kept = await settled(made.id, (post) => post.media[0].name === "b.jpg" && post.media[2].name === "a.jpg");
  assert.deepEqual([kept.media.map((item) => item.name), kept.plan.slides], [["b.jpg", "c.jpg", "a.jpg"], ["Line B", "Line C", "Line A"]]);
});

test("a TikTok video's cover is the frame you pick with the slider under it: the preview shows it, and it is kept with the draft", async () => {
  const project = (await s.post("/api/projects", { name: "A real clip" })).body;
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "real-clip.mp4", Cookie: s.pass }, body: TINY_VIDEO }).then((res) => res.json());
  const made = await draft({ text: "A clip with a cover", to: [TIKTOK], for: "tiktok", media: [{ project: project.id, file: up.file }] });
  const seen = await look(
    s,
    `await openLegacy("tiktok");
     button('#deck [data-id="${made.id}"]', "Open").click();
     await until(() => q("#post-cover-at"));
     const film = q("#post-preview video");
     await until(() => film.readyState >= 1, 3000);
     const slider = q("#post-cover-at");
     window.__seen = { says: text(q("#post-cover .edit-label")), from: slider.min, to: Number(slider.max), length: film.duration, at: slider.value };
     slider.value = String(Math.min(0.4, Number(slider.max)));
     slider.dispatchEvent(new Event("input", { bubbles: true }));
     await wait(300);
     Object.assign(window.__seen, { picked: Number(slider.value), then: text(q("#post-cover .edit-label")), stopped: film.paused, shows: film.currentTime });
     // Finished in TikTok, the cover is picked in the TikTok app: the slider steps aside.
     q("#post-route .post-inbox").click();
     await wait(150);
     window.__seen.inbox = { slider: Boolean(q("#post-cover-at")), hidden: q("#post-cover").hidden };`,
    9000,
  );
  assert.deepEqual([seen.says, seen.from, seen.at], ["Cover: the frame at 1.0 s", "0", "1"], "until you pick one it is TikTok's own: one second in");
  assert.ok(seen.length > 0 && Math.abs(seen.to - seen.length) < 0.11, `the slider runs as long as the clip: ${seen.to} of ${seen.length}`);
  assert.equal(seen.then, `Cover: the frame at ${seen.picked.toFixed(1)} s`);
  assert.equal(seen.stopped, true, "the preview stands still on the frame");
  assert.ok(Math.abs(seen.shows - seen.picked) < 0.11, `the preview shows the frame: ${seen.shows} for ${seen.picked}`);
  assert.deepEqual(seen.inbox, { slider: false, hidden: true });
  const kept = await settled(made.id, (post) => post.options.tiktok.cover !== undefined);
  assert.equal(kept.options.tiktok.cover, Math.round(seen.picked * 1000));
});

test("Sound, for TikTok: pictures get none, music of TikTok's choice or a trending track picked from TikTok's list; a video keeps or mutes its own sound under a track", async () => {
  const slides = await draft({ text: "Slides with a sound", to: [TIKTOK], for: "tiktok", media: [await pictureIn("s-1.jpg"), await pictureIn("s-2.jpg")] });
  const project = (await s.post("/api/projects", { name: "A clip with a sound" })).body;
  const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "talk.mp4", Cookie: s.pass }, body: Buffer.from("a stand-in for a film") }).then((res) => res.json());
  const clip = await draft({ text: "A clip with a sound", to: [TIKTOK], for: "tiktok", media: [{ project: project.id, file: up.file }] });
  const HELPERS = `
     const sound = () => all("#post-sound .post-sound").map((node) => text(node) + (node.getAttribute("aria-pressed") === "true" ? " (on)" : ""));
     const own = () => all("#post-sound .post-own").map((node) => text(node) + (node.getAttribute("aria-pressed") === "true" ? " (on)" : ""));
     const key = (words) => all("#post-sound .post-sound, #post-sound .post-own").find((node) => text(node) === words);
     const rows = () => all("#post-tracks .track").map((row) => [...row.querySelectorAll("span, b")].filter((node) => node.children.length === 0).map(text).filter(Boolean).join(" | "));`;
  const seen = await look(
    s,
    `${HELPERS}
     await openLegacy("tiktok");
     button('#deck [data-id="${slides.id}"]', "Open").click();
     await until(() => q("#post-sound .post-sound"));
     window.__seen = { start: sound(), labels: all("#post-sound .edit-row .edit-label").map(text), after: [q("#post-input").compareDocumentPosition(q("#post-route")) & Node.DOCUMENT_POSITION_FOLLOWING ? "the description" : "", q("#post-route").compareDocumentPosition(q("#post-sound")) & Node.DOCUMENT_POSITION_FOLLOWING ? "how it goes out" : ""] };
     key("TikTok picks").click();
     await wait(150);
     window.__seen.picks = sound();
     key("Trending track").click();
     await until(() => q("#post-tracks .track"), 4000);
     window.__seen.list = { open: Boolean(q("#post-sound #post-tracks")), head: text(q("#post-tracks .post-shelf-head b")), where: text(q("#post-tracks .tracks-country")), rows: rows() };
     all("#post-tracks .track")[1].querySelector(".track-use").click();
     await wait(200);
     window.__seen.used = { sound: sound(), closed: !q("#post-tracks"), own: own() };`,
    10000,
  );
  assert.deepEqual(seen.start, ["None (on)", "TikTok picks", "Trending track"]);
  assert.deepEqual([seen.labels, seen.after], [["Sound"], ["the description", "how it goes out"]], "TikTok's order: the description, how it goes out, then the sound that way carries");
  assert.deepEqual(seen.picks, ["None", "TikTok picks (on)", "Trending track"]);
  assert.deepEqual(seen.list, { open: true, head: "Trending on TikTok", where: "United States", rows: ["1 | Paper Planes at Night | Lena Mori | 15 s", "2 | Slow Strings | The Quiet Hours | 42 s", "3 | Lo-fi Keys | Deskwork | 20 s"] });
  assert.deepEqual(seen.used, { sound: ["None", "TikTok picks", "Slow Strings (on)"], closed: true, own: [] }, "the track shows by its name; pictures have no sound of their own to keep");
  const withTrack = await settled(slides.id, (post) => post.options.tiktok.sound === "track");
  assert.deepEqual(withTrack.options.tiktok.track, { id: "7212345678901234568", name: "Slow Strings", artist: "The Quiet Hours" });

  // A video: its own sound, or a track with the clip's sound kept under it or muted. Sent to the inbox, TikTok takes none of it.
  const video = await look(
    s,
    `${HELPERS}
     await openLegacy("tiktok");
     button('#deck [data-id="${clip.id}"]', "Open").click();
     await until(() => q("#post-sound .post-sound"));
     window.__seen = { start: sound(), own: own() };
     key("Trending track").click();
     await until(() => q("#post-tracks .track"), 4000);
     all("#post-tracks .track")[0].querySelector(".track-use").click();
     await wait(200);
     window.__seen.used = { sound: sound(), own: own() };
     key("Mute it").click();
     await wait(150);
     window.__seen.muted = own();
     await wait(2200);
     q("#post-route .post-inbox").click();
     await wait(150);
     window.__seen.inbox = { sound: sound(), own: own(), shown: q("#post-sound").offsetParent !== null, way: text(q("#post-route .post-inbox small")) };`,
    10000,
  );
  assert.deepEqual([video.start, video.own], [["In the clip (on)", "Trending track"], []]);
  assert.deepEqual(video.used, { sound: ["In the clip", "Paper Planes at Night (on)"], own: ["Keep it (on)", "Mute it"] });
  assert.deepEqual(video.muted, ["Keep it", "Mute it (on)"]);
  assert.deepEqual(video.inbox, { sound: [], own: [], shown: false, way: "It lands in your TikTok inbox. There you pick the cover, the sound, who can watch it and the labels, and post it. None of that is sent from here." });
  const muted = await settled(clip.id, (post) => post.options.tiktok.own === "mute");
  assert.deepEqual([muted.options.tiktok.sound, muted.options.tiktok.track.name], ["track", "Paper Planes at Night"]);
});

test("a long list of tracks keeps its place when a track is heard, and when another country is asked for the list is that country's", async () => {
  // (A country's list is kept for ten minutes, so this check asks for countries no other check asks for.)
  zernio.control.tracks = Array.from({ length: 30 }, (_, i) => ({ id: `72${i}`, name: `Track ${i + 1}`, artist: `Artist ${i + 1}`, durationSec: 20, previewUrl: `https://127.0.0.1:9/music/${i}.mp3`, rank: i + 1 }));
  const made = await draft({ text: "Slides with a long list", to: [TIKTOK], for: "tiktok", media: [await pictureIn("long-1.jpg")] });
  const seen = await look(
    s,
    `await openLegacy("tiktok");
     button('#deck [data-id="${made.id}"]', "Open").click();
     await until(() => q("#post-sound .post-sound"));
     all("#post-sound .post-sound").find((node) => text(node) === "Trending track").click();
     await until(() => q("#post-tracks .tracks-country"), 4000);
     const place = async (name) => {
       q("#post-tracks .tracks-country").click();
       await until(() => all("#menu .menu-item").length > 3);
       const places = all("#menu .menu-item .menu-label").slice(0, 4).map(text);
       all("#menu .menu-item").find((item) => text(item.querySelector(".menu-label")) === name).click();
       await until(() => text(q("#post-tracks .tracks-country")) === name && q("#post-tracks .track"), 4000);
       return places;
     };
     const places = await place("France");
     await until(() => all("#post-tracks .track").length === 30, 4000);
     const list = q("#post-tracks .tracks-list");
     list.scrollTop = 400;
     await wait(100);
     const from = list.scrollTop;
     all("#post-tracks .track")[12].querySelector(".track-play").click();
     await wait(300);
     window.__seen = { rows: all("#post-tracks .track").length, from, after: q("#post-tracks .tracks-list").scrollTop, places };
     // Another country: asked of Zernio as that country.
     await place("Germany");
     window.__seen.where = text(q("#post-tracks .tracks-country"));`,
    11000,
  );
  assert.equal(seen.rows, 30);
  assert.ok(seen.from > 200 && Math.abs(seen.after - seen.from) < 2, `the list stays where it was: ${seen.from} then ${seen.after}`);
  assert.deepEqual(seen.places, ["United States", "United Kingdom", "Canada", "Australia"]);
  assert.equal(seen.where, "Germany");
  assert.deepEqual(zernio.calls.filter((call) => call.path.endsWith("/tiktok/commercial-music")).map((call) => call.query.countryCode).slice(-2), ["FR", "DE"]);
});

/** Pictures inside one project: slides of one post. */
async function slidesIn(names) {
  const project = (await s.post("/api/projects", { name: `Slides ${Math.random().toString(36).slice(2, 7)}` })).body;
  const shots = [];
  for (const [at, name] of names.entries()) {
    // Upright, four by five, each in a tone of its own.
    const up = await fetch(`${s.base}/api/projects/${project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": encodeURIComponent(name), Cookie: s.pass }, body: png(40, 50, [40 + at * 60, 90, 160]) }).then((res) => res.json());
    shots.push({ project: project.id, file: up.file });
  }
  return shots;
}
// What a check of TikTok's post screen reads. openDraft(words): the draft with these words, in the editor.
const SCREEN = `
  const seen = (node) => Boolean(node) && node.offsetParent !== null;
  const openDraft = async (words) => { await openLegacy("tiktok"); await until(() => cardOf(words)); button('#deck [data-id="' + cardOf(words).dataset.id + '"]', "Open").click(); await until(() => !q("#post").hidden); await wait(250); };
  const rows = () => all("#post-rows .edit-row").map((row) => text(row.querySelector(".edit-label")) + ": " + all(".make-pill").filter((key) => row.contains(key)).map((key) => text(key) + (key.getAttribute("aria-pressed") === "true" ? " (on)" : "") + (key.getAttribute("aria-disabled") === "true" ? " (off in TikTok)" : "")).join(", "));
  const parts = () => [...q("#post .edit-main").children].filter(seen).map((node) => node.id || node.className);
  const routes = () => all("#post-route .route-key").map((key) => text(key.querySelector("b")) + (key.getAttribute("aria-checked") === "true" ? " (on)" : ""));
  const pickSeen = async (label) => { q(".post-seen").click(); await wait(200); const found = all("#menu .menu-item").map(text); all("#menu .menu-item").find((node) => text(node) === label).click(); await wait(150); return found; };
`;

test("TikTok's post screen: the editor is in TikTok's order, slides have a title of their own, and who can watch it is your own pick, never a preset", async () => {
  const [shot] = await slidesIn(["cover.jpg"]);
  const made = await draft({ text: "Five tools I use every day. #learnai", to: [TIKTOK], for: "tiktok", media: [shot] });
  const seen = await look(
    s,
    `${SCREEN}
     await openDraft("Five tools I use every day. #learnai");
     const start = { parts: parts(), label: text(q("#post-words-label")), nameLabel: text(q("#post-name .edit-label")), routes: routes(), rows: rows(), seen: text(q(".post-seen")), box: box(), sendTitle: q("#post-send").title };
     const name = q("#post-name-input"); name.value = "Five tools I use every day"; name.dispatchEvent(new Event("input", { bubbles: true })); await wait(150);
     const titled = { count: text(q("#post-name-count")), over: [text(q("#post-preview .edit-over b")), text(q("#post-preview .edit-over strong")), text(q("#post-preview .edit-over span"))], most: name.maxLength };
     const choices = await pickSeen("Everyone");
     const picked = { rows: rows(), box: box() };
     q("#post-send").click(); await wait(200);
     q("#post-agree").click(); await wait(150);
     button("#post-send-side", "Post now").click();
     await until(() => read(cardOf("Five tools I use every day. #learnai"))?.lines[0]?.startsWith("published"), 7000);
     window.__seen = { start, titled, choices, picked };`,
    11000,
  );
  // TikTok's order: the title, the description, how it goes out, the sound, then TikTok's settings.
  assert.deepEqual(seen.start.parts, ["post-name", "post-words-label", "post-input", "edit-under", "post-route", "post-sound", "post-rows", "post-to-row"]);
  assert.deepEqual([seen.start.nameLabel, seen.start.label], ["Title", "Description"]);
  assert.deepEqual(seen.start.routes, ["Post it from here (on)", "Finish it in TikTok"]);
  // Nothing is preset: who can watch it waits for your pick, and the button waits with it. It is no fault of the post.
  assert.deepEqual(seen.start.rows, ["Who can watch: Pick who can watch", "Let people: Comment", "Labels: Made with AI, Promotes something"]);
  assert.deepEqual([seen.start.box.hint, seen.start.box.wrong, seen.start.box.waits, seen.start.sendTitle], ["Pick who can watch it on TikTok.", false, ["Schedule", "Post to TikTok"], "Pick who can watch it on TikTok."]);
  // The title: 90 letters, counted, and shown in bold on the preview above the description.
  assert.deepEqual(seen.titled, { count: "64 letters left", over: ["North Wind", "Five tools I use every day", "Five tools I use every day. #learnai"], most: 90 });
  // The choices are the ones TikTok says this account has.
  assert.deepEqual(seen.choices, ["Everyone", "Friends", "Only me"]);
  assert.deepEqual([seen.picked.rows[0], seen.picked.box.hint, seen.picked.box.waits], ["Who can watch: Everyone", "Nothing goes out until you press Post.", []]);
  const told = ordered().find((body) => body.content === "Five tools I use every day");
  assert.deepEqual([told.tiktokSettings.description, told.tiktokSettings.privacy_level], ["Five tools I use every day. #learnai", "PUBLIC_TO_EVERYONE"]);
  assert.equal((await postsOf()).find((post) => post.id === made.id).options.tiktok.title, "Five tools I use every day");
});

test("TikTok's post screen: finish it in TikTok: the editor asks for nothing that is set there, says what your inbox carries, and remembers the way for the next post", async () => {
  const [shot] = await slidesIn(["inbox.jpg"]);
  await draft({ text: "Finished in the app", to: [TIKTOK], for: "tiktok", media: [shot] });
  const seen = await look(
    s,
    `${SCREEN}
     await openDraft("Finished in the app");
     const carries = all("#post-route .route-key").map((key) => text(key.querySelector("small")));
     q("#post-route .post-inbox").click(); await wait(200);
     const inbox = { routes: routes(), rows: rows(), parts: parts(), box: box(), send: text(q("#post-send")) };
     q("#post-send").click(); await wait(200);
     const asked = box().side;
     q("#post-agree").click(); await wait(150);
     q("#post-go").click();
     await until(() => read(cardOf("Finished in the app"))?.lines[0]?.startsWith("inbox"), 7000);
     const card = read(cardOf("Finished in the app"));
     // The next post starts on the same way.
     await write(); await wait(200);
     window.__seen = { carries, inbox, asked, card, next: routes() };`,
    11000,
  );
  // Each way says what it carries.
  assert.deepEqual(seen.carries, ["It goes out now or at its time. The sound: TikTok's pick, or a commercial track.", "It lands in your TikTok inbox. There you add any sound TikTok has and the AI label, pick who can watch it, and post it. None of that is sent from here."]);
  assert.deepEqual(seen.inbox.routes, ["Post it from here", "Finish it in TikTok (on)"]);
  // Nothing TikTok asks in its own app is asked here: no sound, nobody to watch it, no labels. The way out said why.
  assert.deepEqual([seen.inbox.rows, seen.inbox.parts], [[], ["post-name", "post-words-label", "post-input", "edit-under", "post-route", "post-to-row"]]);
  assert.deepEqual([seen.inbox.box.hint, seen.inbox.box.waits, seen.inbox.send], ["Nothing goes out until you press Post.", [], "Send to your TikTok inbox"]);
  assert.deepEqual(seen.asked, ["Send to TikTok @northwind inbox. Nothing is public until you post it there.", "I looked at the post, and agree to TikTok's Music Usage Confirmation", "Not yet", "Send now"]);
  assert.deepEqual(seen.card.lines, ["inbox: TikTok @northwindFinish in TikTok"]);
  assert.deepEqual(seen.next, ["Post it from here", "Finish it in TikTok (on)"]);
  const told = ordered().find((body) => body.tiktokSettings?.description === "Finished in the app").tiktokSettings;
  assert.deepEqual([told.draft, told.privacy_level, told.allow_comment], [true, "SELF_ONLY", false]);
});

test("TikTok's post screen: what TikTok says about the account shapes it: its nickname, only the choices TikTok offers, an interaction switched off in TikTok greyed out, and an account that is full said so", async () => {
  const [shot] = await slidesIn(["private.jpg"]);
  await draft({ text: "From a private account", to: [TIKTOK], for: "tiktok", media: [shot], options: { tiktok: { comment: true } } });
  Object.assign(zernio.control.creator, { nickname: "Sam", privacyLevels: ["FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "SELF_ONLY"], comment: false, promo: ["brand_organic"] });
  const seen = await look(
    s,
    `${SCREEN}
     await openDraft("From a private account");
     const title = text(q("#post-title"));
     const lets = rows()[1];
     q(".post-comment").click(); await wait(150);
     const after = rows()[1];
     const why = q(".post-comment").title;
     const choices = await pickSeen("Followers");
     q(".post-promo").click(); await wait(150);
     window.__seen = { title, lets, after, why, choices, promo: rows()[3] };`,
    9000,
  );
  assert.equal(seen.title, "TikTok postSam · @northwind · Unassigned");
  // Comments are off in the TikTok app: the key says so, and a press changes nothing.
  assert.deepEqual([seen.lets, seen.after, seen.why], ["Let people: Comment (off in TikTok)", "Let people: Comment (off in TikTok)", "Comments are off in your TikTok settings"]);
  assert.deepEqual(seen.choices, ["Followers", "Friends", "Only me"]);
  // Only the labels this account has.
  assert.equal(seen.promo, "It promotes: Your brand");
  // An account TikTok takes no more posts from: said at the foot, and the buttons wait.
  zernio.control.creator.canPostMore = false;
  const full = await look(s, `${SCREEN} await openDraft("From a private account"); window.__seen = box();`, 8000);
  assert.deepEqual([full.hint, full.wrong, full.waits], ["TikTok takes no more posts from this account right now. Try again later, or post in the TikTok app.", true, ["Schedule", "Post to TikTok"]]);
});

test("TikTok's post screen: a post can say that it promotes something: your brand or branded content, with what TikTok will show; the line you agree to changes with it, and TikTok adds no music of its own then", async () => {
  const [shot] = await slidesIn(["promo.jpg"]);
  await draft({ text: "My course opens today", to: [TIKTOK], for: "tiktok", media: [shot], options: { tiktok: { privacy: "PUBLIC_TO_EVERYONE", sound: "auto" } } });
  const seen = await look(
    s,
    `${SCREEN}
     await openDraft("My course opens today");
     const promoNote = () => text(q("#post-rows .post-promo-note"));
     const soundNote = () => text(q("#post-sound .edit-note"));
     const before = { rows: rows(), sound: soundNote() };
     q(".post-promo").click(); await wait(150);
     const asking = { rows: rows(), note: promoNote(), box: box() };
     q(".post-brand").click(); await wait(150);
     const brand = { rows: rows(), note: promoNote(), sound: soundNote(), hint: box().hint };
     q(".post-paid").click(); await wait(150);
     const both = { rows: rows(), note: promoNote() };
     q("#post-send").click(); await wait(200);
     const agree = { words: text(q(".post-agree")), links: all(".post-agree a").map((link) => link.getAttribute("href")) };
     q("#post-agree").click(); await wait(150);
     button("#post-send-side", "Post now").click();
     await until(() => read(cardOf("My course opens today"))?.lines[0]?.startsWith("published"), 7000);
     window.__seen = { before, open: asking, brand, both, agree };`,
    11000,
  );
  assert.deepEqual([seen.before.rows[2], seen.before.rows.length, seen.before.sound], ["Labels: Made with AI, Promotes something", 3, ""]);
  // Switched on: it asks what it promotes, calmly, and the post waits for that.
  assert.deepEqual([seen.open.rows[2], seen.open.rows[3], seen.open.note], ["Labels: Made with AI, Promotes something (on)", "It promotes: Your brand, Branded content", "Say what it promotes."]);
  assert.deepEqual([seen.open.box.hint, seen.open.box.wrong, seen.open.box.waits], ["Say what it promotes: your brand, or branded content.", false, ["Schedule", "Post to TikTok"]]);
  // Your brand: what TikTok will show on it. And TikTok adds no music of its own to a post with a label.
  assert.deepEqual([seen.brand.rows[3], seen.brand.note, seen.brand.hint], ["It promotes: Your brand (on), Branded content", "TikTok shows “Promotional content” on it.", "Nothing goes out until you press Post."]);
  assert.equal(seen.brand.sound, "With a promotion label TikTok adds no music of its own. Pick a commercial track, or finish the post in TikTok.");
  assert.deepEqual([seen.both.rows[3], seen.both.note], ["It promotes: Your brand (on), Branded content (on)", "TikTok shows “Paid partnership” on it."]);
  // Branded content: you agree to TikTok's Branded Content Policy as well.
  assert.equal(seen.agree.words, "I looked at the post, and agree to TikTok's Branded Content Policy and Music Usage Confirmation");
  assert.deepEqual(seen.agree.links, ["https://www.tiktok.com/legal/page/global/bc-policy/en", "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en"]);
  const told = ordered().find((body) => body.tiktokSettings?.description === "My course opens today").tiktokSettings;
  assert.deepEqual([told.commercialContentType, told.isBrandOrganicPost, told.auto_add_music], ["brand_content", true, undefined]);
});

test("TikTok's post screen: the preview shows a slide whole and follows the strip: a press on a picture shows it, the arrows go through them, and a press on the preview opens it large", async () => {
  const shots = await slidesIn(["one.jpg", "two.jpg", "three.jpg"]);
  await draft({ text: "Three whole slides", to: [TIKTOK], for: "tiktok", media: shots });
  const seen = await look(
    s,
    `${SCREEN}
     await openDraft("Three whole slides");
     await until(() => q("#post-preview img")?.complete && q("#post-preview img").naturalWidth > 0);
     const img = () => q("#post-preview img");
     const shown = () => decodeURIComponent(img().getAttribute("src")).split("/").pop().split("&view=")[0];
     const state = () => ({ shown: shown(), count: text(q("#post-preview .edit-more")), pressed: all("#post-media .post-show").map((key) => key.getAttribute("aria-pressed")).join(" ") });
     // Whole: the picture keeps its own shape inside TikTok's upright frame, nothing of it is cut off.
     const frame = q("#post-preview").getBoundingClientRect();
     const fit = { how: getComputedStyle(img()).objectFit, frame: Math.round((frame.height / frame.width) * 100) / 100, picture: Math.round((img().naturalHeight / img().naturalWidth) * 100) / 100 };
     const start = state();
     all("#post-media .post-show")[1].click(); await wait(200);
     const second = state();
     q("#post-preview .edit-next").click(); await wait(200);
     const third = state();
     const ends = { next: q("#post-preview .edit-next").disabled, prev: q("#post-preview .edit-prev").disabled };
     q("#post-preview .edit-prev").click(); await wait(200);
     const back = state();
     q("#post-preview .edit-look").click(); await wait(300);
     const big = { open: q("#viewer").open, name: text(q("#viewer .viewer-name")), src: decodeURIComponent(q("#viewer img")?.getAttribute("src") || "").split("/").pop().split("&view=")[0], where: text(q("#viewer .viewer-at")) };
     q("#viewer .viewer-later").click(); await wait(300);
     const later = { open: q("#viewer").open, src: decodeURIComponent(q("#viewer img")?.getAttribute("src") || "").split("/").pop().split("&view=")[0], where: text(q("#viewer .viewer-at")) };
     q("#viewer").close();
     window.__seen = { fit, start, second, third, ends, back, big, later };`,
    10000,
  );
  assert.deepEqual(seen.fit, { how: "contain", frame: 1.78, picture: 1.25 });
  assert.deepEqual(seen.start, { shown: "one.jpg", count: "1 of 3", pressed: "true false false" });
  assert.deepEqual(seen.second, { shown: "two.jpg", count: "2 of 3", pressed: "false true false" });
  assert.deepEqual(seen.third, { shown: "three.jpg", count: "3 of 3", pressed: "false false true" });
  assert.deepEqual(seen.ends, { next: true, prev: false });
  assert.deepEqual(seen.back, { shown: "two.jpg", count: "2 of 3", pressed: "false true false" });
  // Large: the slide in the big view, with where it stands, and the next one a press away.
  assert.deepEqual(seen.big, { open: true, name: "two.jpg", src: "two.jpg", where: "2 of 3" });
  assert.deepEqual(seen.later, { open: true, src: "three.jpg", where: "3 of 3" });
});

test("TikTok's post screen: the plan folds away once the draft has its pictures, and opens on a press; without pictures it stays on top, open", async () => {
  const [shot] = await slidesIn(["planned.jpg"]);
  await draft({ text: "Planned, with its picture", to: [TIKTOK], for: "tiktok", media: [shot], plan: { kind: "slides", hook: "Stop scrolling", slides: ["The cover", "The point"] } });
  await draft({ text: "Planned, no picture yet", to: [TIKTOK], for: "tiktok", plan: { kind: "slides", hook: "Still a plan", slides: ["Only a line"] } });
  const seen = await look(
    s,
    `${SCREEN}
     await openLegacy("tiktok");
     const openBy = async (words, hook) => { const card = all("#deck .post-card").find((one) => text(one.querySelector(".post-words")) === words); all(".post-act").find((node) => card.contains(node) && text(node) === "Open").click(); await until(() => !q("#post").hidden && q("#plan-hook")?.value === hook); await wait(250); };
     // With its picture the card leads with the post's own words; a plan alone leads with its hook.
     await openBy("Planned, with its picture", "Stop scrolling");
     const key = q("#post-plan-key");
     const folded = { parts: parts(), key: text(key), open: key.getAttribute("aria-expanded"), plan: seen(q("#post-plan")) };
     key.click(); await wait(200);
     const opened = { parts: parts(), open: key.getAttribute("aria-expanded"), plan: seen(q("#post-plan")), hook: q("#plan-hook").value };
     await openBy("Still a plan", "Still a plan");
     const bare = { parts: parts(), key: seen(q("#post-plan-key")), plan: seen(q("#post-plan")) };
     window.__seen = { folded, opened, bare };`,
    10000,
  );
  // With its picture: the post comes first, the plan waits under it, folded.
  assert.deepEqual(seen.folded, { parts: ["post-name", "post-words-label", "post-input", "edit-under", "post-route", "post-sound", "post-rows", "post-to-row", "post-plan-key"], key: "Plan · Slides · 2", open: "false", plan: false });
  assert.deepEqual(seen.opened, { parts: ["post-name", "post-words-label", "post-input", "edit-under", "post-route", "post-sound", "post-rows", "post-to-row", "post-plan-key", "post-plan"], open: "true", plan: true, hook: "Stop scrolling" });
  // Without a picture the plan is all there is: on top, open, as before.
  assert.deepEqual(seen.bare, { parts: ["post-plan", "post-name", "post-words-label", "post-input", "edit-under", "post-route", "post-sound", "post-rows", "post-to-row"], key: false, plan: true });
});

test("TikTok's post screen: TikTok added to another network's post has its way out and its settings under \"On TikTok\", and who can watch it is picked there too", async () => {
  const seen = await look(
    s,
    `${SCREEN}
     await open("x"); await write(); type("Also on TikTok"); await pick("TikTok"); await wait(400);
     const start = { sub: text(q("#post-rows .edit-sub")), routes: all("#post-rows .route-key").map((key) => text(key.querySelector("b")) + (key.getAttribute("aria-checked") === "true" ? " (on)" : "")), rows: rows(), own: { name: seen(q("#post-name")), route: seen(q("#post-route")), sound: seen(q("#post-sound")) }, label: text(q("#post-words-label")) };
     const choices = await pickSeen("Only me");
     const picked = rows();
     q("#post-rows .post-inbox").click(); await wait(200);
     window.__seen = { start, choices, picked, inbox: { routes: all("#post-rows .route-key").filter((key) => key.getAttribute("aria-checked") === "true").map((key) => text(key.querySelector("b"))), rows: rows() } };`,
    9000,
  );
  // The post is X's: the words are its words, and TikTok's own parts stand together under their name.
  assert.deepEqual([seen.start.sub, seen.start.label, seen.start.own], ["On TikTok", "Words", { name: false, route: false, sound: false }]);
  assert.deepEqual(seen.start.routes, ["Post it from here (on)", "Finish it in TikTok"]);
  assert.deepEqual(seen.start.rows, ["Sound: In the clip (on), Trending track", "Who can watch: Pick who can watch", "Let people: Comment", "Labels: Made with AI, Promotes something"]);
  assert.deepEqual(seen.choices, ["Everyone", "Friends", "Only me"]);
  assert.deepEqual(seen.picked, ["Sound: In the clip (on), Trending track", "Who can watch: Only me", "Let people: Comment", "Labels: Made with AI, Promotes something"]);
  // Finished in TikTok: nothing TikTok asks in its own app is asked here.
  assert.deepEqual(seen.inbox, { routes: ["Finish it in TikTok"], rows: [] });
});

test("a network without an account shows Connect in its own tab: a press as a mouse makes it opens the network's page in your browser", async () => {
  const kept = zernio.control.accounts;
  zernio.control.accounts = kept.filter((account) => account.platform !== "instagram");
  await s.get("/api/socials?fresh=1"); // the server reads your accounts again: no Instagram
  try {
    const seen = await look(
      s,
      `await open("instagram"); window.open = (url, target) => { window.__opened = [url, target]; return null; };
       const tab = { off: q('#net-tabs [data-net="instagram"]').classList.contains("is-off"), lit: Boolean(q('#net-tabs [data-net="instagram"] .net-dot.is-on')), order: all("#net-tabs .net-tab").map((node) => node.dataset.net) };
       const card = { head: text(q("#deck .post-setup b")), key: text(q("#post-connect")) };
       press(q("#post-connect")); await until(() => window.__opened);
       const flash = q("#post-flash").hidden ? "" : text(q("#post-flash"));
       q("#socials-link").click(); await wait(250);
       window.__seen = { tab, card, opened: window.__opened || null, flash, menu: all("#menu .menu-item").map((item) => text(item.querySelector(".menu-label"))) };`,
      8000,
    );
    // Not connected: its tab stands after the connected ones, without the lit point.
    assert.deepEqual(seen.tab, { off: true, lit: false, order: ["x", "linkedin", "tiktok", "instagram", "youtube"] });
    assert.deepEqual(seen.card, { head: "Connect Instagram", key: "Connect Instagram" });
    assert.deepEqual(seen.opened, ["https://connect.example/instagram/authorize?profile=p1", "_blank"]);
    assert.equal(seen.flash, "Finish on Instagram's page in your browser. The account shows here once you allow it.");
    assert.equal(zernio.calls.filter((call) => call.path === "/api/v1/connect/instagram").length, 1);
    // The Zernio link lists Connect for each network too.
    assert.deepEqual(seen.menu, ["Connect X", "Connect LinkedIn", "Connect TikTok", "Connect Instagram", "Read my accounts again", "Open the posting service", "Take the key away"]);
  } finally {
    zernio.control.accounts = kept;
    await s.get("/api/socials?fresh=1");
  }
});

test("a picture dropped on the window while Socials is open starts a post with it, not a chat's message", async () => {
  const seen = await look(
    s,
    `await open();
     const carry = new DataTransfer(); carry.items.add(new File([new Uint8Array(2000)], "dropped one.png", { type: "image/png" }));
     window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: carry, bubbles: true, cancelable: true }));
     const during = { marked: q("#socials").classList.contains("is-drop"), editor: !q("#post").hidden };
     window.dispatchEvent(new DragEvent("drop", { dataTransfer: carry, bubbles: true, cancelable: true }));
     await until(() => q("#post-media .post-thing"));
     window.__seen = { during, editor: !q("#post").hidden, title: text(q("#post-title")), things: all("#post-media .post-thing").length, hint: q("#post-input").placeholder, marked: q("#socials").classList.contains("is-drop"), chat: q("#attached").hidden };`,
  );
  assert.deepEqual(seen.during, { marked: true, editor: false });
  // The editor opens for a new post on the network in front, with the picture in it.
  assert.deepEqual({ editor: seen.editor, title: seen.title, things: seen.things, hint: seen.hint, marked: seen.marked }, { editor: true, title: "X post@sam_builds", things: 1, hint: "Say something about it", marked: false });
  assert.equal(seen.chat, true, "the chat's message got nothing: its row of attached files stays away");
});

test("a draft that arrives while you look shows at once, without loading the page again", async () => {
  const page = look(s, `await openLegacy(); await until(() => cardOf("Arrived while the page was open"), 7000); window.__seen = { card: read(cardOf("Arrived while the page was open")) };`, 8000);
  await sleep(4500); // the page is open and listens
  await draft({ text: "Arrived while the page was open", to: [X] });
  const seen = await page;
  assert.deepEqual([seen.card.list, seen.card.to], ["draft", ["To X @sam_builds"]]);
});

test("the tab is remembered, and so is the network in front: after the page is loaded again both are still there", async () => {
  const after = await watchPage(`${s.base}/`, {
    first: flow(`await open("linkedin"); await wait(300); location.reload();`),
    open: 5000,
    read: `({ socials: !document.querySelector("#socials").hidden, stage: !document.querySelector("#stage").hidden, tab: document.querySelector('#side-tabs [aria-selected="true"]')?.textContent.trim(), front: document.querySelector('#net-tabs [aria-selected="true"]')?.dataset.net, parts: (document.querySelector("#deck .li-board") || document.querySelector("#deck .deck-in")).children.length, view: document.querySelector('#deck .li-view[aria-selected="true"]')?.textContent || "", how: performance.getEntriesByType("navigation")[0]?.type })`,
    dir: s.dir,
  });
  // LinkedIn's board was in sight (the check presses Board): it is again, with its three columns.
  assert.deepEqual(after, { socials: true, stage: false, tab: "Socials", front: "linkedin", parts: 3, view: "Board", how: "reload" });
});

test("a chat that is opened from elsewhere takes the tab's place, and the tabs lead back", async () => {
  const seen = await look(
    s,
    `const middle = () => ({
       socials: !q("#socials").hidden, gallery: !q("#studio").hidden, stage: !q("#stage").hidden,
       workbench: q("#workbench").hidden ? "" : text(q("#workbench .wb-top strong"))
     });
     await open(); q("#new-chat").click(); await wait(500);
     const left = { ...middle(), tab: text(q('#side-tabs [aria-selected="true"]')) };
     all("#side-tabs [role=tab]")[3].click(); await wait(400); const socials = middle();
     all("#side-tabs [role=tab]")[2].click(); await wait(400); const studio = middle();
     all("#side-tabs [role=tab]")[3].click(); await wait(400); const back = middle();
     all("#side-tabs [role=tab]")[0].click(); await wait(400);
     window.__seen = { left, socials, studio, back, inbox: middle() };`,
  );
  assert.deepEqual(seen.left, { socials: false, gallery: false, stage: true, workbench: "", tab: "Chats" });
  // The native Studio and Socials boards alternate with the project Inbox.
  assert.deepEqual(seen.socials, { socials: true, gallery: false, stage: false, workbench: "" });
  assert.deepEqual(seen.studio, { socials: false, gallery: true, stage: false, workbench: "" });
  assert.deepEqual(seen.back, seen.socials);
  assert.deepEqual(seen.inbox, { socials: false, gallery: false, stage: false, workbench: "Inbox" });
});

test("in a narrow window the board's columns stay side by side and run sideways, the editor takes the middle, and nothing runs off the page", async () => {
  await draft({ text: "Narrow: a draft", to: [X] });
  const seen = await look(
    s,
    `await openLegacy(); await until(() => cardOf("Narrow: a draft"));
     const cols = all("#deck .deck-in > *").map((col) => Math.round(col.getBoundingClientRect().left));
     const deck = q("#deck .deck-in");
     const board = { cols, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth, deckRuns: deck.scrollWidth > deck.clientWidth, tabsInside: q("#socials-link").getBoundingClientRect().right <= innerWidth + 1 };
     await write(); type("Narrow: in the editor");
     const editor = q("#post").getBoundingClientRect();
     window.__seen = { board, editor: { inside: editor.left >= 0 && editor.right <= innerWidth + 1, wide: document.documentElement.scrollWidth > document.documentElement.clientWidth, deckAway: q("#deck").offsetParent === null, keyInside: q("#post-send").getBoundingClientRect().right <= innerWidth + 1 } };`,
    7000,
    { size: "620x800" },
  );
  assert.ok(seen.board.cols[0] < seen.board.cols[1] && seen.board.cols[1] < seen.board.cols[2], `the three columns stand side by side: ${seen.board.cols}`);
  assert.deepEqual({ wide: seen.board.wide, deckRuns: seen.board.deckRuns, tabsInside: seen.board.tabsInside }, { wide: false, deckRuns: true, tabsInside: true });
  assert.deepEqual(seen.editor, { inside: true, wide: false, deckAway: true, keyInside: true });
});

test("without a key To post shows the one step for it: a key Zernio does not take says so, the right one connects", async () => {
  const keychain = fakeKeychain();
  const own = await startServer({ config: { socials: { base: zernio.base } }, env: { ABRACADABRA_KEYCHAIN: "1", ABRACADABRA_KEY_TOOL: keychain.tool } });
  try {
    const seen = await look(
      own,
      `await open();
       q(".is-yours .posting-access summary").click();
       const first = { step: text(q("#post-setup b")), field: q("#post-key").type, lit: all("#net-tabs .net-dot.is-on").length, accounts: all(".socials-account").length, link: q("#socials-link").hidden, newPost: Boolean(q("#post-new")) };
       const paste = async (key) => { const field = q("#post-key"); field.focus(); field.value = key; field.dispatchEvent(new Event("input", { bubbles: true })); q("#post-setup form").requestSubmit(); };
       await paste("not-the-right-key-0009"); await until(() => q("#post-setup .setup-wrong"));
       const wrong = { says: text(q("#post-setup .setup-wrong")), typed: q("#post-key").value };
       await paste(${JSON.stringify(KEY)}); await until(() => all("#net-tabs .net-dot.is-on").length === 4, 7000);
       await write(); type("With the key in"); await wait(100);
       window.__seen = { first, wrong, after: { step: Boolean(q("#post-setup")), lit: all("#net-tabs .net-dot.is-on").length, side: all(".socials-account").length, link: text(q("#socials-link")), waits: box().waits } };`,
      9000,
    );
    // The step stands in To post, like a feed's key step stands in its column. A draft can be written all the same.
    assert.deepEqual(seen.first, { step: "Connect your social accounts", field: "password", lit: 0, accounts: 0, link: true, newPost: true });
    assert.deepEqual(seen.wrong, { says: "This key was not accepted. Check it on the posting service's site, under API keys.", typed: "not-the-right-key-0009" });
    assert.deepEqual(seen.after, { step: false, lit: 4, side: 4, link: "4 accounts connected", waits: [] });
    assert.equal(keychain.get("abracadabra.zernio"), KEY);
  } finally {
    await own.stop();
  }
});

test("without a key a post can be written and kept, and the editor says what posting still needs", async () => {
  const own = await startServer({ config: { socials: { base: zernio.base } } });
  try {
    const seen = await look(
      own,
      `await open(); await write(); type("Written before the key"); await wait(100);
       const said = box();
       button("#post-send-side", "Save draft").click(); await until(() => cardOf("Written before the key") && q("#post").hidden);
       window.__seen = { said, card: read(cardOf("Written before the key")) };`,
      7000,
    );
    assert.deepEqual([seen.said.title, seen.said.hint, seen.said.waits], ["X post", "Add your posting key first. Until then you can keep it as a draft.", ["Schedule", "Post"]]);
    assert.deepEqual([seen.card.list, seen.card.to], ["draft", ["No account picked yet"]]);
    // It is X's draft, also without an account: it stands on X's board.
    assert.equal((await own.get("/api/socials")).body.posts[0].for, "x");
  } finally {
    await own.stop();
  }
});
