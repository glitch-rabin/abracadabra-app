// The feeds of the Socials deck: columns of what the networks show, read through X's own API
// (server/feeds-x.mjs) and through ScrapeCreators (server/feeds-scrapecreators.mjs), with your own keys.
//
// - A column is one feed: a search on X, the trends on X, what is trending on TikTok, and so on
//   (web/feeds-rules.js lists them).
// - Nothing is read by itself, unless you switch LinkedIn's stream on: then your LinkedIn searches and your people
//   are read by themselves, every hour between 8:00 and 20:00 on this Mac's clock, while today's requests stay
//   under the limit you set. Otherwise a column is read when you refresh it, and what it showed last is kept:
//   opening the app, or starting it again, reads nothing and costs nothing.
// - Every post a LinkedIn column shows says when it first came in (`seen`), so the page can mark what is new.
// - Reading X costs money at X. Every refresh is counted here in dollars, and a limit for one day stops a
//   refresh that could go over it, before X is asked. A day is counted as X counts it (UTC). The sum here is
//   this app's own count: what X bills is what X says.
// - The keys are in the Mac's Keychain (server/keychain.mjs): in no file, no log and no answer.
// - Your own things on X (your bookmarks) take your own sign-in with X on top of the app's token
//   (server/feeds-x-user.mjs). The browser goes to X and comes back to one address of this server. The sign-in
//   is in the Keychain too. Its refresh token changes with every use: the new one is written down first.
//
// The columns, what they showed last, the limit and what was spent are kept in feeds.json in the data folder.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { X, costOf } from "./feeds-x.mjs";
import { RAN_OUT, XUser, signinSecrets } from "./feeds-x-user.mjs";
import { ScrapeCreators } from "./feeds-scrapecreators.mjs";
import { keychainOff, looksLikeKey, readKey, removeKey, writeKey } from "./keychain.mjs";
import { KINDS, PEOPLE_MOST, PICKS, SOURCES, STARTS, STREAMED, pickOf, priceOf, titleOf, usdWords } from "../web/feeds-rules.js";
import { writeWhole } from "./write.mjs";

const failure = (status, message) => Object.assign(new Error(message), { status });
const round = (usd) => Math.round(usd * 1000) / 1000;
const ENV = { x: "X_BEARER_TOKEN", scrapecreators: "SCRAPECREATORS_API_KEY" };
const BASES = { x: "https://api.x.com", scrapecreators: "https://api.scrapecreators.com" };
const NO_KEY = { x: "Add your X API token first. The column shows the one step for it.", scrapecreators: "Add your ScrapeCreators key first. The column shows the one step for it." };
const NOT_TAKEN = { x: "X did not take this token. Copy it again from X's developer console.", scrapecreators: "ScrapeCreators did not take this key. Copy it again from your ScrapeCreators account." };
const GONE = "That column is gone.";
/** Where the sign-in with X is kept in the Keychain. */
const SIGNIN = { access: "abracadabra.x-access", refresh: "abracadabra.x-refresh" };
/** How long a sign-in that was started may take until the browser is back. */
const SIGNIN_MS = 10 * 60_000;
const NOBODY = { id: "", name: "", expires: 0 };
const MOST = 100; // items a column keeps

/** How each kind of column is read. `next`: the mark for more, from the read before. */
const READ = {
  "x-search": (api, column, next) => api.search({ query: column.query, sort: pickOf(column, "sort"), likes: pickOf(column, "likes"), lang: pickOf(column, "lang"), replies: pickOf(column, "replies"), next }),
  "x-trends": (api, column) => api.trends({ woeid: column.woeid || 1 }),
  "tiktok-trending": (api, column) => api.tiktokTrending({ region: column.region || "US" }),
  "tiktok-search": (api, column, next) => api.tiktokSearch({ query: column.query, sort: pickOf(column, "sort"), posted: pickOf(column, "posted"), next }),
  "tiktok-profile": (api, column, next) => api.tiktokProfileVideos({ handle: column.query, next }),
  "instagram-trending": (api) => api.instagramTrending(),
  "youtube-trending": (api) => api.youtubeTrending(),
  "linkedin-search": (api, column, next) => api.linkedinSearch({ query: column.query, posted: pickOf(column, "posted"), next }),
  "linkedin-profile": (api, column) => api.linkedinMine({ slug: column.query }),
  "linkedin-people": (api, column) => api.linkedinPeople({ slugs: column.people || [], known: column.items }),
};

