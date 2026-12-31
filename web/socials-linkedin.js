// The LinkedIn desk of the Socials tab: what the LinkedIn tab shows in place of the board every network has
// (web/socials.js draws it). LinkedIn is where the people who could hire you read, so the desk is one short routine
// for the day, not a dashboard:
// - Today (what the tab opens on) is a quest for the day: comment on three posts, then post yours. A bar on top
//   says how far you are and how many days in a row you did your three. Under it runs the timeline: the posts by
//   your people and from your topics (your people's first, then the most talked about), each the way LinkedIn
//   shows a post: the writer's face, name and followers, when, the words with "more", its picture, its numbers.
//   The first one is the quest's next step. One of your agents drafts your comment, in three kinds to pick from
//   (web/socials-writers.js); you change it, Copy and open LinkedIn copies it and opens the post there, and the
//   post leaves the timeline. Skip passes one over.
//   Your post: your newest draft as LinkedIn's feed shows it (cut where "…see more" comes), with what to fix.
//   The end: "Quest complete", with the streak. Under it: how your last post did against your usual.
//   The quest says in its own words what to do and why, and each card shows how a comment gets made (your agent
//   drafts it, you copy it, you paste it on LinkedIn): nothing has to be known beforehand.
//   Setup, one press away, holds what the quest runs on: your receipts, your people, your topics, your LinkedIn
//   and the stream (switched on, your topics and people are read by themselves every hour in your hours, under a
//   limit of requests a day: server/feeds.mjs). What you add there is read at once, and says what it found.
//   Your numbers for the last 30 days stand in the head.
// - Board: all drafts and what is scheduled, your searches, and all your posts, as columns.
import { STREAMED, countWords } from "/feeds-rules.js";
import { hasLink, linkedinFold } from "/socials-rules.js";

/** The stream's limits for a day, in requests, to pick from. */
const CAPS = [100, 300, 600];
/** "13:00" on this Mac's clock. */
const HOUR = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

/** Searches to start with, one press each: what you write about. */
const TRY = ["forward deployed engineer", "GTM engineer", "AI agents"];
/** How many posts to comment on in a day. */
const A_DAY = 3;
/** How many posts the timeline shows at first, and how many more with each Show more posts. */
const SHOWN = 8;
/** How old a post may be to be worth a comment, in hours: after that the talk under it has moved on. */
const FRESH_HOURS = 16;
/** What the desk reads: your topics, your people, your LinkedIn. */
const READS = ["linkedin-search", "linkedin-people", "linkedin-profile"];
/** How a comment gets made, step by step: the card marks where you are. The last one happens on LinkedIn. */
const HOW = ["Your agent drafts it", "You copy it", "You paste it on LinkedIn"];
/** The kinds of comment an agent writes (server/prompts.mjs), by their name on the switch, and what each is. */
const KIND_WORDS = { add: "Add", pushback: "Push back", question: "Question", story: "From my work", receipt: "Receipt", step: "Missing step", comment: "Comment" };
const KIND_TITLES = {
  add: "You agree, and add one thing the post does not say",
  pushback: "Where you see it differently, said plainly",
  question: "One real question to the writer",
  story: "Ties the post to one of your receipts: something true from your work",
  receipt: "Built on one of your receipts: something true from your work",
  step: "The step the post leaves out",
};

/** "+38%", "−12%", "": a number against the one before it. */
function moved(now, before) {
  if (!before) return "";
  const percent = Math.round(((now - before) / before) * 100);
  return percent ? `${percent > 0 ? "+" : "−"}${Math.abs(percent)}%` : "";
}

/** Today as a day: "2026-12-08", on this Mac's clock. */
const today = () => new Date().toLocaleDateString("en-CA");
const DAY = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

/**
 * `kit`: el, cls, icon, api, copyText (the page's own helpers), feeds (the feed columns: web/socials-feeds.js),
 * writers (web/socials-writers.js), prefs and savePrefs, redraw() (draw the board again), flash(words, fade),
 * connect(network), when(iso) ("2 h ago"), at(iso) ("tomorrow, 09:00"), nameOf(agent), edit(post) (open a draft in
 * the editor), newPost().
 */
