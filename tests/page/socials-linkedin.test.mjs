// LinkedIn's Today (web/socials-linkedin.js): the LinkedIn tab opens on today's quest, one thing in focus at a time.
// - The quest: comment on three posts, then post yours. A bar of four steps says how far you are, and how many days
//   in a row you did your three.
// - The posts to comment on stand as a timeline, the most talked about first, each as LinkedIn shows a post: the
//   writer's face, name and how many follow them, when, which topic it came from, the words (cut, with "more"), its
//   picture, and its reactions and comments. Only posts from the last 16 hours show, and from your topics only
//   those that have a comment already. The first one is the next step of the quest. Eight show at first; Show
//   more posts brings the next eight. Find new posts, on the timeline's first line, reads your topics and your
//   people now (the stream does it every hour by itself). Draft my comment asks one of your agents; its
//   comments come in three kinds to pick from (a receipt, the missing step, a question), in a field you can change.
//   Copy and open LinkedIn copies the one in the field and opens the post; the card leaves and the next one comes in. Skip
//   passes one over. With nothing left to comment on, your post comes into focus as LinkedIn's feed shows it, cut
//   where "…see more" comes, with what to fix first; Open to post takes it into the editor.
// - Three comments and a post today: "Quest complete", with the streak.
// - A comment is written in your voice (server/voice.mjs): the moves to pick from are Add, Push back, Question and
//   From my work. The key beside Draft my comment names who writes, with its model, and lists your agents to pick
//   another; your own take on the post, typed in a line above it, is what the comment is written from. Setup's
//   first row is Your voice: the starter from your notes, or your own words.
// - The quest says what to do and why in its own words, and each card shows how a comment gets made: your agent
//   drafts it, you copy it, you paste it on LinkedIn. Without receipts, the card says so and offers to add them.
// - Setup holds your receipts, your people, your topics, your LinkedIn and the stream. A topic, your people or your
//   LinkedIn are read as soon as they are there; each topic says what it found. Picking a limit for the stream
//   switches it on. Your last post and your numbers stand under the card. Board is one press away, and stays picked.
// Checked in the engine the Mac app uses (WebKit), in a window that never shows on screen, on a private server with
// stand-ins for the posting service, ScrapeCreators and an agent on this Mac: nothing goes online, nothing is posted.
// The page's clipboard and new windows are stood in for in the page itself: nothing reaches this Mac's clipboard.
// Run with: npm run test:page
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "../../server/tests/helpers.mjs";
import { fakeZernio } from "../../server/tests/fake-zernio.mjs";
import { fakeScrapeCreators, LINKEDIN as POSTS } from "../../server/tests/fake-scrapecreators.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

const KEY = "stand-in-key-0001";
const LINKEDIN = "1002";
const KINDS = { add: "same here, our pilot cut first replies from 4 hours to 9 minutes and the team trusted it after week two.", pushback: "the step most pilots skip is one person who owns the handoffs before the agent goes live.", question: "what changed for the people on the team after week six, fewer tickets or different ones?" };
const LONG = "Most AI agent demos are theatre.\n\nHere is how I tell a real one from a staged one in ten minutes:\n\n1. Ask it to fail on purpose.\n2. Change one input.\n\nThe checklist: https://example.com/checklist";
const dayAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const [busiest, other] = [...POSTS].sort((a, b) => b.commentCount - a.commentCount);
const LONG_POST = "I stopped asking my team for dashboards. I ask for one decision per week.\n\nHere is why. A dashboard answers a question nobody asked. A decision forces the question first: what would we do differently on Monday?\n\nThree things changed in a quarter:\n1. Meetings got shorter.\n2. The data team stopped building charts nobody opened.\n3. People started bringing the trade-off, not the chart.\n\nWhat is the one decision you would ask for this week?";
let zernio;
let sc;
let s;

