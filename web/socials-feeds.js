// The feed columns of the Socials deck: what the networks show, each feed in a column of its own.
//
// - A column is read when you press Refresh, and only then. The button says what one refresh costs.
// - A feed whose service has no key yet shows the one step for it, in the column itself.
// - What a column shows can be opened where it lives. Its Draft button asks for a post about it: written by one
//   of your agents, or by you (web/socials-writers.js).
// - A trend on X can be made a column of its own: a search for it.
// - Trends are those of a place: the whole world, or one country. It stands under the column's name as a button.
// - A search shows good posts, not just any: how many likes a post on X has at least, its language and the order
//   (on TikTok and LinkedIn: the order, and how old) stand under the column's name as a button with its choices.
// - Your bookmarks on X are a column too: what you saved yourself. X hands them only to an app you signed in
//   to, so the column shows the steps of a sign-in with X first: your app's Client ID, then X's own page in your
//   browser. The sign-in is the server's to keep (server/feeds.mjs); the page only starts it.
// - The tab shows one network at a time (web/socials.js): this file hands it that network's columns, the list
//   of what can be added there, the column that is being added, and the question what you write about (while no
//   column of that network looks for your own topics).
// - Your own account's column (your TikTok) is not an idea: the tab shows it as Posted, under its own name.
// What a column can be, and what a refresh costs, is in /feeds-rules.js. The server goes by the same file.
import { KINDS, LIKES, LINKEDIN_AGES, NETWORK_NAMES, PLACES, SOURCES, TIKTOK_AGES, TIKTOK_ORDERS, countWords, likesWords, pickOf, pickWords, placeOf, priceShort, priceWords, usdWords } from "/feeds-rules.js";

export { countWords };