export function createLinkedinDesk({ el, cls, icon, api, copyText, openMenu, feeds, writers, prefs, savePrefs, redraw, flash, connect, when, at, nameOf, edit, newPost }) {
  // Since when a post counts as new: the time you looked at Today before this page was opened. Set once.
  let since = null;
  // Your numbers as the server last said them. `reading`: they are being read now.
  const score = { said: null, reading: false, asked: false };
  // What is typed, kept over a redraw: your LinkedIn address, a search, the comments you changed (by address and
  // kind), and your receipts while they are open to change. `kinds`: the kind of comment picked, by address.
  // `open`: the posts whose words are open ("more"). `shown`: how many posts the timeline shows. `takes`: your own
  // take on a post, by its address, and `takeOpen`: the posts whose field for it is open. `voice`: your voice while
  // it is open to change.
  const typed = { address: "", search: "", comments: new Map(), receipts: null, people: null, kinds: new Map(), setup: false, open: new Set(), shown: SHOWN, takes: new Map(), takeOpen: new Set(), voice: null };
  const reading = new Set(); // what is being read: "searches", "mine"

  /** Read your numbers: once when the desk shows, and again on Refresh (`fresh`). */
  async function load(fresh = false,account = score.account || "") {
    if (score.account!==account) Object.assign(score,{account,reading:false,asked:false,said:null});
    if (score.reading || (score.asked && !fresh)) return;
    Object.assign(score, { reading: true, asked: true });
    redraw();
    try {
      const params=new URLSearchParams();
      if(account)params.set("account",account);
      if(fresh)params.set("fresh","1");
      const result=await api("/api/socials-linkedin?"+params);
      if (account!==score.account) return;
      score.said=result;
    } catch (err) {
      if (account!==score.account) return;
      score.said = { problem: "other", words: err.message, now: null, before: null };
    }
    score.reading = false;
    redraw();
  }

  const view = () => (prefs.socials.linkedin === "board" ? "board" : "today");
  const show = (to) => {
    prefs.socials.linkedin = to;
    savePrefs();
    redraw();
  };

  // ---------------------------------------------------------------- the head: Today or Board, and your numbers
  function head() {
    const on = view();
    return el(
      "header",
      { class: "li-head" },
      el(
        "div",
        { class: "li-views", role: "tablist", "aria-label": "LinkedIn" },
        ["today", "board"].map((one) => el("button", { type: "button", role: "tab", class: "li-view", "aria-selected": String(one === on), onclick: () => show(one) }, one === "today" ? "Today" : "Board")),
      ),
      on === "today" ? el("span", { class: "li-date", text: DAY.format(new Date()) }) : null,
      streamKey(),
      // On Today your numbers stand under the card; on the board, here.
      on === "today" ? null : numbers(),
      on === "today" ? el("button", { type: "button", class: "btn post-act li-setup-key", "aria-pressed": String(Boolean(typed.setup)), title: "Your receipts, people, topics and the stream", onclick: () => ((typed.setup = !typed.setup), redraw()) }, "Setup") : null,
    );
  }

  // ---------------------------------------------------------------- the stream
  /** The stream's key in the head: off, or live with when it reads next. Its list switches it and sets the limit. */
  function streamKey() {
    const now = feeds.stream();
    if (!now) return null;
    const words = now.on ? `Live · next ${now.next ? HOUR.format(new Date(now.next)) : "soon"}` : "Stream off";
    return el(
      "button",
      { type: "button", class: cls("btn li-stream", now.on && "is-on"), "aria-haspopup": "menu", title: now.on ? `${now.used} of ${now.cap} requests used today` : "Read your searches and your people by themselves", onclick: (event) => streamMenu(event.currentTarget) },
      el("i", { class: "li-stream-dot", "aria-hidden": "true" }),
      words,
    );
  }

  function streamMenu(anchor) {
    const now = feeds.stream();
    const hours = `${String(now.from).padStart(2, "0")}:00 to ${String(now.to).padStart(2, "0")}:00`;
    // Off: each limit is a way to switch it on, and says so (a limit picked alone left it off, and nothing came).
    if (!now.on)
      return openMenu(anchor, [
        { title: `Reads your topics and your people every hour, ${hours}.` },
        ...CAPS.map((cap) => ({ label: `Turn on, up to ${cap} requests a day`, hint: cap === CAPS[0] ? "The first read is within a minute" : "", run: () => void feeds.setStream({ on: true, cap }) })),
      ]);
    openMenu(anchor, [
      { title: `Reads every hour, ${hours}. ${now.used} of ${now.cap} requests used today.` },
      { label: "Turn the stream off", hint: "Nothing is read by itself", run: () => void feeds.setStream({ on: false }) },
      "-",
      { title: "Requests a day at the most" },
      ...CAPS.map((cap) => ({ label: `${cap} requests`, on: now.cap === cap, run: () => void feeds.setStream({ cap }) })),
    ]);
  }

  /** Your numbers in one line: views and comments in the last 30 days, each against the 30 days before. */
  function numbers() {
    const said = score.said;
    const again = el("button", { type: "button", class: "icon-btn li-again", "aria-label": "Read your numbers again", title: said?.at ? `Read ${when(said.at)}. Press to read them again.` : "Read your numbers again", disabled: score.reading ? "" : null, onclick: () => void load(true) }, icon("again", 13));
    // No key, or no LinkedIn account: the step for it stands in the desk. Nothing to say here.
    if (said && ["key", "account"].includes(said.problem)) return null;
    if (!said) return el("p", { class: "li-numbers is-reading", "aria-busy": "true" }, el("span", { text: "Reading your numbers" }));
    if (said.problem)
      return el(
        "p",
        { class: "li-numbers is-wrong", title: said.words },
        el("span", { text: said.problem === "reconnect" ? "LinkedIn has not shared your numbers yet" : said.problem === "plan" ? "Your numbers need the posting service's analytics" : said.words }),
        said.problem === "reconnect" ? el("button", { type: "button", class: "link-btn", onclick: () => void connect("linkedin") }, "Connect again") : again,
      );
    const part = (key, word) => {
      if (!Number.isFinite(said.now[key])) return el("span",{class:"li-number",text:"— "+word,title:"Not reported"});
      const change = Number.isFinite(said.before[key]) ? moved(said.now[key], said.before[key]) : "";
      return el("span", { class: "li-number" }, el("b", { text: countWords(said.now[key]) }), ` ${word}`, change ? [" ", el("small", { class: cls("li-move", change.startsWith("+") && "is-up"), text: change, title: "Against the 30 days before" })] : null);
    };
    return el("p", { class: "li-numbers", title: "LinkedIn's numbers for every post you wrote, sent from here or not" }, el("span", { class: "li-numbers-when", text: "Account · Last 30 days" }), part("views", "views"), part("comments", "comments"), again);
  }

  // ---------------------------------------------------------------- a post the way LinkedIn's feed shows it
  /**
   * The post as LinkedIn's feed shows it: your name, the words cut where "…see more" comes on a phone or a
   * computer, and the first picture. `screen` is the one you picked last; the switch on the card changes it.
   */
  function postCard({ text, name, picture, big = false }) {
    const screen = prefs.socials.screen === "computer" ? "computer" : "phone";
    const fold = linkedinFold(text, screen);
    const set = (to) => {
      prefs.socials.screen = to;
      savePrefs();
      redraw();
    };
    return el(
      "div",
      { class: cls("li-card", `is-${screen}`, big && "is-big") },
      el(
        "div",
        { class: "li-card-top" },
        el("span", { class: "li-face", "aria-hidden": "true", text: (name || "?").trim().slice(0, 1).toUpperCase() }),
        el("p", { class: "li-who" }, el("b", { text: name || "You" }), el("small", { text: "Now" })),
        el("span", { class: "li-screens", role: "group", "aria-label": "Seen on" }, ["phone", "computer"].map((one) => el("button", { type: "button", class: "li-screen", "aria-pressed": String(one === screen), onclick: () => set(one) }, one === "phone" ? "Phone" : "Computer"))),
      ),
      text.trim() ? el("p", { class: "li-words" }, fold.shown, fold.cut ? [" ", el("span", { class: "li-more", text: "…see more" })] : null) : el("p", { class: "li-words is-none", text: "Your words show here as the feed shows them." }),
      picture ? el("img", { class: "li-pic", src: picture, alt: "" }) : null,
    );
  }

  /** What to fix before it goes out: the first line cut by "…see more", a link in the words. */
  function checks(text) {
    const words = String(text || "").trim();
    if (!words) return [];
    const screen = prefs.socials.screen === "computer" ? "computer" : "phone";
    const fold = linkedinFold(words, screen);
    const first = words.split("\n")[0].trim();
    const said = [];
    if (fold.cut && !fold.shown.includes(first)) said.push({ ok: false, words: `Your first line is cut by “…see more” on a ${screen}. Make it shorter.` });
    else if (fold.cut) said.push({ ok: true, words: "Your first line shows in full before “…see more”." });
    if (hasLink(words)) said.push({ ok: false, words: "A link in the words: LinkedIn is said to show those to fewer people. Put it in the first comment." });
    return said;
  }

  const checkList = (list) => (list.length ? el("ul", { class: "li-checks" }, list.map((one) => el("li", { class: cls("li-check", !one.ok && "is-warn") }, icon(one.ok ? "check" : "info", 13), el("span", { text: one.words })))) : null);

  // ---------------------------------------------------------------- where the posts come from, and what you did
  const searches = () => feeds.list("linkedin").filter((column) => column.kind === "linkedin-search");
  const streamed = () => feeds.list("linkedin").filter((column) => STREAMED.includes(column.kind));
  const people = () => feeds.list("linkedin").find((column) => column.kind === "linkedin-people") || null;
  const mineColumn = () => feeds.list("linkedin").find((column) => column.kind === "linkedin-profile") || null;

  // What was asked to be read on this page: each feed once as it stands (what it looks for is part of its name
  // here), so a read that went wrong is not tried again and again, and a feed that was changed is read anew.
  const tried = new Set();
  const feedKey = (column) => [column.id, column.query, (column.people || []).join(","), column.posted || ""].join("|");
  /**
   * On Today, your topics, your people and your LinkedIn are read once as soon as they are here: just added or
   * changed in Setup, or added before and never read. (Added and left unread, they brought nothing, and nothing said
   * why.) After that the stream reads them, or a press does. The board reads nothing by itself, as every network's.
   */
  function readNew() {
    for (const column of feeds.list("linkedin")) {
      const key = feedKey(column);
      if (!READS.includes(column.kind) || column.at || column.error || column.reading || feeds.reading(column.id) || tried.has(key)) continue;
      tried.add(key);
      // After this draw: a read draws the desk again.
      queueMicrotask(() => void feeds.read(column.id));
    }
  }

  /** What reading a topic, your people or your LinkedIn found: "reading", "10 posts", "could not read" (why: its title). */
  function found(column) {
    if (!column) return null;
    if (column.reading || feeds.reading(column.id)) return el("small", { class: "li-found is-reading", text: "reading" });
    const wrong = feeds.wrongOf(column.id);
    if (wrong) return el("small", { class: "li-found is-wrong", title: wrong, text: "could not read" });
    if (!column.at) return null;
    const count = column.items.length;
    return el("small", { class: "li-found", text: `${count} ${count === 1 ? "post" : "posts"}` });
  }

  /** What you did with a post today: `done` (commented) or `skip`, kept for the day. */
  function marks() {
    const kept = prefs.socials.linkedinDay;
    if (kept?.day === today()) return kept;
    prefs.socials.linkedinDay = { day: today(), done: {}, skip: {} };
    return prefs.socials.linkedinDay;
  }
  /** Posts you commented on, on any day: they are not offered again. */
  const ever = () => (prefs.socials.linkedinDone ||= {});
  /** How many comments you did on each day, kept on this Mac for the streak: { "2026-12-08": 3 }. */
  const history = () => (prefs.socials.linkedinDays ||= {});

  function mark(item, as) {
    const day = marks();
    if (as === "done") {
      day.done[item.url] = item.author.name || "";
      ever()[item.url] = today();
      // Kept short: the last 300 are enough to not offer a post twice.
      const urls = Object.keys(ever());
      for (const url of urls.slice(0, Math.max(0, urls.length - 300))) delete ever()[url];
    } else if (as === "skip") day.skip[item.url] = true;
    else {
      delete day.done[item.url];
      delete day.skip[item.url];
      delete ever()[item.url];
    }
    history()[today()] = Object.keys(day.done).length;
    const days = Object.keys(history()).sort();
    for (const old of days.slice(0, Math.max(0, days.length - 60))) delete history()[old];
    savePrefs();
    redraw();
  }

  /** Days in a row with your three comments, up to today (or up to yesterday, while today's are not done yet). */
  function streak() {
    const days = history();
    const day = new Date();
    if ((days[today()] || 0) < A_DAY) day.setDate(day.getDate() - 1);
    let count = 0;
    while ((days[day.toLocaleDateString("en-CA")] || 0) >= A_DAY) {
      count += 1;
      day.setDate(day.getDate() - 1);
    }
    return count;
  }

  /**
   * The posts worth a comment now, once each: only those of the last FRESH_HOURS hours, and from your topics only
   * those that have a comment already (a post nobody talks under brings no readers; an old one has had its day).
   * Your people's first, newest first; then the most talked about.
   */
  function candidates() {
    const seen = new Map();
    const fresh = (item) => Date.now() - Date.parse(item.at || 0) < FRESH_HOURS * 3_600_000;
    for (const column of streamed()) for (const item of column.items) if (item.url && !seen.has(item.url) && fresh(item) && (item.person || item.stats.replies >= 1)) seen.set(item.url, { item, column });
    const theirs = (one) => Boolean(one.item.person);
    return [...seen.values()].sort((a, b) => Number(theirs(b)) - Number(theirs(a)) || (theirs(a) && theirs(b) ? (b.item.at || "").localeCompare(a.item.at || "") : 0) || (b.item.stats.replies || 0) - (a.item.stats.replies || 0));
  }

  /** Read your searches and your people now, one after the other. */
  async function findPosts() {
    reading.add("searches");
    redraw();
    for (const column of streamed()) await feeds.read(column.id);
    reading.delete("searches");
    redraw();
  }

  async function startSearch(query) {
    const words = String(query || "").trim();
    if (!words) return;
    const column = await feeds.addColumn("linkedin-search", words);
    if (column) typed.search = "";
    redraw();
  }

  const forget = (url) => {
    for (const key of [...typed.comments.keys()]) if (key.startsWith(`${url}|`)) typed.comments.delete(key);
    typed.kinds.delete(url);
  };

  const still = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  /** Copy the comment, open the post on LinkedIn, and count it done: the card goes, and the next one comes in. */
  async function copyAndOpen(item, text, button) {
    await copyText(text, button, "Copied");
    window.open(item.url, "_blank", "noopener");
    flash("Copied. Paste it under the post on LinkedIn.", true);
    const card = button.closest(".li-focus");
    card?.classList.add("is-leaving");
    setTimeout(() => mark(item, "done"), card && !still() ? 220 : 0);
  }

  // ---------------------------------------------------------------- setup: receipts, people, topics, your LinkedIn
  /** Your voice: whose words it is (the starter from your notes, or your own), or the box to change it. */
  function voiceNode() {
    const mine = writers.voice();
    if (typed.voice !== null) {
      const keep = async (words) => {
        if (await writers.saveVoice(words)) {
          typed.voice = null;
          redraw();
        }
      };
      return el(
        "form",
        { class: "li-box", autocomplete: "off", onsubmit: (event) => (event.preventDefault(), void keep(typed.voice)) },
        el("textarea", { class: "li-comment li-box-field li-voice-field", rows: "16", "aria-label": "How you write and what you think", spellcheck: "false", "data-focus": "li-voice", oninput: (event) => (typed.voice = event.currentTarget.value) }, typed.voice),
        el(
          "p",
          { class: "li-acts" },
          el("button", { type: "submit", class: "btn btn-you" }, "Save"),
          el("button", { type: "button", class: "btn post-act", onclick: () => ((typed.voice = null), redraw()) }, "Cancel"),
          mine.starter ? null : el("button", { type: "button", class: "link-btn", title: "Your own words go, and the starter from your notes is back", onclick: () => void keep("") }, "Back to the starter"),
        ),
      );
    }
    const open = () => {
      typed.voice = mine.words;
      redraw();
      document.querySelector('#deck [data-focus="li-voice"]')?.focus();
    };
    return el("p", { class: "li-setting-now li-voice-now" }, el("span", { text: mine.starter ? "Starter, from your notes" : "Your own words" }), el("button", { type: "button", class: "btn post-act", onclick: open }, "Change"));
  }

  /** Your receipts: a line, or the box to write them in while it is open. */
  function receiptsNode() {
    const mine = writers.receipts();
    if (typed.receipts !== null) {
      const save = async (event) => {
        event.preventDefault();
        if (await writers.saveReceipts(typed.receipts)) {
          typed.receipts = null;
          redraw();
        }
      };
      return el(
        "form",
        { class: "li-box", autocomplete: "off", onsubmit: (event) => void save(event) },
        el("textarea", { class: "li-comment li-box-field", rows: "6", "aria-label": "Your receipts, one a line", placeholder: "Cut onboarding from 3 days to 4 hours with one agent.\nRan GTM for a seed startup to its first 40 customers.", "data-focus": "li-receipts", oninput: (event) => (typed.receipts = event.currentTarget.value) }, typed.receipts),
        el("p", { class: "li-acts" }, el("button", { type: "submit", class: "btn btn-you" }, "Save"), el("button", { type: "button", class: "btn post-act", onclick: () => ((typed.receipts = null), redraw()) }, "Cancel")),
      );
    }
    return el("p", { class: "li-setting-now" }, el("span", { text: mine.length ? `${mine.length} ${mine.length === 1 ? "receipt" : "receipts"}${writers.receiptsStarter() ? ", a starter from your notes" : ""}` : "None yet" }), el("button", { type: "button", class: "btn post-act", onclick: openReceipts }, mine.length ? "Change" : "Add receipts"));
  }

  /** Setup, with the box for your receipts open and ready to type in. */
  function openReceipts() {
    typed.setup = true;
    typed.receipts = writers.receipts().join("\n");
    redraw();
    document.querySelector('#deck [data-focus="li-receipts"]')?.focus();
  }

  /** Your people: a line, or the box to write their addresses in while it is open. */
  function peopleNode() {
    const theirs = people();
    const count = theirs?.people?.length || 0;
    if (typed.people !== null) {
      const save = async (event) => {
        event.preventDefault();
        const done = theirs ? await feeds.changeColumn(theirs.id, { people: typed.people }) : await feeds.addColumn("linkedin-people", "", { people: typed.people });
        if (done) {
          typed.people = null;
          redraw();
        }
      };
      return el(
        "form",
        { class: "li-box", autocomplete: "off", onsubmit: (event) => void save(event) },
        el("textarea", { class: "li-comment li-box-field", rows: "6", "aria-label": "Your people's LinkedIn addresses, one a line", placeholder: "linkedin.com/in/name\nlinkedin.com/in/another-name", spellcheck: "false", "data-focus": "li-people", oninput: (event) => (typed.people = event.currentTarget.value) }, typed.people),
        el("p", { class: "li-acts" }, el("button", { type: "submit", class: "btn btn-you" }, "Save"), el("button", { type: "button", class: "btn post-act", onclick: () => ((typed.people = null), redraw()) }, "Cancel"), el("span", { class: "li-note", text: "About 1 request a person each read." })),
      );
    }
    const open = () => {
      typed.people = (theirs?.people || []).map((one) => `linkedin.com/in/${one}`).join("\n");
      redraw();
      document.querySelector('#deck [data-focus="li-people"]')?.focus();
    };
    return el("p", { class: "li-setting-now li-people-now" }, el("span", { text: count ? `${count} ${count === 1 ? "person" : "people"}` : "None yet" }), " ", found(theirs), el("button", { type: "button", class: "btn post-act", onclick: open }, count ? "Change" : "Add people"));
  }

  /** Your topics: a key for each search (a press takes it away), a few to start with, and a field for your own. */
  function topicsNode() {
    const all = searches();
    return el(
      "form",
      { class: "li-box is-quiet", autocomplete: "off", onsubmit: (event) => (event.preventDefault(), void startSearch(typed.search)) },
      el(
        "p",
        { class: "li-tries" },
        all.map((column) => el("button", { type: "button", class: "btn post-act li-topic", title: "Take this topic away", onclick: () => void feeds.removeColumn(column.id) }, column.query, " ", found(column), icon("x", 10))),
        all.length ? null : TRY.map((query) => el("button", { type: "button", class: "btn post-act", onclick: () => void startSearch(query) }, icon("plus", 10), query)),
      ),
      el("p", { class: "li-line" }, el("input", { class: "setup-field", type: "text", placeholder: "Another topic", value: typed.search, "aria-label": "A topic to look for on LinkedIn", "data-focus": "li-search", oninput: (event) => (typed.search = event.currentTarget.value) }), el("button", { type: "submit", class: "btn post-act" }, "Add")),
    );
  }

  async function addAddress(event) {
    event.preventDefault();
    const column = await feeds.addColumn("linkedin-profile", typed.address);
    if (column) typed.address = "";
    redraw();
  }

  /** Your LinkedIn: where it is, to see how your posts do. */
  function addressNode() {
    const mine = mineColumn();
    if (mine) {
      const busy = feeds.reading(mine.id);
      return el("p", { class: "li-setting-now" }, el("span", { text: `in/${mine.query}` }), " ", found(mine), el("button", { type: "button", class: "btn post-act", disabled: busy ? "" : null, title: "Reads your profile: up to 9 requests", onclick: () => void feeds.read(mine.id) }, busy ? "Reading" : mine.at ? "Read again" : "Read your posts"));
    }
    return el(
      "form",
      { class: "li-line", autocomplete: "off", onsubmit: (event) => void addAddress(event) },
      el("input", { class: "setup-field", type: "text", placeholder: "linkedin.com/in/yourname", value: typed.address, "aria-label": "Your LinkedIn address", spellcheck: "false", required: "", "data-focus": "li-address", oninput: (event) => (typed.address = event.currentTarget.value) }),
      el("button", { type: "submit", class: "btn post-act" }, "Add"),
    );
  }

  /** Setup: what the quest runs on, each with one line of why, in one place out of the way of the day. */
  function setupNode() {
    const row = (name, why, node) => el("div", { class: "li-setting" }, el("div", { class: "li-setting-name" }, el("h3", { text: name }), el("p", { text: why })), node);
    const now = feeds.stream();
    return el(
      "section",
      { class: "li-setup", "aria-label": "Setup" },
      el("div", { class: "li-setup-head" }, el("h2", { text: "Setup" }), el("button", { type: "button", class: "btn btn-you", onclick: () => ((typed.setup = false), redraw()) }, "Done")),
      row("Your voice", "How you write and what you think. Every comment is written from this.", voiceNode()),
      row("Your receipts", "True numbers and stories from your work. Your agents build comments on these, and never make one up.", receiptsNode()),
      row("Your people", "The people whose followers you want to reach. Their new posts come first.", peopleNode()),
      row("Your topics", "Searches on LinkedIn for posts worth a comment.", topicsNode()),
      row("Your LinkedIn", "To show how your last post did.", addressNode()),
      now ? row("The stream", `Reads your topics and your people by itself, every hour from ${now.from}:00 to ${now.to}:00.`, el("p", { class: "li-setting-now" }, streamKey())) : null,
    );
  }

  // ---------------------------------------------------------------- today's quest
  /** A drawn flame, for the streak. */
  const flame = () => el("span", { class: "li-flame", "aria-hidden": "true", html: '<svg viewBox="0 0 24 24" width="100%" height="100%"><path fill="currentColor" d="M12.6 2.2c.5 3.1-.9 4.9-2.5 6.7C8.4 10.8 6.8 12.6 6.8 15.4a5.2 5.2 0 0 0 10.4 0c0-2.2-.9-3.9-2.1-5.4.1 1.6-.5 2.8-1.6 3.4.3-3.9-.4-7.9-.9-11.2Z"/></svg>' });

  /** Where today's quest stands: three comments, then your post. `posted`: a post went to LinkedIn from here today. */
  function questOf(posted) {
    const comments = Math.min(A_DAY, Object.keys(marks().done).length);
    const steps = [...Array.from({ length: A_DAY }, (_, at) => ({ kind: "comment", done: at < comments })), { kind: "post", done: posted }];
    return { steps, comments, posted, done: steps.filter((one) => one.done).length, all: steps.every((one) => one.done) };
  }

  function questBar(quest) {
    const days = streak();
    const now = quest.steps.findIndex((one) => !one.done);
    return el(
      "section",
      { class: cls("li-quest", quest.all && "is-done"), "aria-label": "Today's quest" },
      el(
        "div",
        { class: "li-quest-top" },
        el("h2", { class: "li-quest-name", text: `Comment on ${A_DAY} posts, then post yours` }),
        el("span", { class: "li-quest-count", text: `${quest.done} of ${quest.steps.length} done` }),
        el("span", { class: cls("li-streak", days > 0 && "is-on"), title: "Days in a row with your three comments" }, flame(), el("span", { text: days ? `${days} ${days === 1 ? "day" : "days"} in a row` : "Start a streak today" })),
      ),
      el("p", { class: "li-quest-why", text: "People who read these posts see your comment, then find your post." }),
      el("ol", { class: "li-pips" }, quest.steps.map((one, at) => el("li", { class: cls("li-pip", one.done && "is-done", at === now && "is-now") }, el("i", { class: "li-pip-mark", "aria-hidden": "true" }, one.done ? icon("check", 11) : null), el("span", { text: one.kind === "post" ? "Post" : "Comment" })))),
    );
  }

  // The cards that were drawn before: one that was not there yet comes in from below. Not at the first draw of
  // Today, where the whole timeline is new.
  const drawn = { keys: new Set(), once: false };
  const entering = (key) => {
    const fresh = !drawn.keys.has(key);
    drawn.keys.add(key);
    return fresh && drawn.once;
  };
  const focusCard = (key, more, ...inside) => el("article", { class: cls("li-focus", more, entering(key) && "is-entering"), "data-focus-key": key }, ...inside);

  /** "1 comment", "1.1K reactions": a number with its word. */
  const counted = (n, one, many) => `${countWords(n)} ${n === 1 ? one : many}`;
  /** The writer's face: their picture, or their first letter when there is none or it does not come. */
  const letterOf = (author) => el("span", { class: "li-face is-writer", "aria-hidden": "true", text: (author.name || "?").trim().slice(0, 1).toUpperCase() });
  const faceOf = (author) => (author.avatar ? el("img", { class: "li-face-pic", src: author.avatar, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: (event) => event.currentTarget.replaceWith(letterOf(author)) }) : letterOf(author));

  /**
   * A post in the timeline, the way LinkedIn shows one: the writer's face, name and how many follow them, when and
   * from which topic, the words (cut, "more" opens them), its picture, its reactions and comments; then your
   * comment. `now`: it is the quest's next step (`number` of three): it says so, and shows how a comment gets made.
   */
  function postNode({ item, column }, { now = false, number = 1 } = {}) {
    const comment = writers.commentOf(item.url);
    const asked = writers.commentAsked(item.url);
    const writing = asked && asked.state !== "failed";
    // The kinds to pick from (one plain comment has none to pick), and the one in the field.
    const options = comment?.options?.length ? comment.options : comment ? [{ kind: "comment", text: comment.text }] : [];
    const option = options.find((one) => one.kind === typed.kinds.get(item.url)) || options[0] || null;
    const key = `${item.url}|${option?.kind || ""}`;
    const text = typed.comments.get(key) ?? option?.text ?? "";
    const pick = (kind) => {
      typed.kinds.set(item.url, kind);
      redraw();
    };
    const grow = (field) => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight + 2}px`;
    };
    const skip = el("button", { type: "button", class: "link-btn li-skip", onclick: () => mark(item, "skip") }, "Skip");
    // Ask for it, written from your own take when you gave one.
    const draft = () => writers.askComment(column, item, { take: typed.takes.get(item.url) || "" });
    const anew = () => (forget(item.url), draft());
    // Who writes, with its model: a press lists your agents. On a post that has a comment, a pick writes it anew.
    const who = writers.commentWriter();
    const writerKey = (again) =>
      el(
        "button",
        { type: "button", class: "btn post-act li-writer", "aria-haspopup": "menu", title: "Who writes your comments, and with which model. Press to pick another.", onclick: (event) => writers.commentWritersMenu(event.currentTarget, again ? anew : undefined) },
        el("span", { text: who?.name || "No writer" }),
        who?.modelLabel ? el("small", { text: who.modelLabel }) : null,
        icon("down", 10),
      );
    // Your own take, in a few words: on the quest's next post the field stands open; on the others a key opens it.
    const takeOpen = now || typed.takeOpen.has(item.url) || Boolean(typed.takes.get(item.url));
    const takeField = () =>
      el("input", {
        class: "setup-field li-take",
        type: "text",
        placeholder: "your take in a few words (optional)",
        value: typed.takes.get(item.url) || "",
        "aria-label": "Your own take on this post",
        "data-focus": `take:${item.url}`,
        oninput: (event) => typed.takes.set(item.url, event.currentTarget.value),
        onkeydown: (event) => event.key === "Enter" && (event.preventDefault(), draft()),
      });
    let body;
    if (writing) body = el("p", { class: "li-writing" }, el("i", { class: "post-dots", "aria-hidden": "true" }, el("i"), el("i"), el("i")), el("span", { text: `${nameOf(asked.agent)} is writing your comment` }), el("button", { type: "button", class: "link-btn li-skip", onclick: () => void writers.stop(asked) }, "Stop"));
    else if (comment)
      body = [
        options.length > 1 ? el("p", { class: "li-kinds", role: "group", "aria-label": "Which comment" }, options.map((one) => el("button", { type: "button", class: "li-kind", "aria-pressed": String(one.kind === option.kind), title: KIND_TITLES[one.kind] || "", onclick: () => pick(one.kind) }, KIND_WORDS[one.kind] || one.kind))) : null,
        el("textarea", { class: "li-comment", rows: "3", "aria-label": `Your comment on ${item.author.name || "this post"}`, spellcheck: "true", "data-focus": `comment:${key}`, oninput: (event) => (typed.comments.set(key, event.currentTarget.value), grow(event.currentTarget)) }, text),
        el(
          "p",
          { class: "li-acts" },
          el("button", { type: "button", class: "btn btn-you li-big", onclick: (event) => void copyAndOpen(item, typed.comments.get(key) ?? option.text, event.currentTarget) }, icon("copy", 13), el("span", { class: "lbl", text: "Copy and open LinkedIn" })),
          el("button", { type: "button", class: "btn post-act", title: "New comments on it, by the writer on the key beside it", onclick: anew }, "Another"),
          writerKey(true),
          skip,
          el("span", { class: "li-note li-by", text: `by ${nameOf(comment.by)}` }),
        ),
        option?.tells?.length ? el("p", { class: "li-note is-warn li-tells", text: `May still sound generated: ${option.tells.join(", ")}. Change it, or press Another.` }) : null,
      ];
    else
      body = [
        asked?.state === "failed" ? el("p", { class: "li-note is-wrong", text: asked.error }) : null,
        takeOpen ? takeField() : null,
        el(
          "p",
          { class: "li-acts" },
          el("button", { type: "button", class: cls("btn li-big", now ? "btn-you" : "post-act"), onclick: draft }, icon("edit", 13), asked?.state === "failed" ? "Ask again" : "Draft my comment"),
          writerKey(false),
          takeOpen ? null : el("button", { type: "button", class: "link-btn li-take-key", title: "Say what you think in a few words: the comment is written from it", onclick: () => (typed.takeOpen.add(item.url), redraw(), document.querySelector(`#deck [data-focus="take:${CSS.escape(item.url)}"]`)?.focus()) }, "My take"),
          skip,
        ),
        now && !writers.receipts().length ? el("p", { class: "li-note li-no-receipts" }, "No receipts yet, so comments stay general. ", el("button", { type: "button", class: "link-btn", onclick: openReceipts }, "Add receipts")) : null,
      ];
    // Where you are in making this comment: drafting (while there is none yet), then copying. Pasting is on LinkedIn.
    const stage = comment && !writing ? 2 : 1;
    // The steps show on the quest's next post, and on any post you are working on.
    const working = now || Boolean(comment) || Boolean(asked);
    const tags = [
      now ? el("span", { class: "li-focus-step", text: `Comment ${number} of ${A_DAY}` }) : null,
      item.seen && since !== null && item.seen > since ? el("span", { class: "li-new", text: "New" }) : null,
      item.person ? el("span", { class: "li-yours", text: "Your people" }) : null,
    ].filter(Boolean);
    // The words as the feed cuts them, or whole ("more"): a long post is more than four lines.
    const long = item.text.length > 280 || item.text.split("\n").length > 4;
    const open = typed.open.has(item.url);
    const counts = [Number.isFinite(item.stats.likes) ? counted(item.stats.likes, "reaction", "reactions") : "", Number.isFinite(item.stats.replies) ? counted(item.stats.replies, "comment", "comments") : ""].filter(Boolean);
    return focusCard(
      item.url,
      cls("li-post", now && "is-now"),
      tags.length ? el("p", { class: "li-focus-top" }, tags) : null,
      el(
        "div",
        { class: "li-item-who" },
        faceOf(item.author),
        el(
          "div",
          { class: "li-item-id" },
          el("b", { text: item.author.name || "Someone" }),
          el(
            "p",
            { class: "li-item-meta" },
            Number.isFinite(item.author.followers) ? el("span", { class: "li-item-followers", text: counted(item.author.followers, "follower", "followers") }) : null,
            item.at ? el("span", { class: "li-item-when", text: when(item.at) }) : null,
            !item.person && column.query ? el("span", { class: "li-source", text: `from “${column.query}”` }) : null,
          ),
        ),
        el("a", { class: "link-btn li-open", href: item.url, target: "_blank", rel: "noopener", title: "The whole post, on LinkedIn" }, "Read on LinkedIn"),
      ),
      el("p", { class: cls("li-focus-words", open && "is-open"), text: open ? item.text : item.text.replace(/\s*\n\s*/g, " ") }),
      long && !open ? el("button", { type: "button", class: "link-btn li-more-words", title: "The whole post, here", onclick: () => (typed.open.add(item.url), redraw()) }, "more") : null,
      item.media?.[0]?.url ? el("img", { class: "li-post-pic", src: item.media[0].url, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: (event) => event.currentTarget.remove() }) : null,
      counts.length ? el("p", { class: "li-post-counts" }, counts.map((words) => el("span", { text: words }))) : null,
      body,
      working ? el("ol", { class: "li-how", "aria-label": "How your comment gets made" }, HOW.map((words, at) => el("li", { class: cls("li-how-step", at + 1 < stage && "is-done", at + 1 === stage && "is-now") }, words))) : null,
    );
  }

  /** Find new posts: your topics and your people are read now (the stream does it every hour by itself). */
  const findKey = (cost, busy) =>
    el("button", { type: "button", class: "link-btn li-find", disabled: busy ? "" : null, title: `Reads your topics and your people now: up to ${cost} ${cost === 1 ? "request" : "requests"}`, onclick: () => void findPosts() }, busy ? "Finding posts" : "Find new posts");

  /**
   * The timeline: the posts to comment on, as a feed, `typed.shown` of them at first (Show more posts brings the
   * next ones). While comments are left today, the first one is the quest's next step. Its first line says what it
   * holds, with Find new posts at its end.
   */
  function timelineNode(open, quest, cost, busy) {
    const some = open.slice(0, typed.shown);
    return el(
      "div",
      { class: "li-timeline", role: "feed", "aria-label": "Posts to comment on" },
      el("p", { class: "li-timeline-say" }, el("span", { text: `From the last ${FRESH_HOURS} hours, with comments` }), findKey(cost, busy)),
      some.map((one, at) => postNode(one, { now: at === 0 && quest.comments < A_DAY, number: quest.comments + 1 })),
      open.length > some.length ? el("button", { type: "button", class: "btn post-act li-more-posts", onclick: () => ((typed.shown += SHOWN), redraw()) }, "Show more posts") : null,
    );
  }

  /**
   * Your post, in focus: your newest draft as LinkedIn's feed shows it, or a start on one. `note`: why it comes now;
   * `find`: a key that stands after it (Find new posts).
   */
  function postFocus({ drafts, next, name, note = "", find = null }) {
    const draft = drafts[0] || null;
    const others = drafts.length - 1;
    // What your agents are writing for LinkedIn now stands first: who writes, about what.
    const asked = writers.cards("linkedin");
    return focusCard(
      draft ? `post:${draft.id}` : "post",
      "is-post",
      el("p", { class: "li-focus-top" }, el("span", { class: "li-focus-step", text: "Your post" }), others > 0 ? el("button", { type: "button", class: "link-btn li-more-drafts", onclick: () => show("board") }, `${others} more ${others === 1 ? "draft" : "drafts"}`) : null),
      note ? el("p", { class: "li-note" }, note, find ? [" ", find] : null) : null,
      asked.length ? el("div", { class: "li-asked" }, asked) : null,
      draft
        ? [
            draft.about ? el("div", { class: "li-made" }, writers.lines(draft)) : null,
            postCard({ text: draft.text, name, picture: "", big: true }),
            checkList(checks(draft.text)),
            el("p", { class: "li-acts" }, el("button", { type: "button", class: "btn btn-you li-big", onclick: () => edit(draft) }, "Open to post"), next ? el("span", { class: "li-note", text: `Next one goes out ${at(next.when)}` }) : null),
          ]
        : [el("p", { class: "li-focus-words", text: next ? "Your next post is scheduled. Write the one after it, or let that be today's." : "No draft yet. One short post is enough." }), el("p", { class: "li-acts" }, el("button", { type: "button", class: "btn btn-you li-big", onclick: () => newPost() }, icon("plus", 13), "Write today's post"))],
    );
  }

  /** The quest is done: the streak, and the day in a line. */
  function completeCard() {
    const days = streak();
    return focusCard(
      "done",
      "is-complete",
      el("div", { class: "li-done-badge" }, flame()),
      el("h2", { class: "li-done-title", text: "Quest complete" }),
      el("p", { class: "li-done-days", text: `${days} ${days === 1 ? "day" : "days"} in a row` }),
      el("p", { class: "li-done-words", text: "Three comments and your post. See you tomorrow." }),
    );
  }

  /** Before the first comment: what to be seen on, one press each. */
  const startCard = () =>
    focusCard(
      "start",
      "is-start",
      el("p", { class: "li-focus-top" }, el("span", { class: "li-focus-step", text: "Your first quest" })),
      el("h2", { class: "li-start-title", text: "Where do you want to be seen?" }),
      el("p", { class: "li-focus-words", text: "Pick a topic. Posts about it come in, and you comment where the people who could hire you read." }),
      el("p", { class: "li-tries" }, TRY.map((query) => el("button", { type: "button", class: "btn post-act", onclick: () => void startSearch(query) }, icon("plus", 10), query))),
      el("p", { class: "li-acts" }, el("button", { type: "button", class: "link-btn", onclick: () => ((typed.setup = true), redraw()) }, "Or add the people you follow")),
    );

  /** Your topics and people are there, but not read yet (or nothing new is left): one press reads them. */
  function findCard(words, cost, busy) {
    return focusCard(
      `find:${words}`,
      "is-start",
      el("p", { class: "li-focus-words", text: words }),
      el("p", { class: "li-acts" }, el("button", { type: "button", class: "btn btn-you li-big", disabled: busy ? "" : null, onclick: () => void findPosts() }, icon("again", 13), busy ? "Finding posts" : "Find posts"), el("span", { class: "li-note", text: `Up to ${cost} ${cost === 1 ? "request" : "requests"}` })),
    );
  }

  /**
   * What stands under the quest: the timeline of posts to comment on; once your three comments are done, your post
   * (then the finish) on top of it.
   */
  function focusNode({ drafts, next, name, quest }) {
    const day = marks();
    const all = streamed();
    const left = A_DAY - quest.comments;
    const busy = reading.has("searches") || all.some((column) => feeds.reading(column.id));
    const cost = all.reduce((sum, column) => sum + (column.price?.requests || 1), 0);
    const open = all.some((column) => column.at) ? candidates().filter(({ item }) => !day.done[item.url] && !day.skip[item.url] && !ever()[item.url]) : [];
    const timeline = open.length ? timelineNode(open, quest, cost, busy) : null;
    if (left > 0) {
      if (!all.length) return startCard();
      if (!all.some((column) => column.at)) return findCard("Your topics and your people have not been read yet.", cost, busy);
      if (timeline) return timeline;
      if (!quest.posted) return postFocus({ drafts, next, name, note: `Nothing from the last ${FRESH_HOURS} hours is left to comment on. The stream brings new posts.`, find: findKey(cost, busy) });
      return findCard(`Nothing from the last ${FRESH_HOURS} hours is left to comment on.`, cost, busy);
    }
    return [quest.posted ? completeCard() : postFocus({ drafts, next, name }), timeline];
  }

  /** Under the card: how your last post did, against your usual. */
  function lastLine() {
    const mine = mineColumn();
    const last = mine?.items[0];
    if (!last || !Number.isFinite(last.stats.replies)) return null;
    // Your usual: the middle of what your other posts got.
    const others = mine.items.slice(1).map((item) => item.stats.replies).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
    const usual = others.length ? others[Math.floor(others.length / 2)] : null;
    const got = last.stats.replies;
    const against = !usual ? "" : got >= usual * 1.5 ? `${Math.round((got / usual) * 10) / 10}× your usual` : got <= usual * 0.6 ? "under your usual" : "about your usual";
    return el(
      "p",
      { class: "li-foot" },
      el("span", { text: "Your last post" }),
      el("span", {}, el("b", { text: countWords(got) }), " comments"),
      against ? el("span", { class: cls("li-against", got >= (usual || 0) * 1.5 && "is-up"), text: against }) : null,
      el("button", { type: "button", class: "link-btn", onclick: () => show("board") }, "All your posts"),
    );
  }

  /** Fit the comment fields to their words: called once the desk is on the page. */
  function fitted(root) {
    for (const field of root.querySelectorAll(".li-comment")) {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight + 2}px`;
    }
  }

  /**
   * Today. `drafts`: your LinkedIn drafts, newest first. `next`: the next post that is scheduled. `name`: yours.
   * `posted`: a post went to LinkedIn from here today. `setup`: the one step that is missing (your key, Connect
   * LinkedIn), drawn by the tab: it stands in place of the quest.
   */
  function todayNode({ drafts, next, name, setup, posted = false }) {
    if (since === null) {
      since = prefs.socials.linkedinLook || "";
      prefs.socials.linkedinLook = new Date().toISOString();
      savePrefs();
    }
    readNew();
    if (setup) return el("div", { class: "li-today" }, head(), setup);
    if (typed.setup) return el("div", { class: "li-today" }, head(), setupNode());
    const quest = questOf(posted);
    const stopped = feeds.stream()?.on ? feeds.stream().stopped : "";
    const under = focusNode({ drafts, next, name, quest });
    drawn.once = true;
    return el("div", { class: "li-today" }, head(), questBar(quest), stopped ? el("p", { class: "li-note is-warn", role: "status", text: stopped }) : null, under, el("div", { class: "li-feet" }, lastLine(), numbers()));
  }

  // ---------------------------------------------------------------- the board
  /** Engage on the board: your searches, one in front, each with Comment. */
  function engageNode() {
    const all = streamed();
    const adding = feeds.adder("linkedin");
    const shown = all.find((column) => column.id === prefs.socials.feed.linkedin) || all[0] || null;
    const pick = (id) => {
      prefs.socials.feed.linkedin = id;
      savePrefs();
      redraw();
    };
    return el(
      "section",
      { class: "deck-ideas desk-engage", "data-part": "engage", "aria-label": "Searches" },
      el(
        "div",
        { class: "ideas-bar" },
        el("h2", { class: "ideas-name", text: "Searches" }),
        el("button", { type: "button", class: "btn ideas-add", id: "engage-add", "aria-haspopup": "menu", "aria-label": "Add a search", title: "A new search on LinkedIn", onclick: (event) => feeds.addMenu(event.currentTarget, "linkedin") }, icon("plus", 12)),
      ),
      all.length > 1
        ? el(
            "div",
            { class: "ideas-feeds", role: "group", "aria-label": "Your searches on LinkedIn" },
            all.map((column) => el("button", { type: "button", class: "btn ideas-feed", "data-feed-pick": column.id, "aria-pressed": String(!adding && column.id === shown?.id), onclick: () => pick(column.id) }, el("span", { text: column.title }))),
          )
        : null,
      adding || (shown ? feeds.node(shown.id, { comment: (anchor, column, item) => writers.askComment(column, item) }) : feeds.loaded() ? el("p", { class: "deck-none ideas-none", text: "No search yet. Press + to add one." }) : null),
    );
  }

  /** The post with the most comments, when there is one with any: it says so. */
  const bestOf = (items) => items.reduce((best, item) => ((item.stats.replies || 0) > (best?.stats.replies || 0) ? item : best), null)?.id || "";

  /** Your posts on the board: your own posts' feed, under its own name. `sent`: the cards of what went out from here. */
  function learnNode(sent) {
    const mine = feeds.list("linkedin").find((column) => column.kind === "linkedin-profile");
    if (mine) return feeds.node(mine.id, { title: "Your posts", list: "posted", lead: sent, best: bestOf(mine.items) });
    return el("section", { class: "deck-col", "data-list": "posted", "aria-label": "Your posts" }, el("h2", { class: "deck-head" }, "Your posts"), el("div", { class: "deck-list" }, sent, el("p", { class: "deck-none", text: "Add your LinkedIn address under Today to see how each post did." })));
  }

  /** The board: `write` is the tab's own Drafts column. */
  const boardNode = ({ write, sent }) => [head(), el("div", { class: "li-board" }, write, engageNode(), learnNode(sent))];

  /** The post in the editor as LinkedIn's feed shows it, with what to fix. */
  const foldNode = ({ text, name, picture }) => [el("span", { class: "edit-label", text: "How it shows in the feed" }), postCard({ text, name, picture }), checkList(checks(text))];

  return { load, view, todayNode, boardNode, foldNode, fitted };
}