before(async () => {
  needsTheTool();
  zernio = await fakeZernio({ key: KEY });
  zernio.control.linkedin = { days: [{ date: dayAgo(3), impressions: 1500, reach: 1000, reactions: 30, comments: 12, shares: 1, saves: 3, sends: 1 }, { date: dayAgo(40), impressions: 1000, reach: 800, reactions: 20, comments: 12, shares: 0, saves: 1, sends: 0 }], scope: true, plan: true };
  sc = await fakeScrapeCreators({ key: KEY });
  s = await startServer({
    config: { socials: { base: zernio.base }, feeds: { scrapecreators: { base: sc.base } } },
    env: { ZERNIO_API_KEY: KEY, SCRAPECREATORS_API_KEY: KEY },
    agents: (dir) => [fakeAgent("claude", path.join(dir, "claude.jsonl"), { says: "```json\n" + JSON.stringify(KINDS) + "\n```" }), fakeAgent("codex", path.join(dir, "codex.jsonl"), { says: "```json\n" + JSON.stringify({ add: "codex wrote this one, in small letters and without a turn." }) + "\n```" })],
  });
  // Two posts that must never show: the most talked about of all, but 20 hours old, and a new one nobody talks under.
  POSTS.push(
    { url: "https://www.linkedin.com/posts/old-news_viral-activity-7400000000000000091-OlD1", description: "This one went everywhere yesterday.", ago: 60 * 20, author: { name: "Yesterday's news", url: "https://www.linkedin.com/in/old-news", image: "", followers: 90_000 }, likeCount: 9000, commentCount: 500, comments: [] },
    { url: "https://www.linkedin.com/posts/quiet-one_new-activity-7400000000000000092-QuI2", description: "Posted an hour ago. Nobody talks under it yet.", ago: 60, author: { name: "Quiet one", url: "https://www.linkedin.com/in/quiet-one", image: "", followers: 40 }, likeCount: 300, commentCount: 0, comments: [] },
  );
  // The most talked about post is a long one; the other has a face and a picture that load (the app's own files).
  busiest.description = LONG_POST;
  Object.assign(other, { image: `${s.base}/wallpapers/dawn.webp`, author: { ...other.author, image: `${s.base}/icon.svg` } });
  // No receipts kept (an empty list of your own, so the starter does not stand in): the card says so.
  assert.equal((await s.post("/api/socials-receipts", { receipts: [] })).status, 200);
  await s.post("/api/socials-posts", { project: "general", text: "An older draft.", to: [LINKEDIN], for: "linkedin" });
  await new Promise((done) => setTimeout(done, 30));
  await s.post("/api/socials-posts", { project: "general", text: LONG, to: [LINKEDIN], for: "linkedin" });
  const search = (await s.post("/api/feeds-columns", { kind: "linkedin-search", query: "ai agents" })).body.column;
  assert.equal((await s.post(`/api/feeds-columns/${search.id}/refresh`)).status, 200);
});
after(async () => {
  await s?.stop();
  zernio?.stop();
  await sc?.stop();
});

const HELP = `
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const q = (sel, root = document) => root.querySelector(sel);
  const all = (sel, root = document) => [...root.querySelectorAll(sel)];
  const text = (node) => (node ? node.textContent.replace(/\\s+/g, " ").trim() : "");
  const until = async (ok, ms = 7000) => { for (const from = Date.now(); Date.now() - from < ms; ) { if (ok()) return; await wait(100); } throw new Error("waited in vain for " + ok); };
  const button = (words, root = document) => all("button", root).find((node) => text(node) === words);
  const front = () => q('#net-tabs [aria-selected="true"]')?.dataset.net || "";
  const linkedin = async () => { all("#side-tabs [role=tab]")[3].click(); await until(() => q("#net-tabs .net-tab")); if (front() !== "linkedin") q('#net-tabs [data-net="linkedin"]').click(); await until(() => front() === "linkedin" && (q("#deck .li-today") || q("#deck .li-board"))); if (text(q('#deck .li-view[aria-selected="true"]')) !== "Today") { button("Today").click(); await until(() => q("#deck .li-today")); } };
  const marked = (node) => text(node) + (node.classList.contains("is-done") ? " (done)" : node.classList.contains("is-now") ? " (now)" : "");
  const quest = () => ({ name: text(q("#deck .li-quest-name")), count: text(q("#deck .li-quest-count")), streak: text(q("#deck .li-streak")), pips: all("#deck .li-pip").map(marked) });
  const how = (root) => all(".li-how li", root).map(marked);
  const card = () => q("#deck .li-focus");
`;
const flow = (body) => `(async () => { ${HELP} try { ${body} } catch (err) { window.__failed = String((err && err.message) || err) + " at " + String((err && err.stack) || ""); } })(); "started"`;
const look = async (body, open = 9000) => {
  const got = await watchPage(`${s.base}/`, { first: flow(body), open, read: `({ failed: window.__failed || "", seen: window.__seen || null })`, dir: s.dir });
  assert.equal(got.failed, "", "the steps of the check ran through");
  assert.ok(got.seen, "the steps of the check got to their end");
  return got.seen;
};