/** The stream as it starts: off; when on, every hour from 8:00 to 20:00, at most 300 requests a day. */
const STREAM = { on: false, every: 60, from: 8, to: 20, cap: 300 };

export class Feeds {
  /**
   * `config`: { x: { base, site }, scrapecreators: { base }, limitUsd, now, callback, app, streamMs } (where each
   * service is, and X's sign-in page; what reading X may cost in a day until you set it yourself; a clock for the
   * checks; the address of this server X sends the browser back to after a sign-in; this app's name; how often the
   * stream looks whether it is time to read, 0: never by itself). `emit(type, data)`: tells the open pages.
   * `on()`: is Socials switched on? While it is off the stream reads nothing by itself: each read costs requests.
   */
  constructor({ home, config = {}, emit = () => {}, on = () => true }) {
    this.emit = emit;
    this.on = on;
    this.file = path.join(home, "feeds.json");
    this.bases = { x: String(config.x?.base || BASES.x), scrapecreators: String(config.scrapecreators?.base || BASES.scrapecreators) };
    this.now = config.now || Date.now;
    this.limit = config.limitUsd ?? 1;
    this.spent = { day: "", usd: 0 };
    this.left = null; // requests left at ScrapeCreators, as its last answer said
    this.columns = [];
    this.kept = { x: { key: "", at: 0 }, scrapecreators: { key: "", at: 0 } };
    this.refused = { x: "", scrapecreators: "" }; // the key a service refused last: here only, never on disk
    this.reading = new Set();
    this.reserved = new Map(); // maximum cost of concurrent X reads, shared across columns
    // The sign-in with X: the app's Client ID and who signed in (written down with the deck: neither is a
    // secret), the sign-ins that were started and are not back yet, and the tokens as the Keychain holds them.
    this.site = String(config.x?.site || "https://x.com");
    this.callback = String(config.callback || "");
    this.app = String(config.app || "abracadabra");
    this.xUser = { client: "", ...NOBODY };
    this.pending = new Map();
    this.tokens = null;
    this.renewing = null;
    // LinkedIn's stream: its switch and settings, the requests it used today ({ day, requests }, a day on this Mac's
    // clock), when it read last, and why it stopped short last time ("" when it did not).
    this.stream = { ...STREAM };
    this.streamUsed = { day: "", requests: 0 };
    this.streamAt = "";
    this.streamStopped = "";
    this.streaming = false;
    this.#load();
    const every = config.streamMs ?? 60_000;
    if (every) {
      this.timer = setInterval(() => void this.tick(), every);
      this.timer.unref?.();
    }
  }

  #load() {
    let kept = null;
    try {
      kept = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      // A first deck: two columns that cost nothing until they are refreshed. It is written down at once, so its
      // columns are the same ones after the app starts again (a page that stayed open names them by their ids).
      // Only the columns: the limit stays the one the app starts with until you set it.
      this.columns = [this.#fresh({ kind: "tiktok-trending", region: "US" }), this.#fresh({ kind: "x-trends", woeid: 1 })];
      writeWhole(this.file, JSON.stringify({ columns: this.columns }));
      return;
    }
    this.columns = (kept.columns || []).filter((column) => KINDS[column.kind]);
    const stream = kept.stream && typeof kept.stream === "object" ? kept.stream : {};
    this.stream = { on: stream.on === true, every: Number(stream.every) || STREAM.every, from: Number.isInteger(stream.from) ? stream.from : STREAM.from, to: Number.isInteger(stream.to) ? stream.to : STREAM.to, cap: Number(stream.cap) || STREAM.cap };
    if (kept.streamUsed?.day) this.streamUsed = { day: String(kept.streamUsed.day), requests: Number(kept.streamUsed.requests) || 0 };
    this.streamAt = String(kept.streamAt || "");
    if (typeof kept.limit === "number") this.limit = kept.limit;
    if (kept.spent?.day) this.spent = { day: String(kept.spent.day), usd: Number(kept.spent.usd) || 0 };
    this.left = kept.left ?? null;
    const user = kept.xUser && typeof kept.xUser === "object" ? kept.xUser : {};
    this.xUser = { client: String(user.client || ""), id: String(user.id || ""), name: String(user.name || ""), expires: Number(user.expires) || 0, ...(user.again ? { again: true } : {}) };
  }