/** "just now", "12 min ago", "3 h ago", "2 d ago". */
export function agoWords(iso, now = Date.now()) {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (!(minutes >= 0)) return "";
  return minutes < 1 ? "just now" : minutes < 60 ? `${minutes} min ago` : minutes < 60 * 24 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`;
}

const LIMITS = [1, 2, 5, 10];
/** The kinds by network: the list of + in a network's Ideas shows that network's. */
const BY_NETWORK = ["x", "tiktok", "instagram", "youtube", "linkedin"].map((network) => [network, Object.entries(KINDS).filter(([, kind]) => kind.network === network)]);

/** The networks the question about your topics offers a search on: the kind of column each makes. */
const TOPIC_ON = ["x-search", "tiktok-search", "linkedin-search"];

/**
 * `kit`: what the tab lends its columns: el, cls, icon, api, openMenu, copyText (the page's own helpers),
 * redraw() (draw the deck again), draft(anchor, column, item) (the list of a Draft button: a post about what a column shows),
 * flash(words), topicsOff() with putTopicsOff() (you put the question about your topics away, and that is
 * remembered), and added(column) (a column was added: the tab brings it to the front).
 */
export function createFeedColumns({ el, cls, icon, api, openMenu, copyText, redraw, draft, flash, topicsOff, putTopicsOff, added = () => {}, profileIssue = () => "" }) {
  const feeds = {
    loaded: false,
    sources: { x: { state: "key", spent: 0, limit: 1 }, scrapecreators: { state: "key", left: null }, "x-user": { state: "client", name: "", callback: "" } },
    columns: [],
    reading: new Set(),
    said: new Map(), // per column: why its last refresh was not even started (no key, the limit, ...)
    typed: {}, // per service: the key that is being typed
    wrong: {}, // per service: why the key was not taken
    saving: "",
    signing: false, // the browser was sent to X to sign in, and is not back yet
    adding: null, // { kind }: a column that still needs what to look for
    editing: "", // the column whose search is being changed
    stream: null, // LinkedIn's stream: { on, every, from, to, cap, used, at, next, stopped }
  };

  function take(said) {
    if (said.sources) feeds.sources = { ...feeds.sources, ...said.sources };
    if (said.stream) feeds.stream = said.stream;
    if (feeds.sources["x-user"].state !== "signin") feeds.signing = false;
    // A column of a kind this page does not know (a newer server has one) is passed over: the page that knows
    // it is the one that is loaded next.
    if (said.columns) feeds.columns = said.columns.filter((column) => KINDS[column.kind]);
    if (said.column && KINDS[said.column.kind]) {
      const at = feeds.columns.findIndex((column) => column.id === said.column.id);
      if (at >= 0) feeds.columns[at] = said.column;
      else if (!said.columns) feeds.columns.push(said.column);
    }
    feeds.loaded = true;
  }

  async function load() {
    try {
      take(await api("/api/feeds"));
    } catch (err) {
      flash(`Could not open the feeds. ${err.message}`);
    }
    redraw();
  }

  /** The server says a column was read or changed (also by another window). */
  function onEvent(said) {
    take(said);
    redraw();
  }

  /** Ask the server for a change. Gives what it said (a new column is in `column`), or false when it said no. */
  async function ask(address, body = {}) {
    try {
      const said = await api(address, body);
      take(said);
      flash("");
      return said || true;
    } catch (err) {
      flash(err.message);
      return false;
    } finally {
      redraw();
    }
  }

  async function refresh(column, more = false) {
    if (feeds.reading.has(column.id)) return;
    feeds.reading.add(column.id);
    feeds.said.delete(column.id);
    redraw();
    try {
      take(await api(`/api/feeds-columns/${column.id}/refresh`, { more }));
    } catch (err) {
      // A read that failed is written on the column by the server. One that was not started is said here.
      feeds.said.set(column.id, err.message);
      try {
        take(await api("/api/feeds"));
      } catch {
        // the next look at the deck will tell
      }
    } finally {
      feeds.reading.delete(column.id);
      redraw();
    }
  }

  async function saveKey(event, source) {
    event.preventDefault();
    const key = event.currentTarget.querySelector("input").value;
    Object.assign(feeds, { saving: source, typed: { ...feeds.typed, [source]: key }, wrong: { ...feeds.wrong, [source]: "" } });
    redraw();
    try {
      take(await api(`/api/feeds-keys/${source}`, { key }));
      feeds.typed[source] = "";
    } catch (err) {
      feeds.wrong[source] = err.message;
    } finally {
      feeds.saving = "";
      redraw();
    }
  }

  /** Keep your app's Client ID: it names the app the sign-in with X is for. */
  async function saveClient(event) {
    event.preventDefault();
    const client = event.currentTarget.querySelector("input").value;
    Object.assign(feeds, { saving: "x-user", typed: { ...feeds.typed, client }, wrong: { ...feeds.wrong, "x-user": "" } });
    redraw();
    try {
      take(await api("/api/x-signin/client", { client }));
      feeds.typed.client = "";
    } catch (err) {
      feeds.wrong["x-user"] = err.message;
    } finally {
      feeds.saving = "";
      redraw();
    }
  }

  /**
   * Sign in with X: the server says where the browser is to go, and your browser is sent there. X asks you on
   * its own page and sends the browser back to the server, which then tells this page who signed in.
   */
  async function signin() {
    Object.assign(feeds, { signing: true, wrong: { ...feeds.wrong, "x-user": "" } });
    redraw();
    try {
      const { url } = await api("/api/x-signin", {});
      window.open(url, "_blank", "noopener");
    } catch (err) {
      Object.assign(feeds, { signing: false, wrong: { ...feeds.wrong, "x-user": err.message } });
    }
    redraw();
  }

  // ---------------------------------------------------------------- what a column shows
  const face = (author) =>
    author.avatar
      ? el("img", { class: "feed-face", src: author.avatar, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: (event) => event.currentTarget.replaceWith(initials(author)) })
      : initials(author);
  const initials = (author) => el("span", { class: "feed-face is-letters", "aria-hidden": "true", text: (author.name || author.handle || "?").trim().slice(0, 1).toUpperCase() });
  const gone = (event) => event.currentTarget.remove(); // a picture the network no longer hands out

  /** A video. Without a cover (there was none, or the network no longer hands it out) it still reads as one. */
  function tile(item, column) {
    const by = item.author.handle ? `@${item.author.handle}` : item.author.name;
    // Your own videos say how each one did; anybody else's say who made it.
    const how = KINDS[column.kind]?.needs === "handle"
      ? [["likes", "likes"], ["replies", "replies"], ["shares", "shares"]].filter(([key]) => item.stats[key] !== undefined).map(([key, word]) => `${countWords(item.stats[key])} ${word}`).join(" · ")
      : [by, item.sound ? `♪ ${item.sound}` : ""].filter(Boolean).join(" · ");
    const bare = (event) => {
      event.currentTarget.closest(".feed-tile")?.classList.add("is-bare");
      event.currentTarget.remove();
    };
    return el(
      "article",
      { class: cls("feed-tile", !item.cover && "is-bare"), "data-item": item.id },
      item.cover ? el("img", { class: "feed-tile-pic", src: item.cover, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: bare }) : null,
      el("span", { class: "feed-tile-mark", "aria-hidden": "true" }, icon("play", 22)),
      el("a", { class: "feed-tile-open", href: item.url, target: "_blank", rel: "noopener", "aria-label": `Open it on ${NETWORK_NAMES[item.network]}`, title: `Open it on ${NETWORK_NAMES[item.network]}` }),
      item.stats.views !== undefined ? el("span", { class: "feed-tile-views" }, icon("play", 10), countWords(item.stats.views)) : null,
      el("button", { type: "button", class: "feed-tile-draft", "aria-haspopup": "menu", title: "A post about it: written by one of your agents, or by you", onclick: (event) => draft(event.currentTarget, column, item) }, "Draft"),
      // A video without words has none here either: who made it stands under it.
      item.text ? el("p", { class: "feed-tile-words", text: item.text }) : null,
      el("p", { class: "feed-tile-meta", text: how }),
    );
  }

  /**
   * A post. `more.comment(anchor, column, item)`: its key is Comment, a comment on it (the LinkedIn desk's Engage),
   * in place of Draft. `more.best`: the id of the post that stands out (most comments): it says so.
   */
  function post(item, column, more = {}) {
    // LinkedIn's own words for its numbers.
    const words = item.network === "linkedin" ? { replies: "comments", likes: "reactions" } : {};
    const numbers = [
      ["replies", "replies"],
      ["reposts", "reposts"],
      ["likes", "likes"],
      ["views", "views"],
    ].filter(([key]) => item.stats[key] !== undefined);
    // Your own posts say when, and how each one did: whose they are goes without saying.
    const own = KINDS[column.kind]?.needs === "handle";
    const act = more.comment
      ? el("button", { type: "button", class: "btn post-act feed-draft feed-comment", title: "A comment on it, written by one of your agents. You post it yourself, on LinkedIn.", onclick: (event) => more.comment(event.currentTarget, column, item) }, icon("edit", 12), "Comment")
      : el("button", { type: "button", class: "btn post-act feed-draft", "aria-haspopup": "menu", title: own ? "A new post from this one: written by one of your agents, or by you" : "A post about it: written by one of your agents, or by you", onclick: (event) => draft(event.currentTarget, column, item) }, icon("edit", 12), own ? "Reuse" : "Draft");
    return el(
      "article",
      { class: cls("post-card feed-post", own && "is-own", more.best === item.id && "is-best"), "data-item": item.id },
      own
        ? el("p", { class: "feed-post-head is-own" }, el("span", { class: "feed-handle", text: item.at ? agoWords(item.at) : "" }), more.best === item.id ? el("span", { class: "feed-best", text: "Most comments" }) : null)
        : el("p", { class: "feed-post-head" }, face(item.author), el("b", { text: item.author.name || item.author.handle || "Someone" }), el("span", { class: "feed-handle", text: [item.author.handle && item.author.name ? `@${item.author.handle}` : "", item.at ? agoWords(item.at) : ""].filter(Boolean).join(" · ") })),
      el("p", { class: "feed-post-words", text: item.text }),
      item.media?.[0] ? el("img", { class: "feed-post-pic", src: item.media[0].url, alt: "", loading: "lazy", referrerpolicy: "no-referrer", onerror: gone }) : null,
      numbers.length
        ? el("p", { class: cls("feed-counts", own && "is-own") }, numbers.map(([key, word]) => (own ? el("span", {}, el("b", { text: countWords(item.stats[key]) }), ` ${words[key] || word}`) : el("span", { text: `${countWords(item.stats[key])} ${words[key] || word}` }))))
        : own
          ? el("p", { class: "feed-counts is-own is-none", text: "Its numbers could not be read" })
          : null,
      el("p", { class: "feed-acts" }, act, el("a", { class: "btn post-act", href: item.url, target: "_blank", rel: "noopener" }, "Open")),
    );
  }

  const trend = (item, column) =>
    el(
      "li",
      { class: "feed-trend", "data-item": item.id },
      el("a", { class: "feed-trend-name", href: item.url, target: "_blank", rel: "noopener", title: "Open it on X" }, item.text),
      item.stats.posts ? el("span", { class: "feed-trend-count", text: `${countWords(item.stats.posts)} posts` }) : null,
      el("button", { type: "button", class: "icon-btn feed-trend-draft", "aria-label": `A post about ${item.text}`, "aria-haspopup": "menu", title: "A post about it, written by one of your agents", onclick: (event) => draft(event.currentTarget, column, item) }, icon("edit", 14)),
      el("button", { type: "button", class: "icon-btn feed-trend-add", "aria-label": `A feed that searches X for ${item.text}`, title: `A feed of its own that searches X for it. Reading it costs ${priceWords("x-search")}.`, onclick: () => void ask("/api/feeds-columns", { kind: "x-search", query: item.text }).then((said) => said?.column && (added(said.column), redraw())) }, icon("plus", 14)),
    );

  /** The one step a service needs: its key, pasted here. */
  function keyStep(sourceId, refused, columnId) {
    const source = SOURCES[sourceId];
    return el(
      "div",
      { class: "feed-key", "data-key": sourceId },
      el("b", { text: refused ? `${source.name} did not take the key that is here` : `Paste your ${source.what}` }),
      el("p", { text: source.about }),
      el("p", { class: "feed-key-how", text: source.how }),
      el(
        "form",
        { class: "feed-key-line", autocomplete: "off", onsubmit: (event) => void saveKey(event, sourceId) },
        el("input", { class: "setup-field feed-key-field", type: "password", placeholder: "Paste it here", "aria-label": `Your ${source.what}`, autocomplete: "off", spellcheck: "false", required: "", value: feeds.typed[sourceId] || "", "data-focus": `key:${sourceId}:${columnId}`, oninput: (event) => (feeds.typed[sourceId] = event.currentTarget.value) }),
        el("button", { type: "submit", class: "btn btn-you", disabled: feeds.saving === sourceId ? "" : null }, feeds.saving === sourceId ? "Checking" : "Save"),
      ),
      feeds.wrong[sourceId] ? el("p", { class: "feed-wrong", role: "alert", text: feeds.wrong[sourceId] }) : null,
      el("small", { class: "feed-key-note" }, `The key is kept in this Mac's Keychain and only ever goes to ${source.name}. `, el("a", { class: "link-btn", href: source.where, target: "_blank", rel: "noopener" }, `Open ${source.place}`)),
    );
  }

  /**
   * The steps a column of your own things needs: a sign-in with X. First your app's Client ID, with the one
   * setting it takes at X; then the sign-in itself, on X's own page in your browser.
   */
  function signinStep(source, columnId) {
    const wrong = feeds.wrong["x-user"] ? el("p", { class: "feed-wrong", role: "alert", text: feeds.wrong["x-user"] }) : null;
    if (source.state === "client")
      return el(
        "div",
        { class: "feed-key", "data-key": "x-user" },
        el("b", { text: "Sign in with X to see your bookmarks" }),
        el("p", { text: "X only hands your bookmarks to an app you signed in to. Set that up once, at X:" }),
        el(
          "ol",
          { class: "feed-steps" },
          el("li", { text: "Open your app's user authentication settings." }),
          el("li", { text: "Type of app: Native App. Permission: Read." }),
          // The address has to be at X letter for letter: it stands on a line of its own, and one press copies it.
          el("li", {}, "Callback address: ", el("button", { type: "button", class: "link-btn feed-copy", title: "Copy the address", onclick: (event) => void copyText(source.callback, event.currentTarget) }, "Copy"), el("code", { class: "feed-callback", text: source.callback })),
          el("li", { text: "Paste the app's Client ID here:" }),
        ),
        el(
          "form",
          { class: "feed-key-line", autocomplete: "off", onsubmit: (event) => void saveClient(event) },
          el("input", { class: "setup-field feed-key-field", type: "text", placeholder: "Client ID", "aria-label": "Your app's Client ID", autocomplete: "off", spellcheck: "false", required: "", value: feeds.typed.client || "", "data-focus": `client:${columnId}`, oninput: (event) => (feeds.typed.client = event.currentTarget.value) }),
          el("button", { type: "submit", class: "btn btn-you", disabled: feeds.saving === "x-user" ? "" : null }, "Save"),
        ),
        wrong,
        el("small", { class: "feed-key-note" }, "A Client ID is no secret: it only names your app. ", el("a", { class: "link-btn", href: "https://console.x.com/", target: "_blank", rel: "noopener" }, "Open X's developer console")),
      );
    return el(
      "div",
      { class: "feed-key", "data-key": "x-user" },
      el("b", { text: source.again ? "Your sign-in with X ran out" : "Sign in with X" }),
      el("p", { text: "Your browser opens X and asks whether this app may read your bookmarks. It can only read: it cannot post, like or follow." }),
      el("p", { class: "feed-key-line" }, el("button", { type: "button", class: "btn btn-you feed-signin", onclick: () => void signin() }, "Sign in with X")),
      feeds.signing ? el("p", { class: "feed-waiting", role: "status", text: "Waiting for X in your browser. Come back here when it says you are signed in." }) : null,
      wrong,
      el("small", { class: "feed-key-note" }, "The sign-in is kept in this Mac's Keychain and only ever goes to X. ", el("button", { type: "button", class: "link-btn feed-other", onclick: () => void ask("/api/x-signin/client", { client: "" }) }, "Use another Client ID")),
    );
  }

  function statusOf(column) {
    if (feeds.reading.has(column.id) || column.reading) return "Reading";
    return column.at ? `Read ${agoWords(column.at)}` : "Not read yet";
  }

  /**
   * A feed's own list. It moves among the feeds of its own network: that is the order of their keys in Ideas.
   * (What reading X may cost in a day stands in the head of X's Ideas, once, for all of X.)
   */
  function columnMenu(column, anchor) {
    const kind = KINDS[column.kind];
    const own = (one) => KINDS[one.kind].needs === "handle"; // your own account's feed is Posted, not an idea
    const peers = feeds.columns.filter((one) => one.network === column.network && own(one) === own(column));
    const at = peers.findIndex((one) => one.id === column.id);
    const move = (before) => void ask(`/api/feeds-columns/${column.id}`, { before });
    // To the right of the next one: in front of whatever stands after it in the whole list ("" for the end).
    const afterNext = () => feeds.columns[feeds.columns.findIndex((one) => one.id === peers[at + 1].id) + 1]?.id || "";
    openMenu(anchor, [
      { title: kind.name },
      kind.needs ? { label: kind.needs === "handle" ? "Change the handle" : "Change what it looks for", icon: "edit", run: () => ((feeds.editing = column.id), redraw()) } : null,
      at > 0 ? { label: "Move left", icon: "up", run: () => move(peers[at - 1].id) } : null,
      at < peers.length - 1 ? { label: "Move right", icon: "down", run: () => move(afterNext()) } : null,
      "-",
      // Your own things are read with a sign-in, not a key: the list says who is signed in, and signs out.
      kind.source === "x-user"
        ? feeds.sources["x-user"].state === "ready"
          ? { label: `Sign out of X (@${feeds.sources["x-user"].name})`, run: () => void ask("/api/x-signin/out") }
          : null
        : feeds.sources[kind.source].state !== "key"
          ? { label: `Forget the ${SOURCES[kind.source].what}`, run: () => void ask(`/api/feeds-keys/${kind.source}/forget`) }
          : null,
      { label: "Take this feed away", icon: "x", run: () => void ask(`/api/feeds-columns/${column.id}/remove`) },
    ].filter(Boolean));
  }

  /**
   * Where a column's trends are those of: the whole world (X only) or one country. The place stands under the
   * column's name as a button of its own, and this is its list. Another place is another feed: what the column
   * showed goes, and it is read again when you press Refresh.
   */
  function placeMenu(column, anchor) {
    const onX = column.kind === "x-trends";
    const places = PLACES.filter((place) => (onX ? place.woeid : place.region));
    const now = placeOf(column);
    openMenu(anchor, [{ title: onX ? "Trends of" : "Trending in" }, ...places.map((place) => ({ label: place.name, on: place.name === now, run: () => void ask(`/api/feeds-columns/${column.id}`, onX ? { woeid: place.woeid } : { region: place.region }) }))]);
  }

  /**
   * Which posts or videos a search column asks for. On X: how many likes a post has at least, its language,
   * replies, and the order. On TikTok and LinkedIn: the order, and how old. The words stand under the column's
   * name as a button of its own, and this is its list. Another choice is another feed: what the column showed
   * goes, and it is read again when you press Refresh.
   */
  function pickMenu(column, anchor) {
    const set = (fields) => void ask(`/api/feeds-columns/${column.id}`, fields);
    const one = (name, value, label) => ({ label, on: pickOf(column, name) === value, run: () => set({ [name]: value }) });
    const flip = (name, on, off, label) => ({ label, on: pickOf(column, name) === on, run: () => set({ [name]: pickOf(column, name) === on ? off : on }) });
    const capital = (words) => words.replace(/^./, (letter) => letter.toUpperCase());
    if (column.kind === "x-search") return openMenu(anchor, [{ title: "Which posts" }, ...LIKES.map((likes) => one("likes", likes, likesWords(likes))), "-", flip("lang", "en", "any", "English only"), flip("replies", "without", "with", "Without replies"), "-", one("sort", "relevancy", "Most relevant first"), one("sort", "recency", "Newest first")]);
    if (column.kind === "tiktok-search") return openMenu(anchor, [{ title: "Which videos" }, ...TIKTOK_ORDERS.map(([id, words]) => one("sort", id, `${words} first`)), { title: "Posted" }, ...TIKTOK_AGES.map(([id, words]) => one("posted", id, capital(words)))]);
    openMenu(anchor, [{ title: "Posted in" }, ...LINKEDIN_AGES.map(([id, words]) => one("posted", id, capital(words)))]);
  }

  /** What a column says while it shows nothing. A search on X with a bar of likes offers the next lower bar. */
  function nothing(column) {
    if (!column.at) return el("p", { class: "deck-empty", text: `Nothing is read until you press Refresh. One refresh costs ${priceWords(column.kind, column)}.` });
    const likes = column.kind === "x-search" ? pickOf(column, "likes") : 0;
    if (!likes) return el("p", { class: "deck-empty", text: "Nothing was found." });
    const lower = LIKES[LIKES.indexOf(likes) - 1];
    return el("p", { class: "deck-empty" }, `No post with ${likesWords(likes)} was found in the last 7 days. `, el("button", { type: "button", class: "link-btn feed-lower", title: "A lower bar. Nothing is read until you press Refresh.", onclick: () => void ask(`/api/feeds-columns/${column.id}`, { likes: lower }) }, `Try ${likesWords(lower).toLowerCase()}`));
  }

  /** The line that changes what a search column looks for. */
  /** What the field of a column asks for: "What to look for", "Your TikTok handle", or "Your LinkedIn address". */
  const askedWords = (kind) => (kind?.needs === "handle" ? `Your ${NETWORK_NAMES[kind.network]} ${kind.network === "linkedin" ? "address" : "handle"}` : "What to look for");

  function invalidProfile(form, kind, query) {
    if (kind !== "tiktok-profile") return false;
    const message = profileIssue(query);
    if (!message) return false;
    const input = form.querySelector("input");
    if (!input.hasAttribute("aria-invalid")) {
      const note = el("p", { class:"feed-key-note", role:"alert", text:message });
      form.after(note);
      input.setAttribute("aria-invalid", "true");
      input.addEventListener("input", () => {
        note.remove();
        input.removeAttribute("aria-invalid");
      }, {once:true});
    }
    input.focus();
    return true;
  }

  function searchLine(column) {
    const save = (event) => {
      event.preventDefault();
      const query = event.currentTarget.querySelector("input").value;
      if (invalidProfile(event.currentTarget, column.kind, query)) return;
      feeds.editing = "";
      delete feeds.typed[`edit:${column.id}`];
      void ask(`/api/feeds-columns/${column.id}`, { query });
    };
    return el("form", { class: "feed-line", autocomplete: "off", onsubmit: save }, el("input", { class: "setup-field", type: "text", value: feeds.typed[`edit:${column.id}`] ?? column.query, "aria-label": askedWords(KINDS[column.kind]), spellcheck: "false", required: "", "data-focus": `edit:${column.id}`, oninput: (event) => (feeds.typed[`edit:${column.id}`] = event.currentTarget.value) }), el("button", { type: "submit", class: "btn btn-you" }, "Save"), el("button", { type: "button", class: "btn", onclick: () => ((feeds.editing = ""), redraw()) }, "Cancel"));
  }

  /**
   * A column. `more.title`: another name on its head; `more.lead`: what stands on top of its list; `more.list`: the
   * list it is in the tab (your own account's column is "posted").
   */
  function columnNode(column, more = {}) {
    const kind = KINDS[column.kind];
    const source = feeds.sources[kind.source];
    const busy = feeds.reading.has(column.id) || column.reading;
    const wrong = column.error || feeds.said.get(column.id) || "";
    const needsKey = source.state !== "ready";
    const body = [];
    if (needsKey) body.push(kind.source === "x-user" ? signinStep(source, column.id) : keyStep(kind.source, source.state === "refused", column.id));
    else {
      if (wrong) body.push(el("p", { class: "feed-wrong", role: "alert", text: wrong }));
      // X was not asked for a filter, because it does not take it from this app. (Ads cannot be told apart here: no word about those.)
      if ((column.notAsked || []).some((name) => name !== "is:nullcast")) body.push(el("p", { class: "feed-key-note feed-not-asked", text: "X does not take every filter from this app. What does not pass is left out here, after it was read: every post X hands out is paid for." }));
      if (!column.items.length) body.push(nothing(column));
    }
    if (column.items.length) {
      body.push(...(kind.shows === "videos" ? [el("div", { class: "feed-tiles" }, column.items.map((item) => tile(item, column)))] : kind.shows === "trends" ? [el("ul", { class: "feed-trends" }, column.items.map((item) => trend(item, column)))] : column.items.map((item) => post(item, column, more))));
      if (column.more && !needsKey) body.push(el("button", { type: "button", class: "btn feed-next", disabled: busy ? "" : null, onclick: () => void refresh(column, true) }, busy ? "Reading" : `More · ${priceWords(column.kind, column)}`));
    }
    return el(
      "section",
      { class: cls("deck-col feed-col", busy && "is-reading"), "data-feed": column.id, "data-kind": column.kind, "data-list": more.list || null, "aria-label": more.title || `${NETWORK_NAMES[column.network]}: ${column.title}` },
      el(
        "header",
        { class: "feed-head" },
        el("h2", { class: "deck-head feed-title" }, more.title ? null : el("span", { class: "feed-net", text: NETWORK_NAMES[column.network] }), el("b", { text: more.title || column.title }), more.title ? el("span", { class: "feed-handle feed-whose", text: column.title }) : null, column.items.length ? el("span", { class: "deck-count", text: String(column.items.length) }) : null, el("button", { type: "button", class: "icon-btn feed-more", "aria-label": `About the feed ${more.title || column.title}`, "aria-haspopup": "menu", onclick: (event) => columnMenu(column, event.currentTarget) }, icon("dots", 14))),
        // Whose trends these are: the place, as a button of its own that lists the places.
        placeOf(column) ? el("p", { class: "feed-where" }, el("button", { type: "button", class: "feed-place", "aria-haspopup": "menu", title: "Whose trends these are. Press to pick another place.", onclick: (event) => placeMenu(column, event.currentTarget) }, placeOf(column), icon("down", 10))) : null,
        // Whose bookmarks these are: who is signed in to X.
        kind.source === "x-user" && source.state === "ready" ? el("p", { class: "feed-where feed-who", text: `@${source.name}` }) : null,
        // Which posts or videos a search asks for: a button of its own that lists the choices.
        pickWords(column) ? el("p", { class: "feed-where" }, el("button", { type: "button", class: "feed-place feed-pick", "aria-haspopup": "menu", title: "Which ones this column asks for. Press to change it.", onclick: (event) => pickMenu(column, event.currentTarget) }, pickWords(column), icon("down", 10))) : null,
        feeds.editing === column.id ? searchLine(column) : el("p", { class: "feed-status" }, el("span", { class: "feed-status-words", text: statusOf(column) }), needsKey ? null : el("button", { type: "button", class: "btn post-act feed-refresh", disabled: busy ? "" : null, title: `Read it now. It costs ${priceWords(column.kind, column)}.`, onclick: () => void refresh(column) }, icon("again", 12), `Refresh · ${priceShort(column.kind, column)}`)),
      ),
      el("div", { class: "deck-list feed-list" }, more.lead || null, body),
    );
  }

  /**
   * A new column of `network` that still needs what to look for: it stands where the column will be. Nothing while
   * none is being added there.
   */
  function adder(network) {
    const adding = feeds.adding;
    if (!adding || KINDS[adding.kind].network !== network) return null;
    const kind = KINDS[adding.kind];
    const add = async (event) => {
      event.preventDefault();
      const query = event.currentTarget.querySelector("input").value;
      if (invalidProfile(event.currentTarget, adding.kind, query)) return;
      const said = await ask("/api/feeds-columns", { kind: adding.kind, query });
      if (said) {
        Object.assign(feeds, { adding: null, typed: { ...feeds.typed, new: "" } });
        if (said.column) added(said.column);
      }
      redraw();
    };
    return el(
      "section",
      { class: "deck-col feed-adder is-asking", "aria-label": "A new feed" },
      el("h2", { class: "deck-head" }, el("span", { class: "feed-net", text: NETWORK_NAMES[kind.network] }), el("b", { text: kind.name })),
      el("form", { class: "feed-line is-new", autocomplete: "off", onsubmit: add }, el("input", { class: "setup-field", type: "text", placeholder: kind.hint, value: feeds.typed.new || "", "aria-label": askedWords(kind), spellcheck: "false", required: "", "data-focus": "new", oninput: (event) => (feeds.typed.new = event.currentTarget.value) }), el("button", { type: "submit", class: "btn btn-you" }, "Add"), el("button", { type: "button", class: "btn", onclick: () => ((feeds.adding = null), redraw()) }, "Cancel")),
      el("p", { class: "feed-key-note", text: `Nothing is read until you press Refresh. One refresh costs ${priceWords(adding.kind)}.` }),
    );
  }

  /** The list of + in a network's Ideas: every kind of column that network has. */
  function addMenu(anchor, network) {
    const pick = (id, kind) => async () => {
      if (!kind.needs) {
        const said = await ask("/api/feeds-columns", { kind: id });
        if (said?.column) added(said.column);
        return void redraw();
      }
      // It asks what to look for where the column will stand.
      feeds.adding = { kind: id };
      redraw();
      document.querySelector('#deck [data-focus="new"]')?.focus({ preventScroll: true });
    };
    openMenu(anchor, BY_NETWORK.filter(([name]) => name === network).flatMap(([name, kinds]) => [{ title: `A new feed from ${NETWORK_NAMES[name]}` }, ...kinds.filter(([, kind]) => kind.needs !== "people").map(([id, kind]) => ({ label: kind.name, hint: `A refresh costs ${priceWords(id)}`, run: pick(id, kind) }))]));
  }

  /**
   * While no column looks for your own topics: the question what you write about, right after the feeds. One
   * field, and a button for each network that can be searched: each makes a search column, unread. The words
   * stay in the field, so the same topic can be looked for on the next network too.
   */
  function topics(network) {
    const on = TOPIC_ON.filter((kind) => KINDS[kind].network === network);
    const asked = feeds.columns.some((column) => KINDS[column.kind]?.needs === "query");
    if (!on.length || !feeds.loaded || feeds.adding || topicsOff() || (asked && !feeds.typed.topic)) return null;
    const add = async (kind) => {
      const query = (feeds.typed.topic || "").trim();
      feeds.wrong.topic = query ? "" : "Say what you write about first.";
      if (!query) return redraw();
      // The words stay in the field, so the same topic can be looked for on the next network too.
      const said = await ask("/api/feeds-columns", { kind, query });
      if (said?.column) {
        added(said.column);
        redraw();
      }
    };
    return el(
      "section",
      { class: "deck-col feed-topics", "aria-label": "Your topics" },
      el("h2", { class: "deck-head" }, el("b", { text: "Your topics" }), el("button", { type: "button", class: "link-btn feed-topics-not", title: "Put this question away", onclick: () => putTopicsOff() }, "Not now")),
      el("p", { class: "feed-topics-says", text: "These feeds show what everyone talks about. Add what you write about." }),
      el("input", { class: "setup-field", type: "text", placeholder: "AI agents", value: feeds.typed.topic || "", "aria-label": "What you write about", spellcheck: "false", "data-focus": "topic", oninput: (event) => (feeds.typed.topic = event.currentTarget.value) }),
      el(
        "p",
        { class: "feed-topic-on" },
        el("span", { text: "Look for it on" }),
        on.map((kind) => el("button", { type: "button", class: "btn post-act", title: `${KINDS[kind].name}. A refresh costs ${priceWords(kind)}.`, onclick: () => void add(kind) }, NETWORK_NAMES[KINDS[kind].network])),
      ),
      feeds.wrong.topic ? el("p", { class: "feed-wrong", role: "alert", text: feeds.wrong.topic }) : null,
      el("p", { class: "feed-key-note", text: "Nothing is read until you press Refresh." }),
    );
  }

  /**
   * What reading `network`'s feeds has cost: today's sum at X against its limit (X), or the requests left at
   * ScrapeCreators (the others). "" while there is nothing to say.
   */
  function sums(network) {
    const { x, scrapecreators } = feeds.sources;
    if (network === "x") return x.state === "key" ? "" : `X today ${usdWords(x.spent)} of ${usdWords(x.limit)}`;
    return scrapecreators.left === null || scrapecreators.left === undefined ? "" : `${countWords(scrapecreators.left)} requests left`;
  }

  /** The list behind the sums: what reading X may cost in a day. */
  function sumsMenu(anchor) {
    openMenu(anchor, [{ title: "What reading X may cost in a day" }, ...LIMITS.map((usd) => ({ label: usdWords(usd), on: feeds.sources.x.limit === usd, run: () => void ask("/api/feeds-limit", { usd }) })), { label: "Nothing: do not read X", on: feeds.sources.x.limit === 0, run: () => void ask("/api/feeds-limit", { usd: 0 }) }]);
  }

  /** `network`'s columns as the server has them (each { id, kind, title, network, items... }), in their order. */
  const list = (network) => feeds.columns.filter((column) => column.network === network);
  /** The column `id` as a node, or null when it is gone. `more`: see columnNode. */
  const node = (id, more) => {
    const column = feeds.columns.find((one) => one.id === id);
    return column ? columnNode(column, more) : null;
  };

  /**
   * A new column of `kind`, looking for `query` (`more`: what else it takes, such as `people`): nothing is read for
   * it yet. Gives it, or nothing when it was refused.
   */
  const addColumn = async (kind, query, more = {}) => {
    const said = await ask("/api/feeds-columns", { kind, query, ...more });
    if (said?.column) added(said.column);
    return said?.column || null;
  };
  /** Change what a column looks for (`body`: { query } or { people }). Gives true when it was taken. */
  const changeColumn = async (id, body) => Boolean(await ask(`/api/feeds-columns/${id}`, body));
  /** Take a column away. */
  const removeColumn = async (id) => Boolean(await ask(`/api/feeds-columns/${id}/remove`, {}));
  /** LinkedIn's stream as the server last said it, and switching it (`body`: { on } or { cap }). */
  const stream = () => feeds.stream;
  const setStream = async (body) => Boolean(await ask("/api/feeds-stream", body));

  /** Read the column `id` now (Refresh), and whether it is being read. */
  const read = (id) => {
    const column = feeds.columns.find((one) => one.id === id);
    return column ? refresh(column) : Promise.resolve();
  };
  const reading = (id) => feeds.reading.has(id);
  /** Why the last read of a column went wrong, or "". */
  const wrongOf = (id) => feeds.columns.find((one) => one.id === id)?.error || feeds.said.get(id) || "";

  return { load, onEvent, list, node, adder, addMenu, addColumn, changeColumn, removeColumn, stream, setStream, read, reading, wrongOf, topics, sums, sumsMenu, loaded: () => feeds.loaded, adding: () => (feeds.adding ? KINDS[feeds.adding.kind].network : "") };
}