test("LinkedIn opens on today's quest in plain words, over a timeline of posts as LinkedIn shows them: face, followers, topic, picture, numbers", async () => {
  const seen = await look(
    `await linkedin();
     await until(() => card() && q("#deck .li-feet .li-number b"));
     const first = {
       quest: quest(),
       why: text(q("#deck .li-quest-why")),
       step: text(q(".li-focus-step", card())),
       from: text(q(".li-source", card())),
       open: q("a.li-open", card())?.getAttribute("href") || "",
       who: text(q(".li-item-who b", card())),
       say: text(q("#deck .li-timeline-say span")),
       cards: all("#deck .li-timeline .li-focus").map((node) => ({ who: text(q(".li-item-who b", node)), followers: text(q(".li-item-followers", node)), face: q("img.li-face-pic", node)?.getAttribute("src") || text(q(".li-face", node)), pic: q("img.li-post-pic", node)?.getAttribute("src") || "", counts: all(".li-post-counts span", node).map(text), step: text(q(".li-focus-step", node)), steps: how(node).length, more: Boolean(button("more", node)) })),
       words: { cut: !q(".li-focus-words", card()).classList.contains("is-open") },
       acts: all(".li-acts button", card()).map(text),
       take: { now: q(".li-take", card())?.getAttribute("placeholder") || "", next: all(".li-acts button", all("#deck .li-timeline .li-focus")[1]).map(text) },
       how: how(card()),
       receipts: text(q(".li-no-receipts", card())),
       setup: Boolean(q("#deck .li-setup-key")),
       numbers: all("#deck .li-feet .li-number").map(text),
     };
     // "more" opens the whole post in place, with its lines as written.
     button("more", card()).click();
     await until(() => q(".li-focus-words", card()).classList.contains("is-open"));
     first.words.open = { all: q(".li-focus-words", card()).textContent === ${JSON.stringify(LONG_POST)}, more: Boolean(button("more", card())) };
     button("Add receipts", card()).click();
     await until(() => q('#deck .li-setup [data-focus="li-receipts"]'));
     window.__seen = { ...first, receiptsOpen: document.activeElement === q('#deck [data-focus="li-receipts"]') };`,
  );
  assert.deepEqual(seen.quest, { name: "Comment on 3 posts, then post yours", count: "0 of 4 done", streak: "Start a streak today", pips: ["Comment (now)", "Comment", "Comment", "Post"] });
  assert.equal(seen.why, "People who read these posts see your comment, then find your post.");
  assert.deepEqual([seen.step, seen.from, seen.open], ["Comment 1 of 3", "from “ai agents”", busiest.url]);
  assert.equal(seen.who, busiest.author.name);
  // The timeline says what it holds; the post from 20 hours ago and the one without a comment are not in it.
  assert.equal(seen.say, "From the last 16 hours, with comments");
  // The most talked about first, and it alone is the quest's next step, with the steps of a comment.
  assert.deepEqual(seen.cards, [
    { who: busiest.author.name, followers: "9.2K followers", face: "D", pic: "", counts: ["1.1K reactions", "140 comments"], step: "Comment 1 of 3", steps: 3, more: true },
    { who: other.author.name, followers: "18K followers", face: `${s.base}/icon.svg`, pic: `${s.base}/wallpapers/dawn.webp`, counts: ["412 reactions", "57 comments"], step: "", steps: 0, more: false },
  ]);
  assert.deepEqual(seen.words, { cut: true, open: { all: true, more: false } });
  assert.deepEqual(seen.acts, ["Draft my comment", "Claude", "Skip"]);
  assert.deepEqual(seen.take, { now: "your take in a few words (optional)", next: ["Draft my comment", "Claude", "My take", "Skip"] });
  assert.deepEqual(seen.how, ["Your agent drafts it (now)", "You copy it", "You paste it on LinkedIn"]);
  // No receipts yet: the card says what that means, and one press opens the box to write them in.
  assert.equal(seen.receipts, "No receipts yet, so comments stay general. Add receipts");
  assert.equal(seen.receiptsOpen, true);
  assert.equal(seen.setup, true);
  // 1,500 views against 1,000 the 30 days before; 12 comments both times.
  assert.deepEqual(seen.numbers, ["1.5K views +50%", "12 comments"]);
});

