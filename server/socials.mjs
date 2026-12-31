// The Socials tab: what you want to post, to which of your accounts, and how each post stands.
//
// - A post is written once and goes to each account you picked, as a post of its own: one network failing does
//   not stop the others.
// - Nothing is posted until you say so. A draft stays a draft, whoever wrote it. Only the app's own page can
//   post (server/pass.mjs): an agent's door cannot.
// - It goes out through Zernio, with your own Zernio key (server/socials-zernio.mjs). The key is in the Mac's
//   Keychain (server/keychain.mjs): in no file, no log and no answer.
// - Your accounts are connected at Zernio, from the tab: Connect opens the network's own page in your browser, and
//   the browser comes back to this server's own address (server/index.mjs) with the mark this app made.
// - A time to post at is kept at Zernio, not here: the post goes out with this Mac asleep. Until then it can be
//   taken back.
// - What Zernio says about a post is followed until it is out, has failed, or Zernio stopped saying anything.
// - TikTok is asked what an account may do (who may see a post, whether it takes more posts now) before a post
//   screen is shown and again before a post goes out. Who can watch a TikTok is your own pick: there is no preset.
// - Every destination has its own delivery attempt. A missing acknowledgement is never retried automatically.
//
// The posts are kept in socials.json in the data folder, with the accounts as they were last read.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileRevision } from "./studio.mjs";
import { UNKNOWN, Unreachable, Zernio } from "./socials-zernio.mjs";
import { keychainOff, looksLikeKey, readKey, removeKey, writeKey } from "./keychain.mjs";
import { NETWORKS, TIKTOK_PROMO, TIKTOK_SEEN_BY, mediaKindOf, planOf, problemsOf, stillToPick } from "../web/socials-rules.js";
import { madeOf, slideKey } from "../web/slide-rules.js";
import { writeWhole } from "./write.mjs";

const failure = (status, message) => Object.assign(new Error(message), { status });
/** What a draft is about, as the page gets it: what it needs to name it and to link to it. */
export const aboutView = ({ network, kind, url, text, author }) => ({ network, kind, url, text, author: { name: author?.name || "", handle: author?.handle || "" } });
const tilde = (file) => (file.startsWith(os.homedir()) ? `~${file.slice(os.homedir().length)}` : file);
const untilde = (file) => (file === "~" || file.startsWith("~/") ? path.join(os.homedir(), file.slice(1)) : file);

const ITEM = "abracadabra.zernio";
const NO_KEY = "Add your posting key first. The Socials tab shows the one step for it.";
const REFUSED = "Your posting key was not accepted. Check it on the posting service's site, under API keys.";
const STOPPED = "The app stopped while this was handed to the posting service. Look there before you post it again.";
const AGREE = "TikTok asks you to look at the post and agree to its Music Usage Confirmation first: tick the box.";
const SEEN_BY = TIKTOK_SEEN_BY.map(([id]) => id);
const short = (given, most) => [...String(given ?? "").replace(/\s+/g, " ").trim()].slice(0, most).join("");
/**
 * What a post says to TikTok: who may see it ("" until you picked: there is no preset), what people may do with
 * it, the AI label, and whether it waits in your inbox. And, each only where it is set: `routed` (you picked the
 * way out for this draft yourself: from here, or your inbox; the editor starts other drafts on the way you took
 * last), `title` (the title of
 * slides: 90 letters go out, a longer one is kept and said to be too long), `promo` (the promotion label, see
 * web/socials-rules.js), `cover` (the frame of a video that is its cover, in milliseconds, up to ten minutes in),
 * `sound` ("auto": TikTok picks music for pictures; "track": one of TikTok's commercial tracks), `track`
 * ({ id, name, artist }) and `own` ("mute": with a track, the clip's own sound goes).
 */
const tiktokOf = (mine) => {
  const title = typeof mine?.title === "string" ? short(mine.title, 150) : "";
  const cover = typeof mine?.cover === "number" && Number.isFinite(mine.cover) && mine.cover >= 0 && mine.cover <= 600_000 ? Math.round(mine.cover) : null;
  const track = mine?.sound === "track" && short(mine.track?.id, 64) ? { id: short(mine.track.id, 64), name: short(mine.track.name, 120), artist: short(mine.track.artist, 120) } : null;
  const sound = track ? "track" : mine?.sound === "auto" ? "auto" : "";
  return {
    privacy: SEEN_BY.includes(mine?.privacy) ? mine.privacy : "",
    ai: mine?.ai === true,
    comment: mine?.comment === true,
    duet: mine?.duet === true,
    stitch: mine?.stitch === true,
    inbox: mine?.inbox === true,
    ...(mine?.routed === true ? { routed: true } : {}),
    ...(title ? { title } : {}),
    ...(TIKTOK_PROMO.includes(mine?.promo) ? { promo: mine.promo } : {}),
    ...(cover === null ? {} : { cover }),
    ...(sound ? { sound } : {}),
    ...(track ? { track } : {}),
    ...(track && mine.own === "mute" ? { own: "mute" } : {}),
  };
};
/** Why an account was not connected, by Zernio's word for it. */
const NOT_CONNECTED = {
  missing_tiktok_permissions: "TikTok left out a permission the app needs. Press Connect again, and allow everything on TikTok's page.",
  access_denied: "You said no on the network's page, so nothing was connected.",
};
/**
 * How the drafts are kept. 2: who can watch a TikTok is your own pick. Drafts kept before it carry "Everyone" as a
 * preset nobody picked: they lose it once, when they are read.
 */
const RULES = 2;
const OFF = "Socials was switched off before this went out, so it was not posted.";
/** On its way, in one way or another: not over yet. */
const LIVE = ["handing", "sending", "scheduled"];
/** Out, or waiting in your TikTok inbox: it got there. */
const ARRIVED = ["published", "inbox"];