  #save() {
    writeWhole(this.file, JSON.stringify({ columns: this.columns, limit: this.limit, spent: this.spent, left: this.left, xUser: this.xUser, stream: this.stream, streamUsed: this.streamUsed, streamAt: this.streamAt }));
  }

  #fresh(fields) {
    return { id: randomUUID().slice(0, 8), query: "", items: [], next: "", at: "", error: "", cost: null, ...fields };
  }

  /** The day X counts by. */
  #today() {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  /** What reading X has cost today, in dollars, by this app's own count. */
  #spentToday() {
    return this.spent.day === this.#today() ? round(this.spent.usd) : 0;
  }

  // ---------------------------------------------------------------- the keys
  /** Your key for a service, or "" when there is none here. */
  async key(source) {
    // A key in the environment is for the checks. It only ever goes to an address on this Mac: never to the service.
    if (process.env[ENV[source]]) return /^http:\/\/127\.0\.0\.1[:/]/.test(this.bases[source]) ? process.env[ENV[source]] : "";
    if (keychainOff()) return "";
    const kept = this.kept[source];
    // Kept for a minute, so the Keychain is not asked for every little thing. A refused key is read again every
    // time, so the one you add next is used at once.
    if (kept.key && kept.key !== this.refused[source] && this.now() - kept.at < 60_000) return kept.key;
    this.kept[source] = { key: await readKey(SOURCES[source].item), at: this.now() };
    return this.kept[source].key;
  }

  #service(source, key) {
    return source === "x" ? new X({ base: this.bases.x, key }) : new ScrapeCreators({ base: this.bases.scrapecreators, key });
  }

  /** Keep a key you pasted. It is tried at its service first, without reading anything that costs. */
  async saveKey(source, given) {
    if (!SOURCES[source]) throw failure(404, "There is no such service here.");
    const key = String(given ?? "").trim();
    if (!key) throw failure(400, "Paste your key first.");
    if (!looksLikeKey(key)) throw failure(400, "That does not look like a key. Copy it again, in one piece.");
    if (keychainOff()) throw failure(400, "This Mac's Keychain is switched off for this app, so the key cannot be kept.");
    try {
      const said = source === "x" ? await this.#service(source, key).check() : await this.#service(source, key).balance();
      if (source === "scrapecreators") this.left = said.left;
    } catch (err) {
      if (err?.status === 401) throw failure(401, NOT_TAKEN[source]);
      // No connection, or the service is busy: that says nothing about the key.
    }
    if (!(await writeKey(SOURCES[source].item, key))) throw failure(500, "The Mac's Keychain did not keep the key. Try again.");
    this.kept[source] = { key, at: this.now() };
    this.refused[source] = "";
    this.#save();
    return this.#told();
  }

  /** Take a key out of the Keychain. The columns stay, with what they showed last. */
  async forgetKey(source) {
    if (!SOURCES[source]) throw failure(404, "There is no such service here.");
    await removeKey(SOURCES[source].item);
    this.kept[source] = { key: "", at: 0 };
    this.refused[source] = "";
    return this.#told();
  }

  // ---------------------------------------------------------------- the sign-in with X
  #user() {
    return new XUser({ base: this.bases.x, site: this.site, client: this.xUser.client });
  }

  /** The sign-in as the Keychain holds it: { access, refresh }. Read once, then kept here. */
  async #signin() {
    if (!this.tokens) this.tokens = keychainOff() ? { access: "", refresh: "" } : { access: await readKey(SIGNIN.access), refresh: await readKey(SIGNIN.refresh) };
    return this.tokens;
  }

  /** Keep a sign-in. The refresh token first: it is the one that cannot be had again. Says whether the Keychain has both. */
  async #keep(pair) {
    if (!((await writeKey(SIGNIN.refresh, pair.refresh)) && (await writeKey(SIGNIN.access, pair.access)))) return false;
    this.tokens = { access: pair.access, refresh: pair.refresh };
    return true;
  }

  /** Take the sign-in out of the Keychain. X is told to forget it first, as far as it answers. */
  async #drop({ tell = true } = {}) {
    const tokens = await this.#signin();
    if (tell && this.xUser.client && (tokens.refresh || tokens.access)) await this.#user().revoke(tokens.refresh || tokens.access).catch(() => {});
    await removeKey(SIGNIN.access);
    await removeKey(SIGNIN.refresh);
    this.tokens = { access: "", refresh: "" };
  }

  /** The sign-in no longer works: it is taken out, and the column asks to sign in again. Gives the error that says so. */
  async #ranOut() {
    await this.#drop({ tell: false });
    this.xUser = { client: this.xUser.client, ...NOBODY, again: true };
    this.#save();
    return failure(401, RAN_OUT);
  }

  /**
   * An access token that works, as far as this app can tell. One whose two hours are (nearly) over is renewed
   * first; `force`: renew it now, because X refused the one that is here.
   */
  async #access({ force = false } = {}) {
    const tokens = await this.#signin();
    if (!force && tokens.access && this.xUser.expires - this.now() > 60_000) return tokens.access;
    if (!tokens.refresh) throw await this.#ranOut();
    // One renewal at a time: a refresh token is good once.
    this.renewing ??= (async () => {
      try {
        const pair = await this.#user().renew(tokens.refresh);
        const next = { access: pair.access, refresh: pair.refresh || tokens.refresh };
        // The new refresh token is written down before anything else: the one before no longer works. When
        // the Keychain does not keep it, it is good until the app stops.
        if (!(await this.#keep(next))) this.tokens = next;
        this.xUser.expires = this.now() + pair.seconds * 1000;
        this.#save();
        return pair.access;
      } catch (err) {
        throw err?.status === 401 ? await this.#ranOut() : err;
      } finally {
        this.renewing = null;
      }
    })();
    return this.renewing;
  }

  /**
   * The Client ID of your app at X: it names the app a sign-in is for. None takes it away. Another one is
   * another app: who was signed in is signed out.
   */
  async setClient(given) {
    const client = typeof given === "string" ? given.trim() : null;
    if (client === null || (client && !/^[A-Za-z0-9_\-+\/=:.]{10,120}$/.test(client))) throw failure(400, "That does not look like a Client ID. Copy it again from your app's Keys and tokens.");
    if (client !== this.xUser.client) {
      await this.#drop();
      this.pending.clear();
      this.xUser = { client, ...NOBODY };
      this.#save();
    }
    return this.#told();
  }

  /** Start a sign-in. Gives { url }: where the browser is to go. What X sends back is told by its state. */
  async startSignin() {
    if (!this.xUser.client) throw failure(400, "Paste your app's Client ID first.");
    if (keychainOff()) throw failure(400, "This Mac's Keychain is switched off for this app, so a sign-in cannot be kept.");
    const { state, verifier, challenge } = signinSecrets();
    for (const [key, one] of this.pending) if (this.now() - one.at > SIGNIN_MS) this.pending.delete(key);
    if (this.pending.size >= 8) this.pending.delete(this.pending.keys().next().value);
    this.pending.set(state, { verifier, at: this.now() });
    return { url: this.#user().authorizeUrl({ redirect: this.callback, state, challenge }) };
  }

  /**
   * The browser is back from X, with what X put in the address. Gives { name }: who signed in. What goes wrong
   * is thrown in words for the page the browser shows.
   */
  async finishSignin({ state, code, error } = {}) {
    const started = typeof state === "string" && state ? this.pending.get(state) : null;
    if (started) this.pending.delete(state); // an answer is taken once
    if (!started || this.now() - started.at > SIGNIN_MS) throw failure(400, `This sign-in was not started here, or it is used up. Go back to ${this.app} and press Sign in with X again.`);
    if (error || !code) throw failure(400, error === "access_denied" ? `X did not sign you in: you said no on its page. Go back to ${this.app} and press Sign in with X again when you want to.` : `X did not sign you in. Go back to ${this.app} and press Sign in with X again.`);
    const api = this.#user();
    const pair = await api.tokens({ code: String(code), redirect: this.callback, verifier: started.verifier });
    const who = await api.me(pair.access);
    this.#count({ users: 1 }); // asking who signed in is one read of an author
    if (!(await this.#keep(pair))) {
      this.#save();
      throw failure(500, "This Mac's Keychain did not keep the sign-in. Press Sign in with X again.");
    }
    this.xUser = { client: this.xUser.client, id: who.id, name: who.name, expires: this.now() + pair.seconds * 1000 };
    // A column that said the sign-in ran out has nothing to say any more.
    for (const column of this.columns) if (column.error === RAN_OUT) column.error = "";
    this.#save();
    await this.#told();
    return { name: who.name };
  }

  /** Sign out of X. The Client ID stays, and so does what the columns showed. */
  async signOut() {
    await this.#drop();
    this.xUser = { client: this.xUser.client, ...NOBODY };
    this.#save();
    return this.#told();
  }

  /** Your bookmarks. An access token X refuses is renewed once, and the read is tried again. */
  async #bookmarks(next) {
    const read = async (access) => this.#user().bookmarks({ access, id: this.xUser.id, next });
    try {
      return await read(await this.#access());
    } catch (err) {
      if (err?.status !== 401 || !this.xUser.id) throw err;
      return read(await this.#access({ force: true }));
    }
  }

  /** Count what a read of X cost into today's sum. Gives the dollars. */
  #count(billed) {
    const usd = costOf(billed);
    this.spent = { day: this.#today(), usd: round(this.#spentToday() + usd) };
    return usd;
  }

  // ---------------------------------------------------------------- what the page is shown
  view(column) {
    const kind = KINDS[column.kind];
    return {
      id: column.id,
      kind: column.kind,
      network: kind.network,
      title: titleOf(column),
      query: column.query || "",
      ...(column.people ? { people: column.people } : {}),
      ...(column.sort ? { sort: column.sort } : {}),
      ...(column.posted ? { posted: column.posted } : {}),
      ...(column.region ? { region: column.region } : {}),
      ...(column.woeid ? { woeid: column.woeid } : {}),
      ...(column.likes !== undefined ? { likes: column.likes } : {}),
      ...(column.lang ? { lang: column.lang } : {}),
      ...(column.replies ? { replies: column.replies } : {}),
      // The filters X was not asked for at the last read, because it does not take them from this app.
      ...(column.notAsked?.length ? { notAsked: column.notAsked } : {}),
      items: column.items,
      at: column.at,
      more: Boolean(column.next),
      price: priceOf(column.kind, column),
      cost: column.cost,
      error: column.error,
      reading: this.reading.has(column.id),
    };
  }

  async #sources() {
    const state = async (source) => {
      const key = await this.key(source);
      return !key ? "key" : key === this.refused[source] ? "refused" : "ready";
    };
    // The sign-in with X: "client" (the app is not named yet), "signin" (nobody is signed in; `again`: a sign-in
    // ran out), "ready". `callback`: the address the app must have written down at X.
    const mine = { state: !this.xUser.client ? "client" : this.xUser.id ? "ready" : "signin", name: this.xUser.name, callback: this.callback, ...(this.xUser.again ? { again: true } : {}) };
    return { x: { state: await state("x"), spent: this.#spentToday(), limit: this.limit }, scrapecreators: { state: await state("scrapecreators"), left: this.left }, "x-user": mine };
  }

  /** Something a column shows right now, or nothing when it is not there (any more). */
  item(columnId, itemId) {
    return this.columns.find((column) => column.id === columnId)?.items.find((item) => item.id === itemId) || null;
  }

  /** The whole deck: the services and how they stand, every column with what it showed last, and the stream. */
  async about() {
    return { sources: await this.#sources(), columns: this.columns.map((column) => this.view(column)), stream: this.streamView() };
  }

  /** Tell the open pages, and hand the same back to who asked. */
  async #told(column) {
    const said = { ...(await this.about()), ...(column ? { column: this.view(column) } : {}) };
    this.emit("feeds", column ? { column: said.column, sources: said.sources, stream: said.stream } : said);
    return said;
  }

  // ---------------------------------------------------------------- the columns
  #column(id) {
    const column = this.columns.find((one) => one.id === id);
    if (!column) throw failure(404, GONE);
    return column;
  }

  /**
   * Your people as you would type their addresses: one a line (or a list), each like your own LinkedIn address.
   * Gives the ends of their addresses, each once, PEOPLE_MOST at the most.
   */
  #people(given) {
    const lines = Array.isArray(given) ? given : String(given ?? "").split(/\r?\n/);
    const people = [];
    for (const line of lines) {
      const typed = String(line ?? "").trim();
      if (!typed) continue;
      let end;
      try {
        end = this.#linkedin(typed);
      } catch {
        throw failure(400, `“${typed}” is not a LinkedIn address. Say each one like linkedin.com/in/name.`);
      }
      if (!people.includes(end)) people.push(end);
    }
    if (!people.length) throw failure(400, "Say their LinkedIn addresses, one a line.");
    if (people.length > PEOPLE_MOST) throw failure(400, `That is a lot of people: ${PEOPLE_MOST} at the most.`);
    return people;
  }

  /** What a kind of column asks for: words to look for, a handle, or the address of your LinkedIn. */
  #asked(kind, given) {
    if (kind.needs !== "handle") return this.#query(given);
    return kind.network === "linkedin" ? this.#linkedin(given) : this.#handle(given);
  }

  /** Your LinkedIn address as you would type it: "name", "in/name", or the whole address. Gives its end: "name". */
  #linkedin(given) {
    const typed = String(given ?? "").trim();
    const end = (typed.match(/linkedin\.com\/in\/([^/?#\s]+)/i)?.[1] || typed.replace(/^\/?in\//i, "")).replace(/\/+$/, "");
    if (!/^[\w%.-]{3,100}$/.test(end)) throw failure(400, "Say your LinkedIn address, like linkedin.com/in/yourname.");
    return end;
  }

  /** A TikTok handle as you would type it: "name", "@name", or the address of the profile. */
  #handle(given) {
    const typed = String(given ?? "").trim();
    const handle = typed.match(/tiktok\.com\/@([\w.]+)/i)?.[1] || typed.replace(/^@+/, "");
    if (!/^[\w.]{2,24}$/.test(handle)) throw failure(400, "Say your TikTok handle, like @yourname.");
    return handle;
  }

  #query(given) {
    const query = String(given ?? "").trim();
    if (!query) throw failure(400, "Say what to look for.");
    if (query.length > 400) throw failure(400, "That is too long to look for: keep it under 400 letters.");
    return query;
  }

  /** The choices a kind of column takes, out of what was given: a value that is not one of them is passed over. */
  #picks(kind, given) {
    const picks = Object.fromEntries(Object.entries(PICKS[kind] || {}).filter(([name, values]) => values.includes(given[name])).map(([name]) => [name, given[name]]));
    if (typeof given.region === "string" && /^[A-Z]{2}$/.test(given.region)) picks.region = given.region;
    if (Number.isInteger(given.woeid) && given.woeid > 0) picks.woeid = given.woeid;
    return picks;
  }

  /** Everything that makes a column the feed it is: when one of these changes, what it showed is another feed's. */
  #feedOf(column) {
    return JSON.stringify([column.query, column.people, column.sort, column.posted, column.region, column.woeid, column.likes, column.lang, column.replies]);
  }

  /** A new column, at the end of the deck. Nothing is read for it yet. */
  async add(given = {}) {
    const kind = KINDS[given.kind];
    if (!kind) throw failure(400, "There is no such column.");
    if (this.columns.length >= 24) throw failure(400, "That is a lot of columns: take one away first.");
    const column = this.#fresh({ kind: given.kind, ...(kind.needs === "people" ? { people: this.#people(given.people) } : kind.needs ? { query: this.#asked(kind, given.query) } : {}), ...(given.kind === "tiktok-trending" ? { region: "US" } : {}), ...(given.kind === "x-trends" ? { woeid: 1 } : {}), ...STARTS[given.kind], ...this.#picks(given.kind, given) });
    this.columns.push(column);
    this.#save();
    return this.#told(column);
  }

  /** Change what a column looks for or how, or move it (`before`: the column it goes in front of, "" for the end). */
  async change(id, given = {}) {
    const column = this.#column(id);
    const before = this.#feedOf(column);
    if (given.people !== undefined && KINDS[column.kind].needs === "people") column.people = this.#people(given.people);
    else if (given.query !== undefined && KINDS[column.kind].needs && KINDS[column.kind].needs !== "people") column.query = this.#asked(KINDS[column.kind], given.query);
    Object.assign(column, this.#picks(column.kind, given));
    // Another search is another feed: what the old one showed does not belong under the new one.
    if (before !== this.#feedOf(column)) Object.assign(column, { items: [], next: "", at: "", error: "", cost: null, notAsked: undefined });
    if (given.before !== undefined) {
      const rest = this.columns.filter((one) => one !== column);
      const at = given.before ? rest.findIndex((one) => one.id === given.before) : -1;
      rest.splice(at < 0 ? rest.length : at, 0, column);
      this.columns = rest;
    }
    this.#save();
    return this.#told(column);
  }

  async remove(id) {
    const column = this.#column(id);
    this.columns = this.columns.filter((one) => one !== column);
    this.#save();
    return this.#told();
  }

  /** What reading X may cost in one day, in dollars. Nothing: X is not read at all. */
  async setLimit(given) {
    const usd = typeof given === "number" ? given : NaN;
    if (!(usd >= 0 && usd <= 100)) throw failure(400, "The limit for a day is a sum between $0 and $100.");
    this.limit = round(usd);
    this.#save();
    return this.#told();
  }

  // ---------------------------------------------------------------- LinkedIn's stream
  /** A day on this Mac's clock: "2026-12-08". */
  #streamDay() {
    return new Date(this.now()).toLocaleDateString("en-CA");
  }

  /** When the stream reads next ("" while it is off): an hour after the last read, inside your hours. */
  #streamNext() {
    if (!this.stream.on) return "";
    const now = this.now();
    const next = new Date(Math.max(this.streamAt ? Date.parse(this.streamAt) + this.stream.every * 60_000 : now, now));
    if (next.getHours() < this.stream.from) next.setHours(this.stream.from, 0, 0, 0);
    else if (next.getHours() >= this.stream.to) {
      next.setDate(next.getDate() + 1);
      next.setHours(this.stream.from, 0, 0, 0);
    }
    return next.toISOString();
  }

  /** The stream as the page shows it: its switch and settings, the requests used today, when it read last and next. */
  streamView() {
    const { on, every, from, to, cap } = this.stream;
    return { on, every, from, to, cap, used: this.streamUsed.day === this.#streamDay() ? this.streamUsed.requests : 0, at: this.streamAt, next: this.#streamNext(), stopped: this.streamStopped };
  }

  /** Switch the stream on or off (`on`), or set its limit for a day in requests (`cap`). */
  async setStream(given = {}) {
    if (given.cap !== undefined) {
      if (!(Number.isInteger(given.cap) && given.cap >= 5 && given.cap <= 5000)) throw failure(400, "The limit for a day is a number of requests between 5 and 5000.");
      this.stream.cap = given.cap;
    }
    if (given.on !== undefined) {
      this.stream.on = given.on === true;
      // Switched on: the first read is at the next look, inside your hours.
      if (this.stream.on) this.streamAt = "";
      this.streamStopped = "";
    }
    this.#save();
    return this.#told();
  }

  /**
   * One look of the stream: when it is on, inside your hours, and the last read is an hour ago, it reads your
   * LinkedIn searches and your people, one after the other, while today's requests stay under the limit. What would
   * pass the limit waits for tomorrow, and that is said. No key or no requests left stops it, and that is said too.
   */
  async tick() {
    const since = this.on();
    if (!this.stream.on || this.streaming || !since) return;
    const now = this.now();
    const hour = new Date(now).getHours();
    if (hour < this.stream.from || hour >= this.stream.to) return;
    if (this.streamAt && now - Date.parse(this.streamAt) < this.stream.every * 60_000) return;
    this.streaming = true;
    Object.assign(this, { streamAt: new Date(now).toISOString(), streamStopped: "" });
    if (this.streamUsed.day !== this.#streamDay()) this.streamUsed = { day: this.#streamDay(), requests: 0 };
    try {
      for (const column of this.columns.filter((one) => STREAMED.includes(one.kind))) {
        if (this.on() !== since) break; // switched off in the middle of a round
        if (this.reading.has(column.id)) continue;
        if (this.streamUsed.requests + (priceOf(column.kind, column).requests || 1) > this.stream.cap) {
          this.streamStopped = `Today's limit of ${this.stream.cap} requests would be passed: the rest waits for tomorrow.`;
          break;
        }
        try {
          await this.refresh(column.id);
          this.streamUsed.requests += column.cost?.requests || 0;
        } catch (err) {
          // No key, or no requests left: nothing more is read now. Anything else is that column's, and it says so.
          if ([400, 401, 402].includes(err?.status)) {
            this.streamStopped = String(err.message);
            break;
          }
        }
      }
    } finally {
      this.streaming = false;
      this.#save();
      await this.#told();
    }
  }

  // ---------------------------------------------------------------- reading
  /** Read a column now. `more`: the next ones, under what it has. Gives the column and how the services stand. */
  async refresh(id, { more = false } = {}) {
    const since = this.on();
    const column = this.#column(id);
    const source = KINDS[column.kind].source;
    // Your own things are read with your sign-in, not with a key.
    const mine = source === "x-user";
    const key = mine ? "" : await this.key(source);
    if (!since || this.on() !== since) throw failure(409, "Socials was switched off before the refresh.");
    if (mine && !this.xUser.id) throw failure(400, "Sign in with X first. The column shows the steps.");
    if (!mine && !key) throw failure(400, NO_KEY[source]);
    if (this.reading.has(id)) throw failure(409, "This column is being read right now.");
    const price = priceOf(column.kind, column);
    if (source === "x" || mine) {
      const spent = this.#spentToday() + [...this.reserved.values()].reduce((sum, usd) => sum + usd, 0);
      if (!(this.limit > 0)) throw failure(402, `Reading X is switched off: the limit for a day is ${usdWords(0)}. Raise it to read X.`);
      if (spent + price.usd > this.limit + 1e-9) throw failure(402, `Today's limit for reading X would be passed: ${usdWords(spent)} of ${usdWords(this.limit)} is spent, and this refresh can cost up to ${usdWords(price.usd)}. Raise the limit to go on.`);
      this.reserved.set(id, price.usd);
    }
    this.reading.add(id);
    let found;
    try {
      found = mine ? await this.#bookmarks(more ? column.next : "") : await READ[column.kind](this.#service(source, key), column, more ? column.next : "");
    } catch (err) {
      // What the column showed stays. It says what went wrong until the next good read.
      this.reserved.delete(id);
      this.reading.delete(id);
      if (err?.status === 401 && !mine) this.refused[source] = key;
      column.error = String(err?.message || err);
      this.#save();
      await this.#told(column);
      throw err?.status ? err : failure(503, column.error);
    }
    this.reserved.delete(id);
    this.reading.delete(id);
    if (!mine) this.refused[source] = "";
    if (source === "x" || mine) {
      column.cost = { usd: this.#count(found.billed) };
    } else {
      column.cost = { requests: found.credits.charged };
      if (found.credits.left !== null) this.left = found.credits.left;
    }
    // On LinkedIn, when each post first came in: kept for one the column showed before, now for a new one.
    if (KINDS[column.kind].network === "linkedin") {
      const before = new Map(column.items.map((item) => [item.id, item.seen]));
      const came = new Date(this.now()).toISOString();
      for (const item of found.items) item.seen = before.get(item.id) || came;
    }
    const seen = new Set(more ? column.items.map((item) => item.id) : []);
    column.items = [...(more ? column.items : []), ...found.items.filter((item) => !seen.has(item.id))].slice(0, MOST);
    Object.assign(column, { next: found.next || "", at: new Date(this.now()).toISOString(), error: "", notAsked: found.dropped?.length ? found.dropped : undefined });
    this.#save();
    return this.#told(column);
  }
}