test("Setup holds your receipts, people, topics, your LinkedIn and the stream; Done goes back to the quest", async () => {
  const seen = await look(
    `await linkedin();
     await until(() => q("#deck .li-setup-key"));
     q("#deck .li-setup-key").click();
     await until(() => q("#deck .li-setup"));
     const rows = all("#deck .li-setting-name h3").map(text);
     const voice = { at: text(q("#deck .li-voice-now span")) };
     button("Change", q("#deck .li-voice-now")).click();
     await until(() => q('#deck [data-focus="li-voice"]'));
     const words = q('#deck [data-focus="li-voice"]');
     voice.starts = words.value.slice(0, 22);
     words.value = "short and blunt.";
     words.dispatchEvent(new Event("input", { bubbles: true }));
     button("Save", q("#deck .li-setup")).click();
     await until(() => text(q("#deck .li-voice-now span")) === "Your own words");
     voice.kept = text(q("#deck .li-voice-now span"));
     button("Add receipts", q("#deck .li-setup")).click();
     await until(() => q('#deck [data-focus="li-receipts"]'));
     const receipts = q('#deck [data-focus="li-receipts"]');
     receipts.value = "Cut first replies from 4 hours to 9 minutes with one agent.\\n\\nRan GTM for a seed startup to its first 40 customers.";
     receipts.dispatchEvent(new Event("input", { bubbles: true }));
     button("Save", q("#deck .li-setup")).click();
     await until(() => all("#deck .li-setting-now span").some((node) => text(node) === "2 receipts"));
     button("Add people", q("#deck .li-setup")).click();
     await until(() => q('#deck [data-focus="li-people"]'));
     const people = q('#deck [data-focus="li-people"]');
     people.value = "linkedin.com/in/cto-one\\nhttps://www.linkedin.com/in/vp-two/";
     people.dispatchEvent(new Event("input", { bubbles: true }));
     button("Save", q("#deck .li-setup")).click();
     await until(() => all("#deck .li-setting-now span").some((node) => text(node) === "2 people"));
     // Your people are read as soon as they are saved.
     await until(() => /posts?$/.test(text(q("#deck .li-people-now .li-found"))));
     const topics = all("#deck .li-topic").map(text);
     const field = q('#deck [data-focus="li-search"]');
     field.value = "gtm engineering";
     field.dispatchEvent(new Event("input", { bubbles: true }));
     button("Add", q("#deck .li-setup .li-tries").closest("form")).click();
     // A topic is read as soon as it is added, and says what it found.
     await until(() => all("#deck .li-topic").some((node) => text(node) === "gtm engineering 4 posts"));
     const added = all("#deck .li-topic").map(text);
     all("#deck .li-topic").find((node) => text(node).startsWith("gtm engineering")).click();
     await until(() => all("#deck .li-topic").length === 1);
     q("#deck .li-setup .li-stream").click();
     await until(() => q("#menu .menu-item"));
     const menu = { title: text(q("#menu .menu-title")), items: all("#menu .menu-item .menu-label").map(text) };
     all("#menu .menu-item").find((node) => text(q(".menu-label", node)) === "Turn on, up to 100 requests a day").click();
     await until(() => q("#deck .li-stream.is-on"));
     button("Done", q("#deck .li-setup")).click();
     await until(() => q("#deck .li-quest"));
     window.__seen = { rows, voice, topics, added, menu, back: Boolean(card()) };`,
  );
  assert.deepEqual(seen.rows, ["Your voice", "Your receipts", "Your people", "Your topics", "Your LinkedIn", "The stream"]);
  assert.deepEqual(seen.voice, { at: "Starter, from your notes", starts: "Write in plain, lowerc", kept: "Your own words" });
  assert.deepEqual((await s.get("/api/socials-voice")).body, { voice: "short and blunt.", starter: false });
  assert.deepEqual(seen.topics, ["ai agents 4 posts"]);
  assert.deepEqual(seen.added, ["ai agents 4 posts", "gtm engineering 4 posts"]);
  assert.equal(sc.calls.filter((call) => call.path === "/v1/linkedin/search/posts" && call.query.query === "gtm engineering").length, 1);
  for (const one of ["cto-one", "vp-two"]) assert.ok(sc.calls.some((call) => call.path === "/v1/linkedin/profile" && call.query.url.includes(`/in/${one}`)), `${one} was read when saved`);
  // While it is off, each limit says it switches the stream on: picking one does both.
  assert.deepEqual(seen.menu, { title: "Reads your topics and your people every hour, 08:00 to 20:00.", items: ["Turn on, up to 100 requests a day", "Turn on, up to 300 requests a day", "Turn on, up to 600 requests a day"] });
  assert.equal(seen.back, true);
  assert.deepEqual((await s.get("/api/socials-receipts")).body.receipts, ["Cut first replies from 4 hours to 9 minutes with one agent.", "Ran GTM for a seed startup to its first 40 customers."]);
  const deck = (await s.get("/api/feeds")).body;
  assert.deepEqual([deck.stream.on, deck.stream.cap], [true, 100]);
  const theirs = deck.columns.find((one) => one.kind === "linkedin-people");
  assert.deepEqual(theirs.people, ["cto-one", "vp-two"]);
  // The stream off and your people away again, so nothing comes in by itself during the checks after this one.
  assert.equal((await s.post("/api/feeds-stream", { on: false })).body.stream.on, false);
  assert.equal((await s.post(`/api/feeds-columns/${theirs.id}/remove`, {})).status, 200);
});