export class Socials {
  /**
   * `config`: { base, callback, pollMs, leadMs, giveUpMs, creatorMs, linkedinMs } (where Zernio is, this
   * server's own address the browser comes back to after connecting an account, how often a post is looked at, how
   * far ahead a time has to be, after how long without news a post counts as not known, how long what TikTok says
   * about an account is kept, and how long your
   * LinkedIn numbers are kept). `store`: the projects.
   * `emit(type, data)`: tells the open pages. `on()`: is Socials switched on? While it is off nothing is asked of
   * Zernio by itself: how a post stands is looked up again once it is on. It says so with a number that is a new one
   * each time it is switched on (Parts.since), so a post that was called off stays called off.
   */
  constructor({ home, config = {}, store, emit = () => {}, on = () => true }) {
    Object.assign(this, { store, emit, on });
    this.file = path.join(home, "socials.json");
    this.base = String(config.base || "https://zernio.com/api/v1");
    this.back = String(config.callback || "");
    this.pollMs = config.pollMs ?? 10_000;
    this.leadMs = config.leadMs ?? 60_000;
    this.giveUpMs = config.giveUpMs ?? 15 * 60_000;
    this.creatorMs = config.creatorMs ?? 60_000;
    this.linkedinMs = config.linkedinMs ?? 3600_000;
    this.numbers = null; // your LinkedIn numbers as they were last read: { account, value, at }
    this.kept = { key: "", at: 0 };
    this.refused = ""; // the key Zernio refused last: here only, never on disk
    this.known = { accounts: [], more: [], at: 0 };
    this.asked = new Map(); // accounts being connected: the mark made here, and for which network
    this.tracks = new Map(); // TikTok's trending tracks as they were last read: "account country" -> { tracks, at }
    this.creators = new Map(); // what TikTok said an account may do: "account photo|video" -> { info, at }
    this.posts = new Map();
    this.decisions = new Map();
    this.saved = { outro: null }; // the outro picture of the person's slides, once one is picked: { project, file }
    this.#load();
    this.timer = setInterval(() => void this.#tick(), this.pollMs);
    this.timer.unref();
  }

  stop() {
    clearInterval(this.timer);
  }

  #load() {
    let kept = null;
    try {
      kept = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      return; // nothing kept yet
    }
    this.known = { accounts: kept.accounts || [], more: kept.more || [], at: 0 };
    if (kept.look?.outro?.file) this.saved.outro = { project: String(kept.look.outro.project || ""), file: String(kept.look.outro.file) };
    for (const row of kept.decisions || []) this.decisions.set(row.id, row);
    for (const post of kept.posts || []) {
      // The app stopped in the middle of handing it over: whether Zernio has it is not known here.
      for (const target of post.targets || []) if (target.state === "handing") Object.assign(target, { state: "unknown", error: STOPPED });
      // A draft from before who-can-watch was your own pick: its preset goes. What went out stays as it was.
      if (kept.rules !== RULES && !(post.targets || []).length && post.options?.tiktok) post.options.tiktok.privacy = "";
      delete post.handing;
      this.posts.set(post.id, post);
      if (post.project && post.targets?.length) this.#receipt(post);
    }
  }

  #save() {
    writeWhole(this.file, JSON.stringify({ rules: RULES, posts: [...this.posts.values()], decisions: [...this.decisions.values()], accounts: this.known.accounts, more: this.known.more, look: this.saved }));
  }

  // Keep a source-linked record even if a published card leaves the Socials list.
  // No provider credentials, agent prompts or API payloads go into these records.
  #receipt(post) {
    const row = this.decisions.get(post.id) || { id:post.id, project:post.project };
    const pair = post.studioReview?.pair;
    const replaced = pair && (post.media.length!==1 || post.media[0].file!==post.studioFiles?.[0]?.file);
    Object.assign(row,{
      type:"post", at:post.sentAt, version:post.version || post.updatedAt, caption:post.text,
      sourceRoom:post.sourceRoom || "", ...(pair ? { pair, replaced:Boolean(replaced) } : {}),
      assets:post.media.map(item=>({ name:item.name, revision:post.studioFiles?.find(f=>f.file===item.file)?.hash || "" })),
      targets:post.targets.map(({account,network,name,handle,id,state,url,at,checked})=>
        ({account,network,name,handle,reference:id,state,url,at,...(checked ? {checked} : {})})),
      outcomes:post.outcomes || [],
    });
    this.decisions.set(post.id,row);
  }

  history(project) {
    return [...this.decisions.values()].filter(row=>row.project===project.id)
      .sort((a,b)=>b.at.localeCompare(a.at));
  }

  rejectPair(project, id, pair) {
    const row = this.decisions.get(id);
    if (row) {
      if (row.type!=="neither" || project.id!==row.project || JSON.stringify(pair)!==JSON.stringify(row.pair))
        throw failure(409,"This decision identifier is already in use.");
      return row;
    }
    const note = {id,project:project.id,at:new Date().toISOString(),type:"neither",pair};
    this.decisions.set(id,note);
    try {this.#save()} catch(err) {this.decisions.delete(id);throw err}
    return note;
  }

  // A human can resolve an ambiguous receipt after checking the destination.
  // Resolution does not submit anything. A fresh draft requires separate approval.
  resolve(id, {account, outcome, checked}) {
    const post = this.#post(id);
    const target = post.targets.find(t=>t.account===account);
    if (post.handing || !target || target.state!=="unknown" || checked!==true ||
        !["published","inbox","absent"].includes(outcome) || (outcome==="inbox" && target.network!=="tiktok"))
      throw failure(409,"Check this destination before resolving the delivery.");
    target.state=outcome==="absent"?"failed":outcome;
    target.checked=new Date().toISOString();
    target.error=outcome==="absent"?"Manually checked and absent.":"";
    this.#changed(post);
    return this.view(post);
  }

  record(project, body, saveMemory) {
    const post=this.#post(body.post);
    if (post.project!==project.id) throw failure(404,"This post is unavailable here.");
    const target=post.targets.find(t=>t.account===body.account);
    if (target?.state!=="published") throw failure(409,"Confirm publication before recording a result.");
    const clean=(v,max,required=false)=>{
      const text=typeof v==="string"?v.trim():"";
      if((required&&!text)||text.length>max) throw failure(400,"Check the result fields.");
      return text;
    };
    const id=clean(body.requestId,80,true);
    const note=clean(body.note,1500,true);
    const source=clean(body.source,300);
    const metric=clean(body.metric,80);
    const value=clean(body.value,80);
    if ((source || metric || value) && !(source && metric && value))
      throw failure(400,"A measurement needs a source, metric and observed value.");
    const data={account:target.account,note,source,metric,value,remember:body.remember===true};
    const prior=post.outcomes?.find(o=>o.id===id);
    if (prior) {
      if (Object.entries(data).some(([k,v])=>prior[k]!==v)) throw failure(409,"This result was already saved.");
      return this.view(post);
    }
    const row={...data,id,at:new Date().toISOString()};
    if (data.remember) {
      const text=[note, metric && [metric,value,source].join(" · "), "Post "+post.id+" · "+target.network+" · "+target.name].filter(Boolean).join("\n");
      row.memoryId=saveMemory({title:"Social result · "+note.slice(0,90),text,kind:"project",by:"you"},{project:project.id}).id;
    }
    (post.outcomes ||= []).push(row);
    this.#changed(post);
    return this.view(post);
  }

  #changed(post) {
    if (post.project && post.targets.length) this.#receipt(post);
    this.#save();
    this.emit("socials", this.view(post));
  }

  // ---------------------------------------------------------------- the key
  /** Your posting key, or "" when there is none here. */
  async key() {
    // A key in the environment is for the checks. It only ever goes to an address on this Mac: never to Zernio.
    if (process.env.ZERNIO_API_KEY) return /^http:\/\/127\.0\.0\.1[:/]/.test(this.base) ? process.env.ZERNIO_API_KEY : "";
    if (keychainOff()) return "";
    // Kept for a minute, so the Keychain is not asked for every little thing. A key Zernio refused is read
    // again every time, so the one you add next is used at once.
    if (this.kept.key && this.kept.key !== this.refused && Date.now() - this.kept.at < 60_000) return this.kept.key;
    this.kept = { key: await readKey(ITEM), at: Date.now() };
    return this.kept.key;
  }

  /** Keep a key you pasted. It is checked with Zernio first: a key Zernio does not take is not kept. */
  async saveKey(given) {
    const key = String(given ?? "").trim();
    if (!key) throw failure(400, "Paste your key first.");
    if (!looksLikeKey(key)) throw failure(400, "That does not look like a key. Copy it again from the posting service's site, under API keys.");
    if (keychainOff()) throw failure(400, "This Mac's Keychain is switched off for this app, so the key cannot be kept.");
    let found = null;
    try {
      found = await new Zernio({ base: this.base, key }).accounts();
    } catch (err) {
      if (err?.status === 401) throw failure(401, "This key was not accepted. Check it on the posting service's site, under API keys.");
      // No connection, or Zernio is busy: that says nothing about the key.
    }
    if (!(await writeKey(ITEM, key))) throw failure(500, "The Mac's Keychain did not keep the key. Try again.");
    this.kept = { key, at: Date.now() };
    this.refused = "";
    if (found) this.known = { ...found, at: Date.now() };
    this.#save();
    return this.about();
  }

  /** Take the key out of the Keychain. What was posted and what is scheduled at Zernio stays as it is. */
  async forgetKey() {
    await removeKey(ITEM);
    this.kept = { key: "", at: 0 };
    this.refused = "";
    return this.about();
  }

  async #service() {
    const key = await this.key();
    if (!key) throw failure(400, NO_KEY);
    if (key === this.refused) throw failure(401, REFUSED);
    return new Zernio({ base: this.base, key });
  }

  /** Your accounts, read from Zernio when what is known is older than five minutes (or `fresh`). */
  async #accounts({ fresh = false } = {}) {
    const key = await this.key();
    if (!key) return this.known;
    if (!fresh && key === this.refused) throw failure(401, REFUSED);
    if (!fresh && this.known.at && Date.now() - this.known.at < 5 * 60_000) return this.known;
    try {
      this.known = { ...(await new Zernio({ base: this.base, key }).accounts()), at: Date.now() };
      this.refused = "";
      this.#save();
    } catch (err) {
      if (err?.status === 401) this.refused = key;
      throw err;
    }
    return this.known;
  }

  /**
   * The tab as the page shows it. `state`: "ready", or the one step it needs: "key" (none here yet) or
   * "refused" (Zernio did not take the one that is here). `problem`: why your accounts could not be read now.
   */
  async about({ fresh = false } = {}) {
    if (fresh) this.kept = { key: "", at: 0 };
    const key = await this.key();
    let state = key ? "ready" : "key";
    let problem = "";
    if (key) {
      try {
        await this.#accounts({ fresh });
      } catch (err) {
        if (err?.status === 401) state = "refused";
        else problem = err.message;
      }
    }
    return {
      state,
      problem,
      accounts: key ? this.known.accounts : [],
      more: key ? this.known.more : [],
      networks: Object.entries(NETWORKS).map(([id, net]) => ({ id, name: net.name, most: net.most, media: net.media })),
      look: this.look(),
      posts: [...this.posts.values()].map((post) => this.view(post)).reverse(),
    };
  }

  // ---------------------------------------------------------------- TikTok's trending tracks
  /**
   * TikTok's trending commercial tracks for a country, read through one of your TikTok accounts: what the editor
   * lists to pick a sound from. Kept for ten minutes. Gives { account, country, tracks }.
   */
  async music({ account, country } = {}) {
    const { accounts } = await this.#accounts().catch(() => this.known);
    const mine = accounts.find((one) => one.id === String(account || "") && one.network === "tiktok");
    if (!mine) throw failure(400, "Pick one of your TikTok accounts.");
    const place = /^[a-z]{2}$/i.test(String(country || "")) ? String(country).toUpperCase() : "US";
    const key = `${mine.id} ${place}`;
    const kept = this.tracks.get(key);
    if (kept && Date.now() - kept.at < 10 * 60_000) return { account: mine.id, country: place, tracks: kept.tracks };
    const service = await this.#service();
    let tracks;
    try {
      tracks = await service.music(mine.id, place);
    } catch (err) {
      if (err?.status === 401) this.refused = service.key;
      throw err;
    }
    this.tracks.set(key, { tracks, at: Date.now() });
    return { account: mine.id, country: place, tracks };
  }

  // ---------------------------------------------------------------- what TikTok says an account may do
  /**
   * What TikTok says one of your TikTok accounts may do, for pictures ("photo") or a video: its nickname, whether
   * TikTok takes more posts from it now, who may see a post, which interactions are left on in the TikTok app, and
   * which promotion labels it has (server/socials-zernio.mjs). TikTok asks an app to read it before it shows a post
   * screen. Kept for a minute. Gives { account, kind, name, more, seenBy, comment, duet, stitch, longest, promo }.
   */
  async creator({ account, kind } = {}) {
    const { accounts } = await this.#accounts().catch(() => this.known);
    const mine = accounts.find((one) => one.id === String(account || "") && one.network === "tiktok");
    if (!mine) throw failure(400, "Pick one of your TikTok accounts.");
    const media = kind === "video" ? "video" : "photo";
    const key = `${mine.id} ${media}`;
    const kept = this.creators.get(key);
    if (kept && Date.now() - kept.at < this.creatorMs) return { account: mine.id, kind: media, ...kept.info };
    const service = await this.#service();
    let info;
    try {
      info = await service.creator(mine.id, media);
    } catch (err) {
      if (err?.status === 401) this.refused = service.key;
      throw err;
    }
    this.creators.set(key, { info, at: Date.now() });
    return { account: mine.id, kind: media, ...info };
  }

  // ---------------------------------------------------------------- your LinkedIn numbers
  /**
   * Your LinkedIn numbers: what LinkedIn counts for every post you wrote, sent from here or not, for the last 30
   * days and the 30 before them (server/socials-zernio.mjs). Kept for an hour; `fresh` reads them again. Gives
   * { account, days, from, to, now, before, at, problem: "", words: "" }, or, when they cannot be read,
   * { account, problem, words, now: null, before: null }. `problem`: "key" (no posting key, or it was refused),
   * "account" (no LinkedIn account connected), "reconnect" (LinkedIn has not let the posting service read them),
   * "plan" (the plan there has no numbers), "busy" (it asks to wait), "down" (no answer), "other".
   */
  async linkedin({ fresh = false, accountId = "" } = {}) {
    let choices;
    const withChoice = data => choices ? { ...data, choices } : data;
    const none = (problem, words, account = null) => withChoice({ account, problem, words, now: null, before: null });
    const key = await this.key();
    if (!key) return none("key", NO_KEY);
    const { accounts } = await this.#accounts().catch(() => this.known);
    const candidates = accounts.filter(one => one.network === "linkedin");
    const mine = accountId ? candidates.find(one => one.id === accountId) : candidates[0];
    // Keep the other identities selectable on cache hits and failed reads too.
    if (candidates.length > 1 || (accountId && !mine)) {
      choices = candidates.map(({id,name,handle})=>({id,name,handle}));
      if (!accountId) return none("choose", "Select the LinkedIn account to measure.");
      if (!mine) return none("choose","That account is unavailable. Choose again.");
    }
    if (!mine) return none("account", "Connect LinkedIn first: your numbers come from your own account.");
    const account = { id: mine.id, name: mine.name };
    if (mine.again) return none("reconnect", "The way into LinkedIn was lost. Connect LinkedIn again: your posts stay.", account);
    const kept = this.numbers;
    if (!fresh && kept?.account === mine.id && Date.now() - kept.at < this.linkedinMs) return withChoice(kept.value);
    const day = (ago) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
    const [to, from, first] = [day(0), day(30), day(60)];
    let now;
    let before;
    try {
      const service = await this.#service();
      now = await service.linkedinTotals(mine.id, { from, to });
      before = await service.linkedinTotals(mine.id, { from: first, to: from });
    } catch (err) {
      if (err?.status === 401) {
        this.refused = key;
        return none("key", REFUSED, account);
      }
      if (err?.status === 403) return none("reconnect", "LinkedIn does not let the posting service read your numbers yet. Connect LinkedIn again and allow it there: your posts stay.", account);
      if (err?.status === 402) return none("plan", "Your plan at the posting service has no numbers. They come with its analytics: add it there, then press Refresh.", account);
      if (err?.status === 429) return none("busy", err.message, account);
      if (err instanceof Unreachable) return none("down", "The posting service could not be reached. Press Refresh in a moment.", account);
      return none("other", err.message, account);
    }
    if (Object.values(now).every(v=>v===null)) return none("empty","No metrics returned. Try refreshing later.",account);
    const value = { account, days: 30, from, to, now, before, at: new Date().toISOString(), problem: "", words: "" };
    this.numbers = { account: mine.id, value, at: Date.now() };
    return withChoice(value);
  }

  // ---------------------------------------------------------------- connecting an account
  /**
   * Start connecting an account of `network`. Gives { url }: the network's own page, where Zernio's approved app
   * asks you. Afterwards the browser comes back to this server's own address, with the mark made here.
   */
  async connect(network) {
    if (!NETWORKS[network]) throw failure(400, "That network is not one the tab posts to.");
    if (!this.back) throw failure(500, "This app has no address to come back to after connecting.");
    const service = await this.#service();
    const mark = randomUUID();
    let url;
    try {
      url = await service.connect(network, `${this.back}?state=${mark}`);
    } catch (err) {
      if (err?.status === 401) this.refused = service.key;
      throw err;
    }
    // A mark counts once, for half an hour.
    for (const [old, asked] of this.asked) if (Date.now() - asked.at > 30 * 60_000) this.asked.delete(old);
    this.asked.set(mark, { network, at: Date.now() });
    return { url };
  }

  /**
   * The browser is back from connecting an account. Only a mark this app made counts, and only once. Your accounts
   * are read again, and the open pages are told. Gives { name, handle }: the network and the account that came.
   * `error`, `words`: Zernio's word for why it did not connect, and its sentence.
   */
  async connected({ state, account = "", error = "", words = "" }) {
    const asked = this.asked.get(String(state || ""));
    if (!asked) throw failure(400, "This is not a connection this app started, or it was finished already. Press Connect in the Socials tab again.");
    this.asked.delete(String(state));
    const net = NETWORKS[asked.network];
    if (error) throw failure(400, NOT_CONNECTED[error] || `${net.name} was not connected: ${words || error}.`);
    const { accounts } = await this.#accounts({ fresh: true });
    this.emit("socials", { accounts: true });
    const came = accounts.find((one) => one.id === String(account || ""));
    return { name: net.name, handle: came?.handle || "" };
  }

  // ---------------------------------------------------------------- posts
  #post(id) {
    const post = this.posts.get(id);
    if (!post) throw failure(404, "That post is not here any more.");
    return post;
  }

  /** Which list a post is in: "draft", "scheduled" (Zernio holds it for its time) or "posted" (out, or on its way). */
  #where(post) {
    if (!post.targets.length) return post.verdict === "no" ? "declined" : "draft";
    return post.when && post.targets.some((target) => ["handing", "scheduled"].includes(target.state)) ? "scheduled" : "posted";
  }

  /** A post as the page gets it. A draft says what is in the way of posting it. */
  view(post) {
    return {
      id: post.id,
      text: post.text,
      media: post.media.map((item) => ({ project: item.project, file: tilde(item.file), name: item.name, kind: item.kind })),
      to: post.to,
      options: post.options,
      by: post.by,
      verdict: post.verdict || "",
      where: this.#where(post),
      when: post.when,
      createdAt: post.createdAt,
      updatedAt: post.updatedAt,
      sentAt: post.sentAt,
      targets: post.targets.map(({ account, network, name, handle, state, url, error }) => ({ account, network, name, handle, state, url, error })),
      problems: post.targets.length ? [] : problemsOf(post, this.known.accounts),
      // The network it was written for (the tab shows it there, also before an account is connected).
      ...(post.for ? { for: post.for } : {}),
      // Its plan, when it has one: the kind of TikTok it is, the hook, a script or slides, a sound idea. A slide made
      // in the template says whether its drawing is the slide as it is now (`fresh`).
      ...(post.plan ? { plan: this.#planView(post.plan) } : {}),
      ...(post.project ? { project: post.project } : {}),
      ...(post.sourceRoom ? { sourceRoom: post.sourceRoom } : {}),
      ...(post.outcomes ? { outcomes: post.outcomes } : {}),
      version: post.version || post.updatedAt,
      ...(post.studioReview ? { studioReview: post.studioReview,
        replaced: Boolean(post.studioReview.pair && (post.media.length!==1 || post.media[0].file!==post.studioFiles?.[0]?.file)) } : {}),
      // An agent's draft: what it is about, and the answer that made it.
      ...(post.about ? { about: aboutView(post.about), made: post.made } : {}),
    };
  }

  /** The real place of a post's file, or null when it is gone or not inside its project's folder. */
  #inside(item) {
    try {
      const project = this.store.projects.get(String(item?.project || ""));
      const folder = fs.realpathSync(this.store.folderOf(project));
      // An agent names a file by its place inside the project's folder (where it works): that is found too.
      const given = untilde(String(item.file || ""));
      const file = fs.realpathSync(path.isAbsolute(given) ? given : path.resolve(folder, given));
      return file.startsWith(folder + path.sep) && fs.statSync(file).isFile() ? file : null;
    } catch {
      return null;
    }
  }

  /** Write a draft down, or change one (`id`). Nothing is posted. */
  async save(fields = {}, id = "", by = "you", studioReview = null) {
    const since = this.on();
    if (!since) throw failure(409, "Socials is off. No draft was saved.");
    // Never pause between a version check and the durable update.
    // Unaddressed text drafts have no provider work. Keep the schedule's final
    // approval check and the private disk write in a single event-loop turn.
    const localText = !id && fields.project && !fields.plan && !fields.for &&
      Array.isArray(fields.to) && !fields.to.length && Array.isArray(fields.media) && !fields.media.length;
    if (!localText && !studioReview && !this.posts.get(id)?.studioReview) await this.#accounts().catch(() => {});
    if (this.on() !== since) throw failure(409, "Socials was switched off. No draft was saved.");
    const before = id ? this.#post(id) : null;
    if (before && fields.expectedVersion !== undefined && fields.expectedVersion !== (before.version || before.updatedAt))
      throw failure(409, "This draft changed in another window. Reopen it before saving.");
    if (before?.targets.length) throw failure(409, "That one is not a draft any more.");
    const text = String(fields.text ?? before?.text ?? "");
    if ([...text].length > 5000) throw failure(400, "That is longer than any network takes: 5000 letters at most.");
    const to = fields.to === undefined && before ? before.to : [...new Set((Array.isArray(fields.to) ? fields.to : []).map(String))].slice(0, 20);
    // Its plan (web/socials-rules.js): left out, it stays as it is; null, or what is no plan, takes it off.
    const plan = fields.plan === undefined ? before?.plan : planOf(fields.plan);
    // Slides made in the template (web/slide-rules.js): their pictures are found in their projects, each keeps its
    // drawing while it is the same slide, and the post's pictures are those drawings, in the order of the slides.
    const made = madeOf(plan);
    const project = this.#projectFor(before, fields, plan);
    if (before?.project && fields.project && fields.project!==before.project) throw failure(409,"Reopen the draft in its original project.");
    if (fields.sourceRoom && (!project || this.store.rooms?.get(fields.sourceRoom)?.project !== project))
      throw failure(409, "The source chat must belong to this project.");
    const drawnBefore = this.#drawings(before);
    if (made && before?.studioReview && plan.slides.some(slide => slide.pictures?.some(pic => pic.project && pic.project !== project)))
      throw failure(400, "Choose slide pictures from this draft's project.");
    if (made) this.#fill(plan, project, before?.plan);
    const media =
      made
        ? []
        : fields.media === undefined && before
        ? before.media
        : (Array.isArray(fields.media) ? fields.media : []).map((item) => {
            if ((studioReview || before?.studioReview) && item?.project !== project) throw failure(400, "Choose media from this draft's project.");
            const file = this.#inside(item);
            if (before?.studioFiles?.some(saved => saved.file === untilde(String(item.file)) && saved.file !== file))
              throw failure(409, "A saved Studio file moved. Review it again before publishing.");
            if (!file) throw failure(400, "That file is gone, or it is outside its project's folder.");
            const kind = mediaKindOf(file);
            if (!kind) throw failure(400, `${path.basename(file)} is not a picture or a video the tab can post.`);
            return { project: String(item.project), file, name: path.basename(file), kind };
          });
    // As many as the network that takes the most (TikTok, web/socials-rules.js): each network says its own limit.
    if (media.length > 35) throw failure(400, "A post takes up to 35 pictures.");
    const options = { tiktok: tiktokOf(fields.options?.tiktok ?? before?.options?.tiktok) };
    // Which network it is written for. An agent's draft keeps the one it was asked for.
    const net = before?.about ? before.for : NETWORKS[fields.for] ? fields.for : before?.for || "";
    const now = new Date().toISOString();
    const post = before ? { ...before, text, to, media, options, updatedAt: now } : { id: randomUUID(), text, to, media, options, by, when: "", sentAt: "", createdAt: now, updatedAt: now, targets: [] };
    if (!before && fields.sourceRoom) post.sourceRoom = fields.sourceRoom;
    post.version = randomUUID();
    if (before) {
      post.edited = true;
      delete post.verdict;
      delete post.verdictAt;
    }
    if (net) post.for = net;
    if (project) post.project = project;
    if (plan) post.plan = plan;
    else delete post.plan;
    if (made) {
      post.media = this.#drawnMedia(post);
      // The outro picture you pick is kept for your next carousels; an agent's only while none is kept yet.
      const outro = plan.slides.find((slide) => slide.kind === "outro" && slide.pictures?.length)?.pictures[0];
      if (outro && (by === "you" || !this.saved.outro)) this.saved.outro = { project: outro.project, file: outro.file };
    }
    // Provenance comes only from the local Studio handoff, never from browser-supplied post fields.
    if (studioReview) {
      post.studioReview = studioReview;
      // Source history is separate from editable media. Reordering never changes which bytes are expected.
      post.studioFiles = media.map(({file}, i) => ({ file, hash:studioReview.assets[i].sha256, revision:fileRevision(fs.statSync(file)) }));
    }
    this.posts.set(post.id, post);
    try {
      this.#save();
    } catch (error) {
      if (before) this.posts.set(post.id, before);
      else this.posts.delete(post.id);
      throw error;
    }
    this.#drop(drawnBefore);
    this.emit("socials", this.view(post));
    return this.view(post);
  }

  /** An earlier handoff may already have been edited. Retry that request without replacing any work. */
  studioDraft(requestId, fingerprint) {
    for (const post of this.posts.values()) {
      if (post.studioReview?.requestId !== requestId) continue;
      if (post.studioReview.fingerprint !== fingerprint) throw failure(409, "That request was used for another Studio draft.");
      return this.view(post);
    }
    return null;
  }

  /**
   * A draft an agent wrote, about something a feed showed (server/socials-writers.mjs). It is a draft like any
   * other: nothing is posted. It is addressed to your accounts on the network it was written for.
   * `about`: what the feed showed. `made`: { room, message }, the answer it was taken from. `plan`: the plan the
   * agent wrote for it, when it wrote one.
   */
  async written({ text, by, network, about, made, plan = null, project = "" }) {
    const { accounts } = await this.#accounts().catch(() => this.known);
    const now = new Date().toISOString();
    const candidates = accounts.filter(account=>account.network===network);
    const to = candidates.length===1 ? [candidates[0].id] : [];
    const post = { id: randomUUID(), text: [...String(text)].slice(0, 5000).join(""), to, media: [], options: { tiktok: tiktokOf() }, by, for: network, about, made, when: "", sentAt: "", createdAt: now, updatedAt: now, targets: [] };
    const clean = planOf(plan);
    if (clean) post.plan = clean;
    // The editor draws slide pictures in the destination project. Legacy requests
    // without a destination keep the writer chat's project.
    if (madeOf(clean)) for (const slide of clean.slides) delete slide.pictures;
    const room = made?.room ? this.store.rooms?.get?.(made.room) : null;
    const destination = project || room?.project;
    if (destination && this.store.projects.has(destination)) post.project = destination;
    else if (project) throw failure(400, "The draft’s project is unavailable. Open the writer chat to recover the text.");
    this.posts.set(post.id, post);
    this.#changed(post);
    return this.view(post);
  }

  /** What an agent's draft was written about, by whom and for which network. Nothing: you wrote it yourself. */
  writtenAbout(id) {
    const post = this.#post(id);
    return post.about ? { by: post.by, network: post.for, about: post.about, project:post.project } : null;
  }

  /**
   * Make a fresh draft only for confirmed failures or cancellations.
   * Resolve ambiguous delivery first. This never posts anything.
   */
  async again(id) {
    const post = this.#post(id);
    if (post.targets.some((target) => LIVE.includes(target.state))) throw failure(409, "It is still on its way. Wait until it is over.");
    if (post.targets.some(target=>target.state==="unknown")) throw failure(409,"Confirm delivery at the destination first.");
    const left = post.targets.filter((target) => !ARRIVED.includes(target.state));
    const missed = left.map((target) => target.account);
    if (!missed.length) throw failure(409, post.targets.length ? "All of that one went out." : "That one is a draft already.");
    const now = new Date().toISOString();
    const copy = { id: randomUUID(), text: post.text, to: missed, media: post.media.map((item) => ({ ...item })), options: structuredClone(post.options), by: post.by, when: "", sentAt: "", createdAt: now, updatedAt: now, targets: [] };
    // It is for a network it still has to reach: the one it was written for, when that is among them.
    const nets = left.map((target) => target.network);
    copy.for = nets.includes(post.for) ? post.for : nets[0];
    if (post.plan) copy.plan = structuredClone(post.plan);
    if (post.project) copy.project = post.project;
    if (post.sourceRoom) copy.sourceRoom = post.sourceRoom;
    if (post.studioReview) {
      copy.studioFiles = post.studioFiles;
      copy.studioReview = { ...post.studioReview, requestId:"", fingerprint:"" };
    }
    this.posts.set(copy.id, copy);
    this.#changed(copy);
    return this.view(copy);
  }

  /**
   * Your word on an agent's draft: "good" (write more like it), "no" (not for us: it leaves Drafts, and is kept only
   * to learn from) or "" (none). Only an agent's draft takes it, and only while it is a draft.
   */
  verdict(id, given) {
    const post = this.#post(id);
    if (!post.about) throw failure(400, "Only an agent's draft takes Good or Not for us.");
    if (post.targets.length) throw failure(409, "It is not a draft any more.");
    const word = ["good", "no"].includes(given) ? given : "";
    post.verdict = word;
    post.verdictAt = word ? new Date().toISOString() : "";
    this.#changed(post);
    return this.view(post);
  }

  /**
   * What the agents write by: the newest drafts you marked, at most three you liked and three not for us, those for
   * `network` first. Their words only.
   */
  taste(network, project) {
    const marked = [...this.posts.values()].filter((post) => (!project || post.project===project) && post.about && post.verdict && post.text.trim());
    const newest = (word) =>
      marked
        .filter((post) => post.verdict === word)
        .sort((a, b) => Number(b.for === network) - Number(a.for === network) || (a.verdictAt < b.verdictAt ? 1 : -1))
        .slice(0, 3)
        .map((post) => post.text.trim());
    return { good: newest("good"), no: newest("no") };
  }

  /** Take a post off the list. A draft is gone for good; what is out stays on the networks. */
  remove(id) {
    const post = this.#post(id);
    if (post.targets.some((target) => target.state === "scheduled")) throw failure(409, "It is scheduled. Take it back first.");
    if (post.targets.some((target) => LIVE.includes(target.state))) throw failure(409, "It is on its way. Wait until it is out.");
    if (post.targets.some(target=>target.state==="unknown")) throw failure(409,"Resolve uncertain delivery before removing this receipt.");
    const drawings = this.#drawings(post);
    this.posts.delete(id);
    this.#drop(drawings);
    this.#save();
    this.emit("socials", { id, gone: true });
    return { ok: true };
  }

  /**
   * Post a draft: now, or at `when`. It is checked first, and nothing goes out while something is in the way.
   * `agreed`: you looked at the post and agreed to TikTok's terms (TikTok takes no post without it).
   * The answer comes at once; how each account's post stands is told as it happens.
   */
  async send(id, { when, agreed = false, expectedVersion } = {}) {
    const since = this.on();
    const post = this.#post(id);
    if (post.targets.length) throw failure(409, "That one is not a draft any more.");
    if (expectedVersion !== undefined && expectedVersion !== (post.version || post.updatedAt))
      throw failure(409, "The draft changed. Review the current version before publishing.");
    const snapshot = JSON.stringify(post);
    const service = await this.#service();
    let at = "";
    if (when !== undefined && when !== null && when !== "") {
      const time = Date.parse(String(when));
      if (Number.isNaN(time)) throw failure(400, "Not scheduled. That is not a time.");
      if (time < Date.now() + this.leadMs) throw failure(400, "Not scheduled. Pick a time that is still ahead.");
      at = new Date(time).toISOString();
    }
    const not = at ? "Not scheduled" : "Not posted";
    if (madeOf(post.plan)) {
      const look = this.look();
      if (post.plan.slides.some((slide) => !slide.drawn || slide.drawn.key !== slideKey(slide, look))) throw failure(409, `${not}. The slides are still being drawn: try again in a moment.`);
    }
    const { accounts } = await this.#accounts();
    // What TikTok says each TikTok account may do right now. When TikTok cannot be asked, the post is not held for
    // that: Zernio says what it does not take.
    const creators = {};
    const kind = post.media.some((item) => item.kind === "video") ? "video" : "photo";
    for (const id of post.to) {
      if (accounts.find((one) => one.id === id)?.network !== "tiktok") continue;
      const said = await this.creator({ account: id, kind }).catch((err) => {
        if (err?.status === 401) throw err;
        return null;
      });
      if (said) creators[id] = said;
    }
    // What is in the way, then what you still have to pick (who can watch a TikTok is never a preset).
    const problem = problemsOf(post, accounts, creators)[0] || stillToPick(post, accounts)[0];
    if (problem) throw failure(400, `${not}. ${problem.words}`);
    const consent = agreed === true;
    if (!consent && post.to.some((account) => accounts.find((one) => one.id === account)?.network === "tiktok")) throw failure(400, `${not}. ${AGREE}`);
    if (this.posts.get(id) !== post || JSON.stringify(post) !== snapshot)
      throw failure(409, "The draft changed. Check it before publishing.");
    const files = post.media.map((item) => {
      const file = this.#inside(item);
      if (!file) throw failure(400, `${not}. ${item.name} is gone, or it is outside its project's folder.`);
      const saved = post.studioFiles?.find(one => one.file === item.file);
      if (saved && (file !== saved.file || saved.revision !== fileRevision(fs.statSync(file))))
        throw failure(409, "A saved Studio file changed. Review it again before publishing.");
      return {file, hash:saved?.hash};
    });
    if (post.project && post.edited && !expectedVersion)
      throw failure(409, "This draft was edited. Review the current version before publishing.");
    if (!since || this.on() !== since) throw failure(409, OFF); // switched off while it was being checked
    const now = new Date().toISOString();
    Object.assign(post, { when: at, sentAt: now, updatedAt: now });
    post.targets = post.to.map((account) => {
      const { network, name, handle } = accounts.find((one) => one.id === account);
      // `key`: this post's own key at Zernio. Asked again with it, Zernio hands back the first post.
      return { account, network, name, handle, id: "", key: randomUUID(), state: "handing", url: "", error: "", at: Date.now() };
    });
    post.handing = true;
    this.#changed(post);
    void this.#hand(post, files, service, consent, since);
    return this.view(post);
  }

  /**
   * Hand a post to Zernio: its files first, once, then one post per account. Post now answers how it went: out,
   * failed, or still on its way (then it is followed, see #tick). `since`: what on() said when you sent it. Another
   * answer means that Socials was switched off meanwhile, also when it is on again.
   */
  async #hand(post, files, service, consent, since) {
    const failed = (err) => {
      if (err?.status === 401) this.refused = service.key;
      return String(err?.message || err);
    };
    try {
      let media;
      try {
        media = [];
        for (const {file,hash} of files) {
          if (this.on() !== since) throw new Error(OFF);
          media.push(await service.upload(file, hash, () => {
            if (this.on() !== since) throw new Error(OFF);
          }));
        }
      } catch (err) {
        // A file could not be handed over: nothing goes out half.
        const why = failed(err);
        for (const target of post.targets) Object.assign(target, { state: "failed", error: why });
        return;
      }
      for (const target of post.targets) {
        // Switched off meanwhile: what is out is out, and nothing more goes out.
        if (this.on() !== since) {
          Object.assign(target, { state: "failed", error: OFF });
          continue;
        }
        const what = { account: target.account, network: target.network, text: post.text, media, when: post.when, options: post.options, consent };
        try {
          const sent = await service.post(what, { key: target.key });
          Object.assign(target, { id: sent.id, state: sent.state, url: sent.url, error: sent.error, at: Date.now() });
        } catch (err) {
          // Still no answer: whether it is out is not known here.
          Object.assign(target, { state: err?.unknown ? "unknown" : "failed", error: failed(err) });
        }
        this.#changed(post);
      }
    } finally {
      delete post.handing;
      this.#changed(post);
    }
  }

  /** Take a scheduled post back: Zernio deletes it, and it is a draft again. */
  async cancel(id) {
    const post = this.#post(id);
    const held = post.targets.filter((target) => target.state === "scheduled");
    if (!held.length || post.handing) throw failure(409, "That one is not scheduled.");
    const service = await this.#service();
    try {
      for (const target of held) {
        await service.cancel(target.id);
        target.state = "cancelled";
      }
    } finally {
      // All of it is back: a draft again. Otherwise each account says how it stands.
      if (post.targets.every((target) => target.state === "cancelled")) {
        if(post.project) this.#receipt(post);
        Object.assign(post, {targets:[],when:"",sentAt:"",edited:true,version:randomUUID()});
      }
      post.updatedAt = new Date().toISOString();
      this.#changed(post);
    }
    return this.view(post);
  }

  /** One post as the page gets it, or null when it is gone. */
  one(id) {
    const post = this.posts.get(String(id));
    return post ? this.view(post) : null;
  }

  // ---------------------------------------------------------------- slides made in the template
  /**
   * What slides show of the person's template: the handwritten tag a point carries ("@" and the TikTok handle) and
   * the saved outro picture ({ project, file }, null until one is picked).
   */
  look() {
    const tiktok = this.known.accounts.find((account) => account.network === "tiktok" && account.handle);
    return { tag: tiktok ? `@${tiktok.handle}` : "", outro: this.saved.outro };
  }

  /** A plan as the page and the agents get it: each made slide's drawing says whether it is the slide as it is now. */
  #planView(plan) {
    if (!madeOf(plan)) return plan;
    const look = this.look();
    return { ...plan, slides: plan.slides.map((slide) => (slide.drawn ? { ...slide, drawn: { ...slide.drawn, fresh: slide.drawn.key === slideKey(slide, look) } } : slide)) };
  }

  /** The project a post's drawn slides are kept in: the one it has, the one it is given, or the one its first picture is in. */
  #projectFor(before, fields, plan) {
    if (before?.project) return before.project;
    const given = typeof fields.project === "string" ? fields.project : "";
    if (given && !this.store.projects.has(given)) throw failure(400, "Choose an available project for this draft.");
    if (given) return given;
    const first = madeOf(plan) ? plan.slides.flatMap((slide) => slide.pictures || []).find((one) => one.project && this.store.projects.get(one.project)) : null;
    return first?.project || "";
  }

  /**
   * Make a plan's slides whole: each picture found inside its project (named from inside the post's project when no
   * project is said), and each slide's drawing carried over: the drawing of the same slide, wherever it stood, or,
   * until it is drawn again, the drawing of the slide that stood in its place.
   */
  #fill(plan, project, before) {
    const look = this.look();
    const old = madeOf(before) ? before.slides : [];
    const byKey = new Map(old.filter((slide) => slide.drawn).map((slide) => [slide.drawn.key, slide.drawn]));
    plan.slides.forEach((slide, at) => {
      if (slide.pictures)
        slide.pictures = slide.pictures.map((one) => {
          const where = one.project || project;
          const home = where ? this.store.projects.get(where) : null;
          // Named in full, or from inside its project's folder (as an agent names it). It is kept the way it was
          // named, in full: the same picture keeps the same name, so the slide keeps its key.
          const given = untilde(one.file);
          const full = home ? (path.isAbsolute(given) ? given : path.resolve(this.store.folderOf(home), given)) : "";
          if (!full || !this.#inside({ project: where, file: full })) throw failure(400, `Slide ${at + 1}: ${path.basename(one.file)} is gone, or it is outside its project's folder.`);
          return { project: where, file: tilde(full), ...(one.label ? { label: one.label } : {}) };
        });
      const drawn = byKey.get(slideKey(slide, look)) || old[at]?.drawn;
      if (drawn) slide.drawn = { file: drawn.file, key: drawn.key, over: drawn.over === true };
    });
  }

  /** A made post's pictures: its slides' drawings, in the order of the slides. */
  #drawnMedia(post) {
    if (!post.project || !madeOf(post.plan)) return [];
    return post.plan.slides
      .filter((slide) => slide.drawn)
      .map((slide) => {
        const file = untilde(slide.drawn.file);
        return { project: post.project, file, name: path.basename(file), kind: "picture" };
      });
  }

  /** The drawn files of a post (its slides' drawings), each in full. */
  #drawings(post) {
    return madeOf(post?.plan) ? post.plan.slides.filter((slide) => slide.drawn).map((slide) => untilde(slide.drawn.file)) : [];
  }

  /**
   * Drop drawn files no post shows any more. Only a drawing the app made is dropped: a file inside a project's
   * socials/ folder that no slide and no post's pictures name.
   */
  #drop(files) {
    if (!files.length) return;
    const shown = new Set();
    for (const post of this.posts.values()) {
      for (const file of this.#drawings(post)) shown.add(file);
      for (const item of post.media) shown.add(untilde(String(item.file)));
    }
    for (const file of new Set(files)) {
      if (shown.has(file) || !/\/socials\/[^/]+\/[^/]+\.jpg$/.test(file)) continue;
      const inProject = [...this.store.projects.values()].some((project) => file.startsWith(path.join(this.store.folderOf(project), "socials") + path.sep));
      if (!inProject) continue;
      try {
        fs.unlinkSync(file);
        fs.rmdirSync(path.dirname(file)); // the draft's folder, once it is empty (it stays while it is not)
      } catch {
        // gone already, or the folder still holds another drawing
      }
    }
  }

  /**
   * A slide's drawing, as the page made it (a JPEG): kept in the post's project, under socials/<draft>/. It is taken
   * only while it is the slide as it is now (`key`); the drawing it replaces is dropped. `over`: its words did not fit.
   */
  drawn(id, { at, key, over = false }, bytes) {
    const post = this.#post(id);
    if (post.targets.length) throw failure(409, "That one is not a draft any more.");
    if (!madeOf(post.plan)) throw failure(409, "That draft has no slides to draw.");
    const slide = post.plan.slides[Number(at)];
    if (!slide) throw failure(404, "That slide is gone.");
    if (String(key) !== slideKey(slide, this.look())) throw failure(409, "That slide changed meanwhile: it is drawn again.");
    if (!(bytes?.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)) throw failure(415, "A drawn slide is a JPEG.");
    const project = this.store.projects.get(post.project || "");
    if (!project) throw failure(409, "That draft has no project to keep its slides in.");
    const folder = path.join(this.store.folderOf(project), "socials", post.id);
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, `${String(Number(at) + 1).padStart(2, "0")}-${key}.jpg`);
    fs.writeFileSync(file, bytes);
    const was = slide.drawn ? untilde(slide.drawn.file) : "";
    slide.drawn = { file: tilde(file), key: String(key), over: over === true };
    post.media = this.#drawnMedia(post);
    if (was && was !== file) this.#drop([was]);
    this.#changed(post);
    return this.view(post);
  }

  // ---------------------------------------------------------------- following what is on its way
  /**
   * Look at the posts that are on their way. A scheduled one is left alone until its time has come. One that is out
   * without its address yet is looked at for a while more: TikTok gives the address some minutes later.
   */
  async #tick() {
    if (this.looking || !this.on()) return;
    const due = [];
    for (const post of this.posts.values()) {
      if (post.handing) continue;
      for (const target of post.targets) {
        if (!target.id) continue;
        const waiting = ["sending", "scheduled"].includes(target.state);
        const noAddress = target.state === "published" && !target.url && Date.now() - target.at < this.giveUpMs;
        if (!waiting && !noAddress) continue;
        if (target.state === "scheduled" && Date.now() < Date.parse(post.when)) continue;
        due.push([post, target]);
      }
    }
    if (!due.length) return;
    this.looking = true;
    try {
      const key = await this.key();
      if (!key || key === this.refused) return;
      const service = new Zernio({ base: this.base, key });
      // A few per round, so the looks stay well under what Zernio takes in a minute.
      for (const [post, target] of due.slice(0, 6)) {
        let said;
        try {
          said = await service.look(target.id);
        } catch (err) {
          if (err?.status === 401) this.refused = key;
          if (err?.status !== 404) return; // no news this round: the next one asks again
          said = { state: "sending", url: "", error: "" }; // Zernio does not know it (any more): only the clock says more
        }
        const was = `${target.state} ${target.url} ${target.error}`;
        if (said.state === "published") Object.assign(target, { state: "published", url: said.url, error: "", ...(target.state === "published" ? {} : { at: Date.now() }) });
        else if (target.state === "published") {
          // Out already: only its address was asked for.
        } else if (said.state === "inbox") Object.assign(target, { state: "inbox", error: "" });
        else if (said.state === "failed") Object.assign(target, { state: "failed", error: said.error });
        else {
          // Its time has come and Zernio is at it: from here on it is on its way.
          if (target.state === "scheduled" && said.state === "sending") Object.assign(target, { state: "sending", at: Date.now() });
          const since = target.state === "scheduled" ? Date.parse(post.when) : target.at;
          if (Date.now() - since > this.giveUpMs) Object.assign(target, { state: "unknown", error: UNKNOWN });
        }
        if (was !== `${target.state} ${target.url} ${target.error}`) this.#changed(post);
      }
    } finally {
      this.looking = false;
    }
  }
}