test("Draft my comment brings three kinds; Copy and open LinkedIn copies the one in the field and the next card comes in; Skip passes one over, and your post comes into focus", async () => {
  const seen = await look(
    `Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (words) => { window.__copied = words; } } });
     window.open = (address) => { window.__opened = address; return null; };
     await linkedin();
     await until(() => card() && button("Draft my comment", card()));
     const steps = { before: how(card()), receipts: Boolean(q(".li-no-receipts", card())) };
     const take = q(".li-take", card());
     take.value = "the handoffs are the slow part";
     take.dispatchEvent(new Event("input", { bubbles: true }));
     button("Draft my comment", card()).click();
     await until(() => q(".li-comment", card()), 9000);
     steps.drafted = how(card());
     const kinds = all(".li-kind", card()).map((node) => text(node) + (node.getAttribute("aria-pressed") === "true" ? " (on)" : ""));
     const drafted = { words: q(".li-comment", card()).value, by: text(q(".li-by", card())) };
     button("Question", card()).click();
     await until(() => q(".li-comment", card()).value === ${JSON.stringify(KINDS.question)});
     const field = q(".li-comment", card());
     field.value = "Changed by me. " + field.value;
     field.dispatchEvent(new Event("input", { bubbles: true }));
     button("Copy and open LinkedIn", card()).click();
     await until(() => text(q(".li-focus-step", card())) === "Comment 2 of 3");
     const after = { copied: window.__copied, opened: window.__opened, quest: quest(), who: text(q(".li-item-who b", card())) };
     button("Skip", card()).click();
     await until(() => q("#deck .li-focus.is-post"));
     const post = { note: text(q(".li-note", card())), words: text(q(".li-words", card())), checks: all(".li-check", card()).map((node) => [node.classList.contains("is-warn") ? "fix" : "ok", text(node)]) };
     button("Open to post", card()).click();
     await until(() => !q("#post").hidden && q("#post-feed .li-card"));
     window.__seen = { steps, kinds, drafted, after, post, editor: { words: q("#post-input").value, card: text(q("#post-feed .li-words")) } };`,
    16000,
  );
  assert.deepEqual(seen.steps, { before: ["Your agent drafts it (now)", "You copy it", "You paste it on LinkedIn"], receipts: false, drafted: ["Your agent drafts it (done)", "You copy it (now)", "You paste it on LinkedIn"] });
  assert.deepEqual(seen.kinds, ["Add (on)", "Push back", "Question"]);
  assert.deepEqual(seen.drafted, { words: KINDS.add, by: "by Claude" });
  // What Claude was asked: your voice (the words kept in Setup's check), and your own take on the post.
  const told = s.prompts(path.join(s.dir, "claude.jsonl")).map((blocks) => blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n")).at(-1);
  assert.ok(told.includes("How I write and what I think. Follow this before anything else:\nshort and blunt."));
  assert.ok(told.includes("My own take on this post. Write every comment from it, in my voice:\nthe handoffs are the slow part"));
  assert.deepEqual(seen.after, { copied: `Changed by me. ${KINDS.question}`, opened: busiest.url, quest: { name: "Comment on 3 posts, then post yours", count: "1 of 4 done", streak: "Start a streak today", pips: ["Comment (done)", "Comment (now)", "Comment", "Post"] }, who: other.author.name });
  assert.equal(seen.post.note, "Nothing from the last 16 hours is left to comment on. The stream brings new posts. Find new posts");
  // On a phone the feed shows the first three lines: the rest is under "…see more".
  assert.equal(seen.post.words, "Most AI agent demos are theatre. Here is how I tell a real one from a staged one in ten minutes: …see more");
  assert.deepEqual(seen.post.checks, [
    ["ok", "Your first line shows in full before “…see more”."],
    ["fix", "A link in the words: LinkedIn is said to show those to fewer people. Put it in the first comment."],
  ]);
  assert.deepEqual(seen.editor, { words: LONG, card: seen.post.words });
  const { comments } = (await s.get("/api/socials-writers")).body;
  assert.deepEqual(comments.map((one) => [one.key, one.by]), [[busiest.url, "claude"]]);
});

test("Board is one press away and stays picked when the page is loaded again", async () => {
  const first = await look(`await linkedin(); button("Board").click(); await until(() => q("#deck .li-board")); window.__seen = { columns: all("#deck .li-board > *").map((node) => node.getAttribute("aria-label")) };`);
  assert.deepEqual(first.columns, ["To post", "Searches", "Your posts"]);
  const after = await watchPage(`${s.base}/`, {
    first: flow(`all("#side-tabs [role=tab]")[3].click(); await until(() => q("#net-tabs .net-tab")); if (front() !== "linkedin") q('#net-tabs [data-net="linkedin"]').click(); await until(() => q("#deck .li-today") || q("#deck .li-board")); if (!q("#deck .li-board")) { button("Board").click(); await until(() => q("#deck .li-board")); } await wait(300); location.reload();`),
    open: 6000,
    read: `({ how: performance.getEntriesByType("navigation")[0]?.type || "", front: document.querySelector('#net-tabs [aria-selected="true"]')?.dataset.net || "", view: document.querySelector('#deck .li-view[aria-selected="true"]')?.textContent || "", board: Boolean(document.querySelector("#deck .li-board")) })`,
    dir: s.dir,
  });
  assert.deepEqual(after, { how: "reload", front: "linkedin", view: "Board", board: true });
});

test("three comments and a post today: Quest complete, with how many days in a row", async () => {
  // The quest only counts a confirmed publication today. A scheduled post for tomorrow cannot satisfy it.
  zernio.control.steps=0;
  const post = (await s.post("/api/socials-posts", { project: "general", text: "For today.", to: [LINKEDIN], for: "linkedin" })).body;
  assert.equal((await s.post("/api/socials-posts/"+post.id+"/send",{expectedVersion:post.version})).status,200);
  for(let n=0;n<80;n++){
    if((await s.get("/api/socials")).body.posts.find(p=>p.id===post.id)?.targets[0]?.state==="published")break;
    await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.equal((await s.get("/api/socials")).body.posts.find(p=>p.id===post.id)?.targets[0]?.state,"published");
  const after = await watchPage(s.base+"/?tab=socials&project=general", {
    // Three comments done today, and two days of three before it: your picks as the page keeps them.
    first: flow(`const day = (ago) => { const d = new Date(); d.setDate(d.getDate() - ago); return d.toLocaleDateString("en-CA"); };
      const was = JSON.parse(localStorage.getItem("abracadabra.prefs") || "{}");
      const done = { "https://example.com/1": "One", "https://example.com/2": "Two", "https://example.com/3": "Three" };
      localStorage.setItem("abracadabra.prefs", JSON.stringify({ ...was, tab: "socials", socials: { ...(was.socials || {}), net: "linkedin", linkedin: "today", linkedinDay: { day: day(0), done, skip: {} }, linkedinDays: { [day(2)]: 3, [day(1)]: 3, [day(0)]: 3 } } }));
      location.reload();`),
    open: 7000,
    read: `({ title: document.querySelector("#deck .li-done-title")?.textContent || "", days: document.querySelector("#deck .li-done-days")?.textContent || "", count: document.querySelector("#deck .li-quest-count")?.textContent || "", streak: (document.querySelector("#deck .li-streak")?.textContent || "").trim() })`,
    dir: s.dir,
  });
  assert.deepEqual(after, { title: "Quest complete", days: "3 days in a row", count: "4 of 4 done", streak: "3 days in a row" });
});

test("a topic and your LinkedIn that were never read are read once, as soon as LinkedIn shows", async () => {
  // Added before this page knew to read them: saved, but never read.
  const topic = (await s.post("/api/feeds-columns", { kind: "linkedin-search", query: "never read" })).body.column;
  const mine = (await s.post("/api/feeds-columns", { kind: "linkedin-profile", query: "linkedin.com/in/yourname" })).body.column;
  assert.deepEqual([topic.at, mine.at], ["", ""]);
  const seen = await look(
    `await linkedin();
     await until(() => q("#deck .li-foot"), 9000);
     await wait(1500);
     window.__seen = { foot: text(q("#deck .li-foot span")) };`,
    13000,
  );
  assert.equal(seen.foot, "Your last post");
  const deck = (await s.get("/api/feeds")).body;
  const read = (id) => deck.columns.find((one) => one.id === id);
  assert.ok(read(topic.id).at && read(mine.id).at, "both were read");
  // Once each: a redraw does not read them again.
  assert.equal(sc.calls.filter((call) => call.path === "/v1/linkedin/search/posts" && call.query.query === "never read").length, 1);
  assert.equal(sc.calls.filter((call) => call.path === "/v1/linkedin/profile" && call.query.url.includes("/in/yourname")).length, 1);
  for (const column of [topic, mine]) assert.equal((await s.post(`/api/feeds-columns/${column.id}/remove`, {})).status, 200);
});

test("your people, changed in Setup, are read again: a new list is a new feed", async () => {
  // Saved before, never read: the page reads it first, then the list changes under it.
  const theirs = (await s.post("/api/feeds-columns", { kind: "linkedin-people", people: "linkedin.com/in/first-one" })).body.column;
  const seen = await look(
    `await linkedin();
     q("#deck .li-setup-key").click();
     await until(() => q("#deck .li-setup"));
     await until(() => /posts?$/.test(text(q("#deck .li-people-now .li-found"))), 9000);
     button("Change", q("#deck .li-people-now")).click();
     await until(() => q('#deck [data-focus="li-people"]'));
     const field = q('#deck [data-focus="li-people"]');
     field.value = "linkedin.com/in/second-one";
     field.dispatchEvent(new Event("input", { bubbles: true }));
     button("Save", q("#deck .li-setup")).click();
     await until(() => all("#deck .li-setting-now span").some((node) => text(node) === "1 person") && /posts?$/.test(text(q("#deck .li-people-now .li-found"))), 9000);
     window.__seen = { found: text(q("#deck .li-people-now .li-found")) };`,
    16000,
  );
  assert.match(seen.found, /posts?$/);
  assert.ok(sc.calls.some((call) => call.path === "/v1/linkedin/profile" && call.query.url.includes("/in/second-one")), "the new list was read");
  const now = (await s.get("/api/feeds")).body.columns.find((one) => one.id === theirs.id);
  assert.deepEqual(now.people, ["second-one"]);
  assert.ok(now.at, "read since the change");
  assert.equal((await s.post(`/api/feeds-columns/${theirs.id}/remove`, {})).status, 200);
});


test("the timeline shows eight posts at first; Show more posts brings the next ones", async () => {
  // Nine more posts on the topic: eleven in all.
  for (let n = 1; n <= 9; n++) POSTS.push({ url: `https://www.linkedin.com/posts/writer-${n}_post-activity-74500000000000000${10 + n}-Zz${n}`, description: `Post number ${n} about agents in real teams.`, ago: 60 + n, author: { name: `Writer ${n}`, url: `https://www.linkedin.com/in/writer-${n}`, image: "", followers: 100 * n }, likeCount: 10 * n, commentCount: n, comments: [] });
  const topic = (await s.get("/api/feeds")).body.columns.find((one) => one.kind === "linkedin-search" && one.query === "ai agents");
  assert.equal((await s.post(`/api/feeds-columns/${topic.id}/refresh`)).status, 200);
  // A day with nothing done yet and nothing commented on before: your picks as the page keeps them.
  await watchPage(`${s.base}/`, {
    first: flow(`const was = JSON.parse(localStorage.getItem("abracadabra.prefs") || "{}");
      localStorage.setItem("abracadabra.prefs", JSON.stringify({ ...was, tab: "socials", socials: { ...(was.socials || {}), net: "linkedin", linkedin: "today", linkedinDay: null, linkedinDone: {} } }));
      location.reload();`),
    open: 3000,
    read: `({ ok: true })`,
    dir: s.dir,
  });
  const seen = await look(
    `await linkedin();
     await until(() => q("#deck .li-timeline .li-focus"));
     const cards = () => all("#deck .li-timeline .li-focus");
     const first = { cards: cards().length, who: cards().slice(0, 3).map((node) => text(q(".li-item-who b", node))), more: text(q("#deck .li-more-posts")) };
     q("#deck .li-more-posts").click();
     await until(() => cards().length > 8);
     window.__seen = { first, after: { cards: cards().length, last: text(q(".li-item-who b", cards().at(-1))), more: Boolean(q("#deck .li-more-posts")) } };`,
  );
  // The most talked about first: 140, 57, then Writer 9 with 9 comments.
  assert.deepEqual(seen.first, { cards: 8, who: [busiest.author.name, other.author.name, "Writer 9"], more: "Show more posts" });
  assert.deepEqual(seen.after, { cards: 11, last: "Writer 1", more: false });
});

test("Find new posts reads your topics now, from the timeline and from the line that says nothing is left", async () => {
  const asked = () => sc.calls.filter((call) => call.path === "/v1/linkedin/search/posts" && call.query.query === "ai agents").length;
  const before = asked();
  const seen = await look(
    `await linkedin();
     await until(() => q("#deck .li-timeline .li-find"));
     const key = q("#deck .li-timeline .li-find");
     const first = { words: text(key), title: key.getAttribute("title") };
     key.click();
     // While it reads the key says so and cannot be pressed twice; then it is back.
     await until(() => !q("#deck .li-timeline .li-find") || q("#deck .li-timeline .li-find").disabled || window.__read, 3000).catch(() => {});
     await until(() => q("#deck .li-timeline .li-find") && !q("#deck .li-timeline .li-find").disabled && text(q("#deck .li-timeline .li-find")) === "Find new posts", 9000);
     window.__seen = { first, cards: all("#deck .li-timeline .li-focus").length };`,
    14000,
  );
  assert.deepEqual(seen.first, { words: "Find new posts", title: "Reads your topics and your people now: up to 1 request" });
  assert.equal(asked(), before + 1, "the topic was read once more");
  assert.equal(seen.cards, 8);
});


test("the key that names who writes lists your agents; a pick on a post that has a comment writes it anew, and stays", async () => {
  const seen = await look(
    `await linkedin();
     await until(() => q("#deck .li-timeline .li-writer"));
     q("#deck .li-timeline .li-writer").click();
     await until(() => q("#menu .menu-item"));
     const menu = { title: text(q("#menu .menu-title")), items: all("#menu .menu-item .menu-label").map(text) };
     all("#menu .menu-item").find((node) => text(q(".menu-label", node)) === "Codex").click();
     await until(() => text(q("#deck .li-timeline .li-writer span")) === "Codex");
     // A post that has a comment (Claude's, from the checks before) is written anew by the one picked. One that
     // has none waits for Draft my comment.
     if (button("Draft my comment", card())) button("Draft my comment", card()).click();
     await until(() => q(".li-comment", card())?.value === "codex wrote this one, in small letters and without a turn.", 9000);
     window.__seen = { menu, words: q(".li-comment", card()).value, by: text(q(".li-by", card())), key: text(q(".li-writer span", card())) };`,
    16000,
  );
  assert.deepEqual(seen.menu, { title: "Who writes your comments", items: ["Claude", "Codex"] });
  assert.deepEqual([seen.words, seen.by, seen.key], ["codex wrote this one, in small letters and without a turn.", "by Codex", "Codex"]);
});
