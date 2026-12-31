// The Studio: make a picture, a video or a sound with words, and with what you add to them, through one of its
// sources.
//
// A source is a place where things are made: Kie with your own key (server/studio-kie.mjs), Higgsfield through
// its own program on this Mac (server/studio-higgsfield.mjs). Each source says whether it is ready and which
// models it has, and makes a job in its own way. Everything else is the same for all of them and lives here.
//
// One job is one order to a source: start it, look every few seconds until it is over, then save the result
// into the project's folder under studio/. Jobs are kept in one small file, so a job that was being made when
// the app restarted is looked up again and not ordered twice.
//
// What you add to the box (pictures, a video, a sound file) are files in the project's folder. A model has
// places for them: where each thing goes is decided in web/studio-fit.js, which the page uses too, so the box
// shows what will be ordered.
//
// No key is ever written to a file here, logged, or sent to the page.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { KieSource, Unreachable } from "./studio-kie.mjs";
import { HiggsfieldSource } from "./studio-higgsfield.mjs";
import { fitOf, problemOf, kindOfFile } from "../web/studio-fit.js";
import { priceOf } from "../web/studio-price.js";
import { writeWhole } from "./write.mjs";

/** For an order that may have arrived. The service's own words stand behind it, but not "could not reach it, try again". */
const maybe = (source, said = "") => `This may have been ordered. Look at ${source?.service || "its service"} before you order it again.${!said || said.startsWith("Could not reach ") ? "" : ` ${said}`}`;
const OFF = "The Studio was switched off before this was ordered.";
const GONE_FOR_MS = 48 * 3600e3;
const keepReceipt = (one) => one.asked || one.orderId || one.retryOf || Date.now() - Date.parse(one.at) < GONE_FOR_MS;
/** What a job came to in credits: what it was said to cost, or what its service charged where that is more. */
const costOf = (job) => job.credits === 0 ? 0 : Math.max(Number(job.estimate?.high ?? job.estimate?.low) || 0, Number(job.credits) || 0);

// ---------------------------------------------------------------- the history, as it is read
// A row can be damaged in what it shows, in what it cost, or in which order it stands for. Each is read by itself: a
// file name that is none costs no charge, and a charge that is none costs no order its name. Whatever is left out here
// is in the copy of the file that is kept (see #save).
const isCost = (value) => Number.isFinite(value) && value >= 0;
const isDate = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
const isWord = (value) => typeof value === "string" && value !== "";
const isPlain = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const STATES = ["waiting", "making", "done", "failed", "stopped"];
/** Which order a row stands for: the page's request, an agent's request, or the job it was a second try of. */
const identityOf = (one) => ({
  ...(isWord(one.orderId) ? { orderId: one.orderId } : {}),
  ...(isWord(one.retryOf) ? { retryOf: one.retryOf } : {}),
  ...(isPlain(one.asked) && isWord(one.asked.id) ? { asked: one.asked } : {}),
});
const hasIdentity = (one) => Object.keys(identityOf(one)).length > 0;
const spoiltIdentity = (one) => ["orderId", "retryOf", "asked"].some((name) => one[name] != null && !(name in identityOf(one)));
const countable = (one) => isWord(one.source) && isDate(one.at) &&
  (one.credits == null ? isCost(one.estimate?.high ?? one.estimate?.low) : isCost(one.credits) && (one.estimate == null || isCost(one.estimate.high ?? one.estimate.low)));

/** A job as the rest of the app can read it. `odd`: something was left out. `lost`: what it cost, or which order it was. */
function readJob(row) {
  const job = { ...row };
  let odd = false;
  const fix = (name, good, instead) => {
    if (row[name] == null || good(row[name])) return;
    odd = true;
    job[name] = instead;
  };
  for (const name of ["project", "model", "modelName", "prompt", "shape", "by", "error"]) fix(name, (value) => typeof value === "string", "");
  for (const name of ["source", "from"]) fix(name, (value) => typeof value === "string", undefined);
  fix("doneAt", (value) => value === "" || isDate(value), "");
  fix("kind", (value) => ["picture", "video", "sound"].includes(value), "picture");
  job.kind ??= "picture";
  fix("seconds", (value) => ["number", "string"].includes(typeof value) && Number.isFinite(Number(value)), undefined);
  fix("settings", (value) => isPlain(value) && Object.values(value).every((one) => !one || typeof one !== "object"), undefined);
  const isFile = (one) => typeof one === "string";
  fix("files", (value) => Array.isArray(value) && value.every(isFile), Array.isArray(row.files) ? row.files.filter(isFile) : []);
  const isGiven = (one) => isPlain(one) && typeof one.file === "string" && [one.kind, one.place].every((word) => word == null || typeof word === "string");
  fix("given", (value) => Array.isArray(value) && value.every(isGiven), Array.isArray(row.given) ? row.given.filter(isGiven) : undefined);
  // How it stands is not known: it may have been ordered, and nothing orders it again by itself.
  const task = row.task == null || ["string", "number"].includes(typeof row.task);
  if (!task) delete job.task;
  if (!STATES.includes(row.state) || !task) Object.assign(job, { state: job.state === "done" ? "done" : "failed", error: "The app could not read how this went.", sent: true, onTheirSide: false });
  const uncounted = Boolean(row.free) && !countable(row);
  if (uncounted) job.free = false;
  fix("credits", isCost, null);
  fix("estimate", (value) => isPlain(value) && isCost(value.high ?? value.low), null);
  if (job.estimate) {
    // Two numbers, and nothing else: what is written beside them would be read as something they are not.
    const known = [job.estimate.low, job.estimate.high].filter(isCost);
    const estimate = { low: Math.min(...known), high: Math.max(...known) };
    if (JSON.stringify(estimate) !== JSON.stringify(job.estimate)) Object.assign(job, { estimate }), (odd = true);
  }
  fix("at", isDate, new Date().toISOString());
  const spoilt = spoiltIdentity(row);
  for (const name of ["orderId", "retryOf", "asked"]) if (!(name in identityOf(row))) delete job[name];
  const lost = uncounted || spoilt || !STATES.includes(row.state) || !task;
  return { job, odd: odd || lost, lost };
}

// The disk can say no for a moment: that is no damage, and nothing may be written over what could not be read. So a
// read that fails is tried again, a file is gone only when its folder does not name it either, and one that makes no
// sense has to be the same on a second look.
const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const listed = (file) => {
  try {
    return fs.readdirSync(path.dirname(file)).includes(path.basename(file));
  } catch (err) {
    if (err.code === "ENOENT") return false;
    throw err;
  }
};
/** What is in a file, or null when it is not there. Throws while that cannot be told. */
function bytesOf(file) {
  for (let tries = 1; ; tries += 1) {
    try {
      return fs.readFileSync(file);
    } catch (err) {
      if (err.code === "ENOENT" && !listed(file)) return null;
      if (tries === 4) throw err;
    }
    nap(40 * tries);
  }
}
const isSame = (a, b) => (a && b ? a.equals(b) : a === b);
/** A file that holds one object: { bytes, value }. No `value`: it is damaged, or not there (`bytes` is null). */
function objectIn(file) {
  let bytes = bytesOf(file);
  for (let tries = 0; tries < 5; tries += 1) {
    if (!bytes) return { bytes };
    try {
      const value = JSON.parse(bytes.toString("utf8"));
      if (isPlain(value)) return { bytes, value };
    } catch {
      // looked at once more
    }
    nap(40);
    const again = bytesOf(file);
    if (isSame(again, bytes)) return { bytes };
    bytes = again;
  }
  throw new Error("it goes on changing");
}
/** Keep a damaged file as it was, beside the one that takes its place. A copy counts by what is in it, not by its name. */
function keepCopy(file, bytes) {
  const name = `${file}.unreadable-${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`;
  for (let n = 1; ; n += 1) {
    const copy = n === 1 ? name : `${name}-${n}`;
    if (fs.existsSync(copy)) {
      if (isSame(fs.readFileSync(copy), bytes)) return;
      continue;
    }
    fs.copyFileSync(file, `${copy}.next`); // with who may read it
    const fd = fs.openSync(`${copy}.next`, "r+");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    if (!isSame(fs.readFileSync(`${copy}.next`), bytes)) throw failure(503, "The Studio's history could not be copied, so it was left alone. Try again.");
    return fs.renameSync(`${copy}.next`, copy);
  }
}

/** The order a row stood for, when the row itself cannot be a job or a receipt any more. What it cost is not known. */
const uncountedReceipt = (one) => ({ state: "gone", ...(isWord(one.id) ? { id: one.id } : {}), ...(isWord(one.project) ? { project: one.project } : {}), ...(isWord(one.source) ? { source: one.source } : {}),
  at: isDate(one.at) ? one.at : new Date().toISOString(), credits: 0, uncounted: true, ...identityOf(one) });

/**
 * The jobs and the receipts of a history. Two different rows with one id are both kept, the second under an id of its
 * own: which of them was charged, or tried again, cannot be told from the id any more (`unsure`).
 */
function readHistory(kept) {
  let odd = false;
  let lost = false;
  const jobs = new Map();
  const gone = [];
  const taken = new Map(); // id -> the row that has it, as it was written
  const placed = (one, row, others) => {
    if (!isWord(one.id)) return one;
    const before = taken.get(one.id);
    const written = JSON.stringify(row);
    if (before === undefined) {
      taken.set(one.id, written);
      return one;
    }
    odd = true;
    if (before === written) return null; // the same row twice
    lost = true;
    let n = 2;
    while (taken.has(`${one.id}-${n}`) || others.has(`${one.id}-${n}`)) n += 1;
    const twin = jobs.get(one.id);
    if (twin) twin.unsure = true;
    taken.set(`${one.id}-${n}`, written);
    return { ...one, id: `${one.id}-${n}`, unsure: true };
  };
  const rows = Array.isArray(kept.jobs) ? kept.jobs : [];
  const receipts = Array.isArray(kept.gone) ? kept.gone : [];
  const ids = new Set([...rows, ...receipts].map((one) => one?.id));
  if (kept.gone !== undefined && !Array.isArray(kept.gone)) odd = lost = true;
  for (const row of rows) {
    if (!isPlain(row) || !isWord(row.id)) {
      odd = lost = true;
      if (isPlain(row) && hasIdentity(row)) gone.push(uncountedReceipt(row));
      continue;
    }
    const read = readJob(row);
    odd ||= read.odd;
    lost ||= read.lost;
    const job = placed(read.job, row, ids);
    if (job) jobs.set(job.id, job);
  }
  for (const row of receipts) {
    // One without a project stands for its request in every project. One whose project makes no sense does too.
    const sound = isPlain(row) && !spoiltIdentity(row) && isDate(row.at) && (row.project == null || typeof row.project === "string") &&
      (row.uncounted === true ? hasIdentity(row) && row.credits === 0 && (row.source == null || isWord(row.source)) : isWord(row.source) && isCost(row.credits));
    if (!sound) odd = lost = true;
    if (!sound && !(isPlain(row) && hasIdentity(row))) continue;
    const receipt = placed(sound ? row : uncountedReceipt(row), row, ids);
    if (receipt) gone.push(receipt);
  }
  return { jobs, gone: gone.filter(keepReceipt), odd, lost };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const tilde = (file) => (file.startsWith(os.homedir()) ? `~${file.slice(os.homedir().length)}` : file);
const untilde = (file) => (file === "~" || file.startsWith("~/") ? path.join(os.homedir(), file.slice(1)) : file);
const failure = (status, message) => Object.assign(new Error(message), { status });
// Cheap identity for a gallery selection. The review also hashes the bytes it actually copies.
export const fileRevision = (stat) => [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");

// What a made thing is, by its file name. The page shows a page live, a picture as it is, a video and a sound
// with a player.
const PAGE_FILE = /\.html?$/i;
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const VIDEO_FILE = /\.(mp4|mov|webm|m4v)$/i;
const SOUND_FILE = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
export const kindOf = (file) => (PAGE_FILE.test(file) ? "page" : PICTURE_FILE.test(file) ? "picture" : VIDEO_FILE.test(file) ? "video" : SOUND_FILE.test(file) ? "sound" : "");
/** What the box takes, said when something else comes. */
const BOX_TAKES = "The box takes pictures (PNG, JPEG, WebP), videos (MP4, MOV) and sound files (MP3, WAV, M4A).";
const A = { picture: "a picture", video: "a video", sound: "a sound file" };
/** No source takes a whole book: words longer than this are not sent, also to a model that states no limit. */
const MOST_WORDS = 100_000;
/** A size in MB, with one place after the point where that says more. */
const megabytes = (bytes) => String(Math.round(bytes / 100_000) / 10);

// A model whose last tries failed on its service's side (5 Dec 2026: Kie's Topaz upscaler, 6 of 6 tries): this many
// failures there in a row, the last one within this time, mark it as failing lately. One success clears it.
const FAILING_AFTER = 2;
const FAILING_FOR_MS = 24 * 3600e3;
// Words in a model's name that say nothing about which model it is.
const PLAIN_WORDS = new Set(["image", "images", "picture", "photo", "video", "sound", "audio", "model", "ai", "kie", "higgsfield", "the", "a", "an", "to", "of", "and", "with", "text", "from"]);
// Words that say which job a model does, whatever its family: an upscaler for an upscaler.
const JOB_WORDS = new Map([["upscale", "upscale"], ["upscaler", "upscale"], ["upscaling", "upscale"], ["background", "background"], ["remover", "background"], ["enhance", "enhance"], ["enhancer", "enhance"]]);
const wordsOf = (model) => `${model.family || ""} ${model.name || model.id || ""}`.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word && !PLAIN_WORDS.has(word));

/**
 * How much two models are alike: 4 the same model (the same words), 3 the same family (its first word, like
 * "Topaz"), 1 the same job (an upscaler for an upscaler), 0 not alike.
 */
function alike(one, other) {
  const a = [...new Set(wordsOf(one))];
  const b = [...new Set(wordsOf(other))];
  if (!a.length || !b.length) return 0;
  if (a.length === b.length && a.every((word) => b.includes(word))) return 4;
  if (a[0] === b[0]) return 3;
  const jobs = new Set(a.map((word) => JOB_WORDS.get(word)).filter(Boolean));
  return b.some((word) => jobs.has(JOB_WORDS.get(word))) ? 1 : 0;
}

/**
 * The ending for a finished file: from its address, or from what the host says it is. A picture with layers comes
 * as an SVG (a model asked for "svg"): kept under any other ending, it would show as a broken picture.
 */
export function endingOf(address, type, kind) {
  const known = ["png", "jpg", "jpeg", "webp", "gif", "svg", "mp4", "mov", "webm", "mp3", "wav", "m4a", "aac", "ogg", "flac"];
  let fromName = "";
  try {
    fromName = path.extname(new URL(address).pathname).slice(1).toLowerCase();
  } catch {
    // not an address: the type decides
  }
  if (known.includes(fromName)) return fromName;
  const fromType = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/svg+xml": "svg", "video/mp4": "mp4", "video/quicktime": "mov", "video/webm": "webm", "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/x-wav": "wav", "audio/mp4": "m4a", "audio/aac": "aac", "audio/ogg": "ogg", "audio/flac": "flac" }[type.split(";")[0].trim()];
  return fromType || { video: "mp4", sound: "mp3" }[kind] || "png";
}

/** A file name from the words you asked with: short, plain letters. */
function nameFrom(prompt) {
  const words = String(prompt).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return (words.length > 40 ? words.slice(0, 40).replace(/-[^-]*$/, "") : words) || "made";
}

export class Studio {
  /**
   * `store`: projects and chats. `emit`: tells the page. `claim(file)`: marks a file as made here, so it is not
   * listed with an agent's answer when both work in one folder. `pageIn(text)`: the whole page in a code block of
   * an answer, if it has one. `programs`: where programs are looked up on this Mac ({ dirs(), path() }).
   * `terminal(name, words, line)`: runs one line of this app's own in a Terminal window you can watch.
   */
  constructor({ home, config = {}, store, emit, claim, pageIn, programs, terminal = () => {} }) {
    this.store = store;
    this.emit = emit;
    this.claim = claim;
    this.pageIn = pageIn;
    this.terminal = terminal;
    this.signInMs = config.signInPollMs ?? 2500; // how often a source is looked at while you sign in, or update its program
    this.signIns = new Map(); // "what:source id" -> timer while a sign-in or an update is under way
    const where = { base: (config.base || "https://api.kie.ai").replace(/\/+$/, ""), uploads: (config.uploads || "https://kieai.redpandaai.co").replace(/\/+$/, "") };
    this.kie = (fields) => new KieSource({ ...fields, where });
    this.pollMs = config.pollMs ?? 2500; // how long between two looks at a job, at first
    this.limitMs = (config.limitSeconds ?? 2400) * 1000; // when a job is given up on
    this.file = path.join(home, "studio.json");
    this.jobs = new Map();
    this.gone = []; // compact receipts survive removal from the wall
    this.lostAt = ""; // when a part of this history could not be read (see accountingLost)
    this.marker = path.join(home, "studio.known");
    // The book of orders: which request, and which second try, went out. It is written before anything is sent, and
    // apart from the history, so damage to one of them does not make an order look new (see #isNew).
    this.bookFile = path.join(home, "studio.orders");
    this.book = null; // { id, whole, orders }. Not `whole`: orders from before it was begun may be missing in it
    this.unread = ""; // why the history cannot be read right now: until it can, nothing is saved or ordered
    this.wanted = false; // the Studio was told to go on with its jobs (see resume)
    this.paused = false; // the Studio is switched off (see pause)
    this.pauses = 0; // how often it was switched off: what was asked for before that is over, also once it is on again
    this.running = new Set(); // the jobs that are being looked after right now
    this.sending = new Set(); // the ones whose order is on its way to their service
    // The sources: the ones that are always there, then the accounts you added (their names only: a key is never here).
    this.sources = new Map([
      ["kie", this.kie({ id: "kie", name: "Kie" })],
      ["higgsfield", new HiggsfieldSource(programs)],
    ]);
    this.added = [];
    this.nextKieId = 2;
    // How each model's tries went on its service ("source|model" -> { ok, failed, streak, at, why }): see failing.
    this.health = new Map();
    this.#load();
  }

  /**
   * Read the history and the book of orders. False while the disk does not give them: `unread` says so, both files
   * are left alone, and it is tried again (see #ready).
   */
  #load() {
    let history, book;
    try {
      book = objectIn(this.bookFile);
      history = objectIn(this.file);
    } catch (err) {
      this.#notRead(err.code || err.message);
      return false;
    }
    const late = Boolean(this.unread); // the page has been told that there is nothing to see
    this.unread = "";
    clearTimeout(this.rereads);
    const before = this.jobs;
    for (const { id } of this.added) this.sources.delete(id);
    Object.assign(this, { jobs: new Map(), gone: [], added: [], health: new Map(), nextKieId: 2, lostAt: "" });
    this.replaces = null; // { bytes }: a file that is not what it was, and goes when the history is saved
    const known = fs.existsSync(this.marker) || book.bytes !== null;
    const kept = history.value;
    if (kept) {
      // Old installations may only contain saved accounts. Do not discard or renumber those.
      const accountsOnly = kept.jobs === undefined && Array.isArray(kept.sources) && !known;
      // One bad row takes nothing else with it. One that cannot be counted stays on the wall, out of the counting:
      // what agents spent on that day is not known then. The file as it was is kept beside the new one.
      const { jobs, gone, odd, lost } = readHistory(kept);
      const sources = Array.isArray(kept.sources) ? kept.sources : [];
      let damaged = odd || (!accountsOnly && !Array.isArray(kept.jobs)) || (kept.sources != null && !(Array.isArray(kept.sources) && kept.sources.every((one) => one?.kind === "kie" && isWord(one.id))));
      if (lost || (!accountsOnly && !Array.isArray(kept.jobs))) this.lostAt = new Date().toISOString();
      else if (kept.accountingLost) {
        // The day it was first seen. One that lies ahead, or is no date, was not written like this.
        const seen = Date.parse(kept.accountingLost);
        this.lostAt = seen <= Date.now() ? String(kept.accountingLost) : new Date().toISOString();
        damaged ||= this.lostAt !== kept.accountingLost;
      }
      if (damaged) this.replaces = { bytes: history.bytes };
      if (Number.isSafeInteger(kept.nextKieId)) this.nextKieId = Math.max(2, kept.nextKieId);
      for (const job of jobs.values()) {
        // A job that failed on its service's side before the app noted that ("Kie could not make it: ...") is one too.
        if (job.state === "failed" && job.task && !job.onTheirSide && / could not make it[:,]/.test(job.error || "")) job.onTheirSide = true;
      }
      this.jobs = jobs;
      this.gone = gone;
      if (isPlain(kept.health)) {
        for (const [key, one] of Object.entries(kept.health)) if (isPlain(one)) this.health.set(key, { ok: 0, failed: 0, ...one, streak: Number(one.streak) || 0, at: isDate(one.at) ? one.at : "", why: typeof one.why === "string" ? one.why : "" });
      }
      // Kept from before there was a record: what the jobs that are still listed say.
      else for (const job of [...this.jobs.values()].sort((a, b) => (a.at < b.at ? -1 : 1))) if (job.task && (job.state === "done" || / could not make it[:,]/.test(job.error || ""))) this.#tried(job, job.state === "done", job.error, job.doneAt || job.at);
      for (const one of sources) {
        if (one?.kind !== "kie" || !isWord(one.id) || this.sources.has(one.id)) continue;
        this.added.push({ id: String(one.id), kind: "kie", name: String(one.name) });
        this.sources.set(one.id, this.kie({ id: one.id, name: one.name, own: true }));
      }
    } else if (history.bytes || known) {
      // Damaged as a whole, or gone. Only a first launch can assume that nothing was spent.
      this.lostAt = new Date().toISOString();
      this.replaces = { bytes: history.bytes };
    }
    this.#openBook(book);
    // Older saves have no counter. Removed accounts can still be referenced
    // by jobs and model history, even after their source row has disappeared.
    const advancePastKieId = id => {
      const number = Number(/^kie-(\d+)$/.exec(id)?.[1]);
      if (Number.isSafeInteger(number)) this.nextKieId = Math.max(this.nextKieId, number + 1);
    };
    for (const id of this.sources.keys()) advancePastKieId(id);
    for (const job of this.jobs.values()) advancePastKieId(job.source);
    for (const key of this.health.keys()) advancePastKieId(key.split("|", 1)[0]);
    // The day the damage was first seen is written down at once. Without it, a file that nobody saves over would be
    // new damage every morning, and agents would ask for each thing for good.
    if (this.replaces) {
      try {
        this.#save();
      } catch {
        // The disk takes nothing: then no order can be written down either, and none is sent (see start).
      }
    }
    if (late) {
      // One that is being looked after goes on as the same job, with what the history says of it.
      for (const id of this.running) if (before.has(id) && this.jobs.has(id)) this.jobs.set(id, Object.assign(before.get(id), this.jobs.get(id)));
      for (const job of [...this.jobs.values()].slice(-200)) this.emit("studio", this.view(job));
      if (this.wanted) this.resume();
    }
    return true;
  }

  /** The history is left alone until it can be read. It is looked at again by itself, and before each order. */
  #notRead(why) {
    this.unread = `The Studio's history cannot be read right now (${why}). Nothing was ordered or changed. The app tries again by itself. The file: ${tilde(this.file)}`;
    clearTimeout(this.rereads);
    this.rereads = setTimeout(() => this.unread && this.#load(), 5000);
    this.rereads.unref?.();
  }

  /** Before anything that orders or saves: is the history there? */
  #ready() {
    if (this.unread && !this.#load()) throw failure(503, this.unread);
  }

  // ---------------------------------------------------------------- the book of orders
  #openBook({ bytes, value }) {
    const good = isWord(value?.book) && Array.isArray(value.orders) && value.orders.every((one) => typeof one === "string");
    // Without a book, a history that is all there names every order. One that lost something may lack some.
    this.book = { id: good ? value.book : randomUUID().slice(0, 8), whole: good ? value.whole === true : !this.lostAt, orders: new Set(good ? value.orders : []), damaged: good ? null : bytes, written: good };
    for (const { orderId, retryOf, project } of [...this.jobs.values(), ...this.gone]) this.#write({ orderId, retryOf, project });
    // The version from before this book was here meanwhile, and ordered: that is added at once.
    if (good && !this.book.written) {
      try {
        this.#saveBook();
      } catch {
        // with the next save: nothing is ordered without one
      }
    }
  }

  /**
   * Write an order into the book. Gives the lines that are new in it. A book that is not whole also names each job
   * that was ordered since it was begun: only of those is it known whether they were tried again.
   */
  #write(job) {
    const lines = [
      ...(job.orderId ? [`order ${job.orderId} ${job.project || ""}`] : []),
      ...(job.retryOf ? [`again ${job.retryOf}`] : []),
      ...(job.id && !this.book.whole ? [`job ${job.id}`] : []),
    ].filter((line) => !this.book.orders.has(line));
    for (const line of lines) this.book.orders.add(line);
    if (lines.length) this.book.written = false;
    return lines;
  }

  #saveBook() {
    if (this.book.written) return;
    if (this.book.damaged) keepCopy(this.bookFile, this.book.damaged);
    writeWhole(this.bookFile, JSON.stringify({ book: this.book.id, whole: this.book.whole, orders: [...this.book.orders] }));
    Object.assign(this.book, { damaged: null, written: true });
  }

  /**
   * A request the history does not know: was it never sent? When the book has it, or cannot tell, it is not sent
   * again. `anew`: what the name of a request has to begin with that was surely made after this no.
   */
  #isNew(key, project, source) {
    const { id, whole, orders } = this.book;
    if (!orders.has(`order ${key} ${project}`) && !orders.has(`order ${key} `) && (whole || key.startsWith(`${id}-`))) return;
    throw Object.assign(failure(409, `This may have been ordered already: a part of the Studio's history is missing. Look at ${this.sources.get(String(source || "kie"))?.service || "its service"} first. If it is not there, press the button again. That is a new order.`), { anew: id });
  }

  /**
   * Is it unknown what agents spent today? A part of the history could not be read today, so it may lack an order of
   * today. The day after nothing of it counts any more. `lostAt` itself stays: a request from before may be missing.
   */
  get accountingLost() {
    return Boolean(this.lostAt) && new Date(this.lostAt).toDateString() === new Date().toDateString();
  }

  /** After a restart: a job that was ordered is looked up again; one that never got as far is over. */
  resume() {
    this.paused = false;
    this.wanted = true;
    for (const job of this.jobs.values()) {
      if (!["waiting", "making"].includes(job.state) || this.running.has(job.id)) continue;
      if (job.task) void this.#run(job);
      else {
        try {
          this.#set(job, { state: "failed", error: job.sent ? maybe(this.sources.get(job.source || "kie")) : "The app was restarted before this was ordered. Try again." });
        } catch {
          // It could not be saved now. It is with the next save, and nothing orders it again meanwhile.
        }
      }
    }
  }

  /**
   * The Studio is switched off: nothing is ordered from here on. What was not ordered yet is over now, also while its
   * files are on their way, and its card says why (so it has "failed": a job you stopped yourself leaves the wall).
   * What was ordered is paid for: it is not looked at while the Studio is off, and is fetched when it is on again.
   */
  pause() {
    this.paused = true;
    this.wanted = false;
    this.pauses += 1;
    for (const job of this.jobs.values()) {
      if (!["waiting", "making"].includes(job.state) || job.task || (job.sent && this.sending.has(job.id))) continue;
      // One that was on its way when the app stopped may have been ordered. It never reads as "not ordered".
      this.#set(job, { state: "failed", error: job.sent ? maybe(this.sources.get(job.source || "kie")) : OFF, doneAt: new Date().toISOString() });
    }
  }

  /** Failure on the service is not a refund. Only a refusal or a confirmed zero releases a reservation. */
  maybePaid(job) {
    return job.credits > 0 || (Boolean(job.sent || job.task) && job.credits !== 0);
  }

  /**
   * The credits agents came to at a source on one day (by this Mac's clock), in jobs you were not asked about. One
   * that failed or was stopped counts too when it may have been charged for: an order whose answer was lost, or one
   * that is stopped and taken off the wall, would otherwise be free to repeat all day.
   */
  spentWithoutAsking(sourceId, day = new Date()) {
    if (this.accountingLost || this.unread) return Infinity;
    const today = (one) => !isDate(one.at) || new Date(one.at).toDateString() === day.toDateString();
    const here = (one) => !one.source || one.source === sourceId;
    const counts = (job) => job.free && (["waiting", "making", "done"].includes(job.state) || this.maybePaid(job));
    const known = (job) => isCost(job.credits ?? job.estimate?.high ?? job.estimate?.low);
    // What is not known, or cannot be, is not nothing: then the sum is not known, and you are asked.
    const spent = [
      ...[...this.jobs.values()].filter((job) => counts(job) && here(job) && today(job)).map((job) => (known(job) ? costOf(job) : NaN)),
      ...this.gone.filter((one) => here(one) && today(one)).map((one) => (one.uncounted ? NaN : one.credits)),
    ];
    return spent.every(isCost) ? spent.reduce((sum, credits) => sum + credits, 0) : Infinity;
  }

  /** The job an agent's request became ({ id, room, agent }), also after a restart. One that is off the list has the state "gone". */
  askedFor(id) {
    if (this.unread) this.#load();
    return [...this.jobs.values()].find((job) => job.asked?.id === id) || this.gone.find((one) => one.asked?.id === id) || null;
  }

  /** A job that was given up on with its number in hand: nobody knows how it went, so it can be looked for again. */
  #lost(job) {
    return job.state === "failed" && Boolean(job.task) && !job.onTheirSide;
  }

  // ---------------------------------------------------------------- the sources
  /** A source by its id, or a plain "no" for the page. */
  #source(id) {
    const source = this.sources.get(String(id || "kie"));
    if (!source) throw failure(404, "There is no such place to make things here.");
    return source;
  }

  /** The sources in the order the page lists them (for the door agents ask through). */
  listed() {
    return this.#listed();
  }

  /** The sources in the order the page lists them: the Kie accounts first, then the others. */
  #listed() {
    return [...this.sources.values()].sort((a, b) => Number(a.kind !== "kie") - Number(b.kind !== "kie"));
  }

  /** Look at a source again now: its program, its sign-in, its models. */
  async check(id) {
    const source = this.#source(id);
    await source.state({ fresh: true, again: true });
    return this.#changed(source);
  }

  /** What one model of a source takes: its shapes, its lengths, whether it starts from a picture. */
  async modelView(id, modelId) {
    const model = await this.#source(id).modelView(String(modelId || ""));
    if (!model) throw failure(404, "That model is not on the list.");
    return model;
  }

  /**
   * A source that works on its own sign-in: its sign-in is started in a Terminal window, where you say yes (it
   * opens your browser). The source is looked at until it is signed in, and the page is told by itself.
   */
  async signIn(id) {
    const source = this.#source(id);
    if (!source.signIn) throw failure(400, `${source.name} has no sign-in of its own. It works with a key.`);
    this.terminal(`sign-in-studio-${source.id}`, [`Signing in to ${source.name}.`, "Say yes in the browser window that opens. Then go back to the app: it updates by itself."], source.signIn);
    await this.#until(source, "signingIn", (state) => state === "ready", 5 * 60_000);
    return { ok: true };
  }

  /**
   * A source whose program is too old to sign in: its maker's own line that updates it is run in a Terminal
   * window, where you see what it does. The line is the source's own, never the page's. The source is looked at
   * until the program is new enough, and the page is told by itself.
   */
  async update(id) {
    const source = this.#source(id);
    const update = await source.update?.();
    if (!update) throw failure(400, `${source.name} has nothing to update here.`);
    this.terminal(`update-studio-${source.id}`, [`Updating ${source.name}'s program.`, `This is ${update.by}'s own line for it:`, `  ${update.line}`], update.line);
    await this.#until(source, "updating", (state) => state !== "old", 10 * 60_000);
    return { ok: true };
  }

  /** Look at a source again and again while a Terminal window works on it: until it is over, or for so long. */
  async #until(source, flag, over, limitMs) {
    const key = `${flag}:${source.id}`;
    clearInterval(this.signIns.get(key));
    const started = Date.now();
    let looking = false;
    source[flag] = true;
    await this.#changed(source);
    const timer = setInterval(async () => {
      if (looking) return;
      looking = true;
      const state = await source.state({ fresh: true }).catch(() => "");
      looking = false;
      if (!over(state) && Date.now() - started < limitMs) return;
      clearInterval(timer);
      this.signIns.delete(key);
      source[flag] = false;
      await this.#changed(source);
    }, this.signInMs);
    timer.unref?.();
    this.signIns.set(key, timer);
  }

  /**
   * What is left at a source, as the source counts it. When the source turns out not to be ready (its key was
   * refused, its sign-in ran out), the page is told about the source too: it then shows the source's one step.
   */
  async credits(id) {
    const source = this.#source(id);
    try {
      return await source.credits();
    } catch (err) {
      if (err?.status === 401) void this.#changed(source);
      throw err;
    }
  }

  /** What the page shows for a source after something about it changed. */
  async #changed(source, more = {}) {
    const view = { ...(await source.view()), ...more };
    this.emit("studio-source", view);
    return view;
  }

  /** Keep the key you pasted for a source that works with a key. */
  async saveKey(id, key) {
    const source = this.#source(id);
    if (!source.saveKey) throw failure(400, `${source.name} does not work with a key.`);
    return this.#changed(source, await source.saveKey(key));
  }

  /** Take a source's key out of the Keychain again. The source then asks for its key. */
  async forgetKey(id) {
    const source = this.#source(id);
    if (!source.forget) throw failure(400, `${source.name} does not work with a key.`);
    await source.forget();
    return this.#changed(source);
  }

  /** One more account of a kind that works with a key, under a name of its own. Nothing is added unless its key is taken. */
  async addSource({ kind, name, key }) {
    this.#ready();
    if (kind !== "kie") throw failure(400, "Only another Kie account can be added this way.");
    // Reserve before awaiting the key so concurrent requests get different
    // IDs. A removed account's project selections must never point to a new one.
    if (this.nextKieId >= Number.MAX_SAFE_INTEGER) throw failure(409, "No more Kie account IDs are available.");
    const n = this.nextKieId++;
    const id = `kie-${n}`;
    const plain = String(name || "").replace(/\s+/g, " ").trim().slice(0, 40) || `Kie ${n}`;
    const source = this.kie({ id, name: plain, own: true });
    const kept = await source.saveKey(key);
    this.sources.set(id, source);
    this.added.push({ id, kind: "kie", name: plain });
    this.#save();
    return this.#changed(source, kept);
  }

  /** Take an account you added away again, with its key. What it made stays. */
  async removeSource(id) {
    this.#ready();
    const source = this.#source(id);
    if (!source.own) throw failure(400, `${source.name} is always here. Only an account you added can be taken away.`);
    await source.forget();
    this.sources.delete(source.id);
    this.added = this.added.filter((one) => one.id !== source.id);
    this.#save();
    this.emit("studio-source", { id: source.id, gone: true });
    return { ok: true };
  }

  // ---------------------------------------------------------------- what the page sees
  view(job) {
    return {
      id: job.id,
      project: job.project,
      source: job.source || "kie",
      kind: job.kind,
      model: job.model,
      modelName: job.modelName || "",
      prompt: job.prompt,
      shape: job.shape,
      seconds: job.seconds,
      settings: job.settings || {},
      // What was added to the box, and the place each thing went to. `from` is the first picture, as before.
      given: (job.given || (job.from ? [{ file: job.from, kind: "picture", place: "" }] : [])).map((one) => ({ file: tilde(one.file), kind: one.kind, place: one.place })),
      from: job.from ? tilde(job.from) : "",
      by: job.by,
      state: job.state,
      error: job.error || "",
      files: (job.files || []).map(tilde),
      // What it was said to cost when it was ordered ({ low, high } credits, where its source lists a price for
      // the whole order), and what the source charged in the end.
      estimate: job.estimate || null,
      credits: job.credits ?? null,
      at: job.at,
      doneAt: job.doneAt || "",
      // A job that failed on its service's side: what to make it with instead, where there is something.
      ...((instead) => (instead ? { instead } : {}))(this.insteadOf(job)),
      // One that has its number and was given up on: its card looks again, and does not order it a second time.
      ...(this.#lost(job) ? { lookAgain: true } : {}),
      ...(job.state === "failed" && job.sent && !job.task ? { uncertain: true } : {}),
    };
  }

  async about() {
    if (this.unread) this.#load();
    return {
      ...(this.unread ? { trouble: this.unread } : {}),
      ...(this.unread || this.book.whole ? {} : { anew: this.book.id }), // see #isNew
      // Where things can be made, each with its state and its models. Never a key. A model that keeps failing on its
      // service's side says so.
      sources: await Promise.all(
        this.#listed().map(async (source) => {
          const view = await source.view();
          return { ...view, models: (view.models || []).map((model) => ((failing) => (failing ? { ...model, failing: failing.words } : model))(this.failing(source.id, model.id))) };
        }),
      ),
      // How many things were made in each project: the Studio's list of projects shows it.
      counts: Object.fromEntries([...this.store.projects.values()].map((project) => [project.id, this.made(project).length])),
      jobs: [...this.jobs.values()].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 200).map((job) => this.view(job)),
    };
  }

  #save() {
    const jobs = [...this.jobs.values()];
    // Bound the wall history independently of outstanding orders and idempotency receipts.
    const durable = (job) => job.free || job.asked || job.orderId || job.retryOf || job.sent || job.task || ["waiting", "making"].includes(job.state);
    if (this.unread) throw failure(503, this.unread);
    if (this.replaces) {
      // Is it still the file that was read? One that was put right, or came back, meanwhile is read and not replaced.
      let now;
      try {
        now = bytesOf(this.file);
      } catch (err) {
        this.#notRead(err.code || err.message);
        throw failure(503, this.unread);
      }
      if (!isSame(now, this.replaces.bytes)) {
        this.#notRead("it was changed by something else");
        throw failure(503, this.unread);
      }
      if (now) keepCopy(this.file, now);
    }
    if ((jobs.some(durable) || this.gone.length) && !fs.existsSync(this.marker)) writeWhole(this.marker, "1");
    if (jobs.some(durable) || this.gone.length || this.lostAt) this.#saveBook();
    writeWhole(this.file, JSON.stringify({
      jobs: jobs.filter((job, i) => i >= jobs.length - 400 || durable(job)),
      gone: this.gone, sources: this.added, accountingLost: this.lostAt,
      nextKieId: this.nextKieId, health: Object.fromEntries(this.health),
    }));
    this.replaces = null;
  }

  // ---------------------------------------------------------------- models that keep failing
  /** How a try of a model went, as its service said it: made, or failed on its side. */
  #tried(job, ok, why = "", at = new Date().toISOString()) {
    const key = `${job.source || "kie"}|${job.model}`;
    const was = this.health.get(key) || { ok: 0, failed: 0, streak: 0, at: "", why: "" };
    this.health.set(key, ok ? { ...was, ok: was.ok + 1, streak: 0, at, why: "" } : { ...was, failed: was.failed + 1, streak: was.streak + 1, at, why: String(why || "").slice(0, 200) });
  }

  /**
   * A model whose last tries failed on its service's side, the last one within a day: { streak, service, why,
   * words }. Null when it is not failing. Its service is not told, and nothing stops you from trying it again.
   */
  failing(sourceId, modelId) {
    const one = this.health.get(`${sourceId}|${modelId}`);
    if (!one || one.streak < FAILING_AFTER || Date.now() - Date.parse(one.at) > FAILING_FOR_MS) return null;
    const service = this.sources.get(sourceId)?.service || sourceId;
    return { streak: one.streak, service, why: one.why, words: `Its last ${one.streak} tries failed on ${service}'s side${one.why ? ` (${one.why.replace(/^.*? could not make it: /, "")})` : ""}` };
  }

  /**
   * What to make it with instead of a model: the same model on another service, or another of its family, or a
   * model of another family for the same job, the most alike first. Never a model that is failing too. Null when
   * there is none.
   */
  insteadFor({ source: sourceId, model: modelId, kind, name = "" }) {
    const mine = this.sources.get(sourceId)?.models().find((one) => one.id === modelId) || { id: modelId, name };
    let best = null;
    for (const source of this.#listed()) {
      for (const model of source.models()) {
        if (model.kind !== kind || (source.id === sourceId && model.id === modelId) || this.failing(source.id, model.id)) continue;
        const score = alike(mine, model);
        // The same model or family on another service comes before another of its family on the same one.
        const rank = score + (score >= 3 && source.id !== sourceId ? 0.5 : 0);
        if (score && rank > (best?.rank || 0)) best = { rank, source, model };
      }
    }
    return best ? { source: best.source.id, sourceName: best.source.name, model: best.model.id, modelName: best.model.name } : null;
  }

  /** For a job that failed on its service's side: what to make it with instead (see insteadFor). */
  insteadOf(job) {
    return job.state === "failed" && job.onTheirSide ? this.insteadFor({ source: job.source || "kie", model: job.model, kind: job.kind, name: job.modelName }) : null;
  }

  /**
   * What a failed job's card offers in place of ordering the same again. One that failed on its service's side is
   * ordered with what insteadOf names: the same files and words. One that was given up on with its number in hand is
   * looked for again with that number: it is the same job, and nothing is ordered.
   */
  async orderInstead(id) {
    return this.#retry(id, true);
  }

  // Both buttons spend the same single retry. Its parent and its replacement change together in one save.
  async #retry(id, changeService, projectId) {
    this.#ready();
    const asked = this.pauses;
    const existing = () => {
      for (const child of this.jobs.values()) {
        if (child.retryOf !== id && child.orderId !== `again-${id}`) continue;
        if (projectId && child.project !== projectId) throw failure(404, "No such job.");
        return this.view(child);
      }
      if (this.gone.some((one) => one.retryOf === id || one.orderId === `again-${id}`)) throw failure(409, "That retry was already ordered and removed.");
    };
    const prior = existing();
    if (prior) return prior;
    const job = this.jobs.get(id);
    if (!job || (projectId && job.project !== projectId)) throw failure(404, "No such job.");
    if (job.state !== "failed") throw failure(409, "Only a failed job can be retried.");
    if (job.sent && !job.task) throw failure(409, "This may have been ordered. Check with the service first.");
    if (this.#lost(job)) {
      this.#set(job, { state: "making", error: "", doneAt: "" });
      void this.#run(job);
      return this.view(job);
    }
    if (job.unsure) throw failure(409, "Two entries of the history had this job's number, so nobody can tell whether it was tried again already. Make it anew from the box.");
    const { whole, orders } = this.book;
    if (orders.has(`again ${id}`) || (!whole && !orders.has(`job ${id}`))) throw failure(409, "This may have been tried again already: a part of the Studio's history is missing. Look at its service first, then make it anew from the box.");
    const instead = changeService ? this.insteadOf(job) : { source: job.source, model: job.model };
    if (!instead) throw failure(409, "There is nothing else here to make this with.");
    const project = this.store.projects.get(job.project);
    if (!project) throw failure(404, "Its project is gone.");
    const given = job.given || (job.from ? [{ file: job.from }] : []);
    const planned = await this.plan(project, {
      source: instead.source, kind: job.kind, model: instead.model, prompt: job.prompt, shape: job.shape, seconds: job.seconds,
      settings: changeService ? undefined : job.settings, given: changeService ? given.map(({ file }) => ({ file })) : given,
    });
    // Pressed twice, or in two windows: checking takes a moment, and the first one of them has made it by now.
    const winner = existing();
    if (winner) return winner;
    if (this.jobs.get(id) !== job || job.state !== "failed") throw failure(409, "That is being made already.");
    return this.start({ ...planned.job, retryOf: id }, asked, job);
  }

  #set(job, fields) {
    Object.assign(job, fields);
    this.#save();
    this.emit("studio", this.view(job));
  }

  // ---------------------------------------------------------------- a file inside a project's folder
  /** The real place of a file, if it sits inside the project's own folder. */
  inside(project, given) {
    return this.#localFile(project, given)?.file || null;
  }

  #localFile(project, given) {
    try {
      const folder = fs.realpathSync(this.store.folderOf(project));
      const file = fs.realpathSync(path.resolve(untilde(String(given || ""))));
      if (!file.startsWith(folder + path.sep)) return null;
      const stat = fs.statSync(file);
      return stat.isFile() ? { file, stat } : null;
    } catch {
      return null;
    }
  }

  /**
   * Bring a file from your disk into the project, to add it to the box: a picture, a video or a sound file.
   * It never overwrites one that is there. The answer says what it is.
   */
  bring(project, givenName, bytes) {
    const plain = path.basename(String(givenName || "picture.png").replace(/\\/g, "/")).replace(/[\u0000-\u001f]/g, "").trim() || "picture.png";
    const kind = kindOfFile(plain);
    if (!kind) throw failure(415, BOX_TAKES);
    if (!bytes.length) throw failure(400, "That file is empty.");
    const folder = path.join(this.store.folderOf(project), "studio", "refs");
    fs.mkdirSync(folder, { recursive: true });
    const { name, ext } = path.parse(plain);
    let file = path.join(folder, plain);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(folder, `${name} ${n}${ext}`);
    fs.writeFileSync(file, bytes);
    this.claim(file);
    return { file: tilde(file), name: path.basename(file), kind };
  }

  /**
   * Keep a picture that was made in the page (the picture editor: a design with your changes, drawn there) on the
   * project's wall. It is written into the project's studio folder and never overwrites a file that is there. It
   * stands on the wall as something you made: nothing was ordered for it, so it has no price and no model.
   */
  keep(project, givenName, bytes, { words = "", exportId = "", maker = "Picture editor" } = {}) {
    this.#ready();
    const plain = path.basename(String(givenName || "picture.png").replace(/\\/g, "/")).replace(/[\u0000-\u001f]/g, "").trim() || "picture.png";
    // It is a picture by what is in it, not only by its name.
    const is = { png: bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), jpg: bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])), webp: bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP" };
    const ending = /\.png$/i.test(plain) ? "png" : /\.jpe?g$/i.test(plain) ? "jpg" : /\.webp$/i.test(plain) ? "webp" : "";
    if (!bytes.length) throw failure(400, "That picture is empty.");
    if (!ending || !is[ending]) throw failure(415, "A picture is kept as a PNG, a JPEG or a WebP.");
    const folder = path.join(this.store.folderOf(project), "studio");
    fs.mkdirSync(folder, { recursive: true });
    if (!fs.realpathSync(folder).startsWith(fs.realpathSync(this.store.folderOf(project)) + path.sep)) throw failure(400, "The Studio folder must be inside this project.");
    if (exportId && !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(exportId)) throw failure(400, "Give the picture export a valid request ID.");
    const { name, ext } = path.parse(plain);
    let file = path.join(folder, plain);
    for (let n = 2; fs.existsSync(file); n++) file = path.join(folder, `${name}-${n}${ext}`);
    const prompt = String(words || "").replace(/\s+/g, " ").trim().slice(0, 300);
    const receiptFile = exportId && path.join(project.dir, "picture-exports", createHash("sha256").update(exportId).digest("hex") + ".json");
    let receipt;
    if (receiptFile) {
      const digest = createHash("sha256").update(JSON.stringify([plain, prompt])).update(bytes).digest("hex");
      if (fs.existsSync(receiptFile)) {
        receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
        if (receipt.digest !== digest) throw failure(409, "This export request has already been used for another picture.");
        file = path.join(folder, receipt.name);
      } else {
        receipt = { digest, name: path.basename(file), id: randomUUID().replace(/-/g, "").slice(0, 12), at: new Date().toISOString() };
        fs.mkdirSync(path.dirname(receiptFile), { recursive: true });
        writeWhole(receiptFile, JSON.stringify(receipt));
      }
    }
    if (fs.existsSync(file)) {
      if (!receipt || !fs.lstatSync(file).isFile() || !fs.readFileSync(file).equals(bytes)) throw failure(409, "The exported picture has changed on disk.");
    } else if (!receipt) {
      fs.writeFileSync(file, bytes, { flag: "wx" });
    } else {
      if (receipt.done) throw failure(409, "The exported picture has moved or was removed. Save a new export.");
      // Stage the bytes first so an interrupted upload cannot leave a partial file at the reserved name.
      const temp = path.join(folder, randomUUID() + ".tmp");
      try {
        fs.writeFileSync(temp, bytes, { flag: "wx", flush: true });
        try {
          fs.linkSync(temp, file);
        } catch (err) {
          if (!["ENOTSUP", "EOPNOTSUPP", "EPERM"].includes(err.code)) throw err;
          // FAT and some network shares support exclusive copying but do not support hard links.
          fs.copyFileSync(temp, file, fs.constants.COPYFILE_EXCL);
        }
      } finally {
        fs.rmSync(temp, { force: true });
      }
    }
    this.claim(file);
    const now = new Date().toISOString();
    const job = {
      id: receipt?.id || randomUUID().replace(/-/g, "").slice(0, 12),
      project: project.id,
      source: "here",
      kind: "picture",
      model: "",
      modelName: maker,
      prompt,
      shape: "",
      seconds: 0,
      settings: {},
      given: [],
      by: "you",
      state: "done",
      error: "",
      task: "",
      files: [file],
      estimate: null,
      credits: null,
      at: receipt?.at || now,
      doneAt: receipt?.at || now,
    };
    if (!receipt?.done) {
      this.jobs.set(job.id, job);
      this.#save();
      if (receiptFile) writeWhole(receiptFile, JSON.stringify({ ...receipt, done: true }));
      this.emit("studio", this.view(job));
    }
    return { job: this.view(job), file: tilde(file), name: path.basename(file), kind: "picture" };
  }

  /**
   * What an order would cost, without sending anything: its price from the source's own list, or, where the source
   * has no list, what its program estimates when asked (Higgsfield's). `price` is null where neither says.
   */
  async quote(project, fields) {
    const planned = await this.plan(project, fields);
    let price = planned.price && planned.price.per === "" ? planned.price : null;
    if (!price) {
      const credits = await this.sources.get(planned.job.source)?.cost?.(planned.job).catch(() => null);
      if (typeof credits === "number") price = { per: "", low: credits, high: credits };
    }
    return { price, usd: planned.usd, sourceName: planned.sourceName };
  }

  // ---------------------------------------------------------------- jobs
  /** Order something: check it, then send it. */
  async order(project, fields) {
    this.#ready();
    const asked = this.pauses;
    const key = fields.requestId;
    if (key == null) return this.start((await this.plan(project, fields)).job, asked);
    if(typeof key!=="string" || !/^[a-zA-Z0-9_-]{12,96}$/.test(key)) throw failure(400,"Invalid Studio request ID.");
    if (key.startsWith("again-")) return this.#retry(key.slice(6), false, project.id);
    // The order of provider fields is immaterial. The order of reference files is not.
    const canonical = JSON.stringify(fields, (_, value) => value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(name=>[name,value[name]]))
      : value);
    const signature=createHash("sha256").update(canonical).digest("hex");
    const existing=()=>{
      // An order whose project could not be read any more may be this one.
      const here = (one) => one.orderId === key && (!isWord(one.project) || one.project === project.id);
      for (const job of this.jobs.values()) if(here(job)) {
        if (!job.project) throw failure(409, "That order was already placed.");
        if (job.orderSignature!==signature) throw failure(409,"This request was used for a different generation.");
        return this.view(job);
      }
      if (this.gone.some(here)) throw failure(409, "That order was already placed and removed.");
      this.#isNew(key, project.id, fields.source);
    };
    const prior=existing();
    if(prior)return prior;
    const {job}=await this.plan(project, fields);
    // Another submission may have finished planning in parallel. start() records
    // the job synchronously before it dispatches any provider work.
    return existing() || this.start({...job,orderId:key,orderSignature:signature},asked);
  }

  /**
   * Check an order and say what it would be, without sending anything: the job as it would be ordered, and what
   * it costs about (`price`, as the box shows it; `usd`: what one credit of its source is worth, where known).
   * `given`: what was added to the box, each { file, place }: a file in this project's folder, and the place
   * of the model it was put in (or none: it finds its own). `from`: one picture, said the old way.
   */
  async plan(project, { source: sourceId, kind, model: modelId, prompt, shape, seconds, from, given, settings, by = "you" }) {
    this.#ready();
    const source = this.sources.get(String(sourceId || "kie"));
    if (!source) throw failure(400, "Pick where to make it: that one is not set up here any more.");
    // Your words, without the spaces around them. They are never cut: how long they may be is checked below.
    const said = String(prompt || "").trim();
    const model = await source.model(String(modelId || ""), kind);
    // Without a model to ask, the first thing missing is still the words.
    if (!model) throw failure(400, said ? "Pick a model from the list." : "Say what to make first.");
    // A model that needs something this app has no way to give says so itself, before anything is sent.
    if (model.cannot) throw failure(400, model.cannot);
    // What was added: files of this project, each a picture, a video or a sound file.
    if (given !== undefined && given !== null && !Array.isArray(given)) throw failure(400, BOX_TAKES);
    const things = (given || (from ? [{ file: from }] : [])).slice(0, 60).map((one) => {
      if (!this.inside(project, one?.file)) throw failure(400, "That file is gone, or it is outside this project's folder.");
      const file = path.resolve(untilde(String(one.file)));
      const what = kindOfFile(file);
      if (!what) throw failure(400, BOX_TAKES);
      return { file, kind: what, place: String(one.place || "") };
    });
    // Where each thing goes in this model, and what the model takes as it is made now.
    const fit = fitOf(model.modes, things);
    const problem = problemOf(fit, model.name, things);
    if (problem) throw failure(400, problem);
    const mode = fit.mode;
    if (!mode) throw failure(400, "Pick a model from the list.");
    // A file bigger than its place takes, as the source says for that place.
    for (const [at, thing] of things.entries()) {
      const most = mode.places.find((one) => one.id === fit.placed[at])?.maxMB || 0;
      const size = fs.statSync(thing.file).size;
      if (most && size > most * 1_000_000) throw failure(400, `${path.basename(thing.file)} is ${megabytes(size)} MB. ${model.name} takes ${A[thing.kind]} of up to ${most} MB.`);
    }
    const words = mode.words ? said : ""; // a model that takes no words gets none
    if (!words && mode.words === "required") throw failure(400, "Say what to make first.");
    // How long the words may be is the model's own limit, where its source states one. Words that are too long
    // are said to be too long before anything is sent: an order with half the words is not what was asked for.
    const count = (n) => n.toLocaleString("en-US");
    if (words.length > MOST_WORDS) throw failure(400, `These words are ${count(words.length)} characters long. That is more than can be sent: shorten them.`);
    if (mode.wordsMost && words.length > mode.wordsMost) throw failure(400, `${model.name} takes words of up to ${count(mode.wordsMost)} characters. Yours are ${count(words.length)}: shorten them, or pick a model that takes more.`);
    // The model's own settings: only what you picked is kept. "Auto" and a setting it does not have are let go.
    const picked = {};
    for (const setting of mode.settings) {
      const value = String(settings?.[setting.id] ?? "");
      if (!value) continue;
      if (!setting.choices.some((choice) => choice.id === value)) throw failure(400, `${model.name} has no "${value.slice(0, 40)}" for ${setting.name}. Pick it again.`);
      picked[setting.id] = value;
    }
    if (!(await source.ready())) throw failure(400, source.notReady);
    const length = mode.seconds.includes(Number(seconds)) ? Number(seconds) : mode.second;
    // What it will cost about, as the box showed it: kept with the job where it is a price for the whole order.
    const price = priceOf(model.prices?.[fit.way], { settings: mode.settings, picked, seconds: length, given: things, chars: words.length });
    const job = {
      id: randomUUID().replace(/-/g, "").slice(0, 12),
      project: project.id,
      source: source.id,
      kind: model.kind,
      model: model.id,
      modelName: model.name,
      prompt: words,
      shape: mode.shapes.includes(shape) ? shape : mode.shape,
      seconds: length,
      settings: picked,
      given: things.map((thing, at) => ({ file: thing.file, kind: thing.kind, place: fit.placed[at] })),
      from: things.find((thing) => thing.kind === "picture")?.file || "",
      by,
      state: "waiting",
      error: "",
      task: "",
      files: [],
      estimate: price && price.per === "" ? { low: price.low, high: price.high } : null,
      credits: null,
      at: new Date().toISOString(),
      doneAt: "",
    };
    // What was set, in the words the box uses for it: "4K", "Sound on".
    const settingsWords = mode.settings
      .filter((one) => one.id in picked)
      .map((one) => {
        const choice = String(one.choices.find((item) => item.id === picked[one.id])?.name || picked[one.id]).split(" - ")[0];
        return one.switch ? `${one.name} ${choice.toLowerCase()}` : choice;
      });
    return { job, price, usd: model.prices?.usd || 0, sourceName: source.name, settingsWords };
  }

  /**
   * Send an order that was checked (see plan). From here on it is a job like any other. `asked`: how often the Studio
   * had been switched off when it was asked for. Checking takes a moment, and a switch in that moment ends it.
   */
  start(job, asked = this.pauses, parent = null) {
    if (this.paused || asked !== this.pauses) throw failure(409, OFF);
    this.#ready();
    job.at = new Date().toISOString();
    const receipts = this.gone;
    const lines = this.#write(job); // it is in the book before it can be sent
    if (parent) this.#retire(parent);
    this.jobs.set(job.id, job);
    try {
      this.#save();
    } catch (error) {
      this.jobs.delete(job.id);
      this.gone = receipts;
      if (parent) this.jobs.set(parent.id, parent);
      // It was not sent. A book that cannot be put right now is with the next save.
      for (const line of lines) this.book.orders.delete(line);
      this.book.written = false;
      try {
        this.#saveBook();
      } catch {
        // the disk takes nothing
      }
      throw error;
    }
    if (parent) this.emit("studio", { id: parent.id, gone: true, project: parent.project });
    void this.#run(job);
    return this.view(job);
  }

  /** Stop looking at a job. The service may still finish it on its side; here nothing is saved. */
  stop(id) {
    const job = this.jobs.get(id);
    if (!job) throw failure(404, "No such job.");
    if (["waiting", "making"].includes(job.state)) this.#set(job, { state: "stopped", doneAt: new Date().toISOString() });
    return this.view(job);
  }

  /** Take a job that is over off the list. What it made stays in the folder. */
  remove(id) {
    const job = this.jobs.get(id);
    if (!job) throw failure(404, "No such job.");
    if (["waiting", "making"].includes(job.state)) throw failure(409, "Stop it first.");
    const receipts = this.gone;
    this.#retire(job);
    try {
      this.#save();
    } catch (error) {
      this.jobs.set(id, job);
      this.gone = receipts;
      throw error;
    }
    this.emit("studio", { id, gone: true, project: job.project });
    return { ok: true };
  }

  #retire(job) {
    this.jobs.delete(job.id);
    if (job.free || job.asked || job.orderId || job.retryOf) {
      const { id, project, source, at, asked, orderId, retryOf } = job;
      const credits = job.free && (job.state === "done" || this.maybePaid(job)) ? costOf(job) : 0;
      this.gone = [...this.gone.filter(keepReceipt), { state: "gone", id, project, source, at, credits, asked, orderId, retryOf }];
    }
  }

  // Billing is independent of whether we can fetch the file, including a response after Stop or Remove.
  #bill(job, { credits, state }) {
    if (!Number.isFinite(credits) || credits < 0 || (credits === 0 && state === "making")) return;
    if (job.credits != null && credits <= job.credits) return;
    job.credits = credits;
    if (!this.jobs.has(job.id)) {
      const receipt = this.gone.find((one) => one.id === job.id);
      if (!receipt || !job.free) return;
      receipt.credits = costOf(job);
    }
    this.#save();
  }

  /**
   * Write a result under a name nobody has: a file that is there is never written over. The one exception needs no
   * writing: this very result, from a try that was cut off before it was on the list.
   */
  #place(job, folder, name, ending, bytes, mine) {
    for (let n = 1; ; n += 1) {
      const file = path.join(folder, `${name}${n > 1 ? `.${n}` : ""}.${ending}`);
      try {
        fs.writeFileSync(file, bytes, { flag: "wx" });
        return file;
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
      }
      const taken = mine.includes(file) || [...this.jobs.values()].some((other) => other !== job && (other.files || []).includes(file));
      if (!taken && fs.statSync(file).isFile() && isSame(fs.readFileSync(file), bytes)) return file;
    }
  }

  async #run(job) {
    if (this.running.has(job.id)) return; // it is being looked after already
    this.running.add(job.id);
    try {
      await this.#go(job);
    } finally {
      this.running.delete(job.id);
      // Switched off and on again while its last look was under way: it goes on.
      if (!this.paused && job.task && ["waiting", "making"].includes(job.state)) void this.#run(job);
    }
  }

  async #go(job) {
    const asked = this.pauses;
    const wanted = () => ["waiting", "making"].includes(job.state);
    const live = () => wanted() && !this.paused && this.pauses === asked;
    const source = this.sources.get(job.source || "kie");
    let go = null; // one go at this job with its source
    try {
      const project = this.store.projects.get(job.project);
      if (!project) throw new Error("Its project is gone.");
      if (!source) throw new Error("Where this was being made is not set up here any more.");
      if (!job.task) {
        go = await source.open();
        if (!live()) return;
        const model = await source.model(job.model);
        if (!model) throw new Error("That model is not on the menu any more.");
        if (!live()) return;
        this.#set(job, { state: "making" });
        this.sending.add(job.id); // an order that is on its way cannot be called back: its number is waited for
        let task = "";
        try {
          // The source says when the order itself goes out. From that moment it may be paid for, and that is kept on
          // the disk first: whatever happens next (no answer, a restart), it never reads as "not ordered".
          task = await go.start(job, model, live, () => this.#set(job, { sent: true }), (bill) => this.#bill(job, bill));
        } catch (err) {
          // `never`: it is known that nothing was ordered. Whatever else went wrong, the order may be there.
          if (err?.never) job.sent = false;
          throw job.sent ? new Error(maybe(source, err?.message)) : err;
        } finally {
          this.sending.delete(job.id);
        }
        if (!wanted()) return; // you stopped it, or the Studio was switched off before the order went out
        this.#set(job, { task }); // kept also when the Studio was switched off meanwhile: it is paid for
        if (!live()) return;
      } else if (job.state !== "making") this.#set(job, { state: "making" });

      const away = `${source.service} cannot be reached right now. This was ordered: the app keeps looking for it.`;
      const giveUp = Date.now() + this.limitMs;
      let wait = this.pollMs;
      let misses = 0;
      for (;;) {
        if (!live()) return;
        await sleep(wait);
        wait = Math.min(Math.round(wait * 1.25), this.pollMs * 4);
        if (!live()) return;
        let seen;
        const got = []; // the finished files
        try {
          go ||= await source.open();
          if (!live()) return;
          seen = await go.look(job.task);
          this.#bill(job, seen);
          if (seen.state === "done") for (const address of seen.addresses.slice(0, 4)) {
            if (!live()) return;
            got.push({ address, ...(await go.result(address)) });
          }
        } catch (err) {
          // It is paid for, so a connection that is away does not end it: it is looked for until its time is over, and
          // its card says so meanwhile. The misses count as well: a Mac that wakes up has no connection at first.
          if (!(err instanceof Unreachable)) throw err;
          if (++misses > 6 && Date.now() > giveUp) throw new Error(`This was ordered, but ${source.service} could not be reached, so the app stopped looking. ${source.later}`);
          if (live() && job.error !== away) this.#set(job, { error: away });
          continue;
        }
        if (!live()) return;
        misses = 0;
        if (job.error) this.#set(job, { error: "" });
        if (seen.state === "failed") {
          // It failed on the service's side: remembered for this model (see failing), and its card offers another.
          this.#tried(job, false, seen.why);
          job.onTheirSide = true;
          throw new Error(seen.why ? `${source.service} could not make it: ${String(seen.why).slice(0, 200)}` : `${source.service} could not make it, and did not say why.`);
        }
        if (seen.state === "done") {
          if (!got.length) throw new Error(`${source.service} said it is done, but sent no file.`);
          const folder = path.join(this.store.folderOf(project), "studio");
          fs.mkdirSync(folder, { recursive: true });
          const files = [];
          for (const [i, { address, bytes, type }] of got.entries()) {
            const file = this.#place(job, folder, `${nameFrom(job.prompt)}-${job.id.slice(0, 6)}${i ? `-${i + 1}` : ""}`, endingOf(address, type, job.kind), bytes, files);
            this.claim(file);
            files.push(file);
          }
          this.#tried(job, true);
          return this.#set(job, { state: "done", files, doneAt: new Date().toISOString() });
        }
        if (Date.now() > giveUp) throw new Error(`This was ordered, but it took too long, so the app stopped looking. ${source.later}`);
      }
    } catch (err) {
      // The source hears it too: a key it refused, a sign-in that ran out. When that changes it, the page is told.
      if (go?.failed?.(err)) void source.view().then((view) => this.emit("studio-source", view));
      // An order that went wrong while the Studio is off says so too: nobody could tell why any more once it is on again.
      if (live() || (wanted() && !job.task)) this.#set(job, { state: "failed", error: String(err?.message || err).slice(0, 300), doneAt: new Date().toISOString() });
    }
  }

  // ---------------------------------------------------------------- everything made in a project
  /**
   * What was made in a project, newest first: by the Studio (pictures and videos), and by agents in its chats
   * (pages, pictures, videos, and a whole page in a code block of an answer). A file is listed once, with the
   * newest thing that made it. A file that is gone is not listed. What the Studio made says what it cost: the
   * credits its source charged, what was said before it was made, and what a credit is worth in dollars there.
   */
  made(project, limit = 300) {
    const byFile = new Map(); // the real place of a file -> the newest item for it
    const blocks = [];
    const keep = (item, local) => {
      const before = byFile.get(local.file);
      if (!before || before.ts < item.ts) byFile.set(local.file, { ...item, revision: fileRevision(local.stat) });
    };
    const refs = path.join(this.store.folderOf(project), "studio", "refs") + path.sep;

    for (const job of this.jobs.values()) {
      if (job.project !== project.id || job.state !== "done") continue;
      // Jobs from before the sources were named carry no name for their model: Kie's menu still knows it.
      const modelName = job.modelName || this.sources.get("kie").model(job.model)?.name || "";
      for (const file of job.files || []) {
        const real = this.#localFile(project, file);
        if (real) keep({ id: `studio:${job.id}:${path.basename(file)}`, kind: kindOf(file), name: path.basename(file), file: tilde(file), ts: job.doneAt, by: job.by, room: null, roomName: "", message: null, prompt: job.prompt, model: modelName, shape: job.from && job.kind === "video" ? "" : job.shape, source: job.source || "kie", credits: job.credits ?? null, estimate: job.estimate || null, usd: this.sources.get(job.source || "kie")?.usd || 0 }, real);
      }
    }

    for (const room of this.store.rooms.values()) {
      if (room.project !== project.id || room.archived) continue;
      for (const m of room.messages) {
        if (m.kind !== "msg" || m.from === "you") continue;
        const from = { ts: m.ts, by: m.from, room: room.id, roomName: room.name, message: m.id, prompt: "", model: "" };
        let hasPage = false;
        for (const file of m.files || []) {
          const kind = kindOf(file);
          if (!kind) continue;
          const real = this.#localFile(project, file);
          if (!real || path.resolve(untilde(file)).startsWith(refs)) continue;
          if (kind === "page") hasPage = true;
          keep({ id: `chat:${m.id}:${file}`, kind, name: path.basename(file), file, ...from }, real);
        }
        if (!hasPage && this.pageIn(m.text)) blocks.push({ id: `block:${m.id}`, kind: "page", name: "Page", file: "", block: true, ...from });
      }
    }
    return [...byFile.values(), ...blocks].sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : 0)).slice(0, limit);
  }

  /** Put a verified local preset export on the wall, using the same job on request retries. */
  keepLocalVideo(project, { id, input, output, name, shape, seconds, at }) {
    this.#ready();
    const existing = this.jobs.get(id);
    if (existing) return this.view(existing);
    const job = { id, project: project.id, kind: "video", state: "done", source: "here", model: "", modelName: "Local video preset",
      prompt: name, shape, seconds, by: "you", files: [output], given: [{ file: input, kind: "video", place: "clip" }], at, doneAt: at };
    this.jobs.set(id, job);
    try { this.#save(); } catch (err) { this.jobs.delete(id); throw err; }
    const view = this.view(job);
    this.emit("studio", view);
    return view;
  }

  /** Remote cloud asset library from a connected Studio source (currently Higgsfield CLI). */
  async cloudLibrary(sourceId = "higgsfield", { limit = 30, fresh = false } = {}) {
    const source = this.#source(sourceId);
    if (typeof source.library !== "function") return { source: source.id, sourceName: source.name, ready: false, items: [], note: `${source.name} does not expose a cloud library yet.` };
    const state = await source.state();
    if (state !== "ready") return { source: source.id, sourceName: source.name, ready: false, state, items: [], note: source.known?.words || `${source.name} is not signed in yet.` };
    const items = await source.library({ limit, fresh });
    return { source: source.id, sourceName: source.name, ready: true, items };
  }

  /** Pull one cloud asset into the active project's studio/ folder so agents, refs, and Socials can use it locally. */
  async pullCloudItem(project, { source: sourceId = "higgsfield", url, prompt = "", kind = "picture", id = "" }) {
    this.#ready();
    const source = this.#source(sourceId);
    if (typeof source.fetchAsset !== "function") throw failure(400, `${source.name} does not support pulling cloud assets.`);
    const known = await source.library({ limit: 60 }).catch(() => []);
    const matched = known.find((item) => (id && item.id === id) || (url && item.url === url));
    const targetUrl = matched?.url || String(url || "");
    if (!/^https:\/\//i.test(targetUrl)) throw failure(400, "Provide a valid cloud asset from the library.");
    const assetKind = matched?.kind || (["picture", "video", "sound"].includes(kind) ? kind : "picture");
    const assetPrompt = matched?.prompt || String(prompt || "").slice(0, 300);
    const { bytes, type } = await source.fetchAsset(targetUrl);
    if (!bytes.length) throw failure(502, "Downloaded file was empty.");
    const folder = path.join(this.store.folderOf(project), "studio");
    fs.mkdirSync(folder, { recursive: true });
    const ext = endingOf(targetUrl, type, assetKind);
    const tag = String(matched?.id || randomUUID()).replace(/[^a-z0-9]/gi, "").slice(0, 8) || randomUUID().slice(0, 8);
    const file = this.#place(null, folder, `${nameFrom(assetPrompt || `${source.id}-${assetKind}`)}-${tag}`, ext, bytes, []);
    this.claim(file);
    const job = {
      id: `pull-${tag}-${randomUUID().slice(0, 4)}`,
      project: project.id,
      source: source.id,
      kind: assetKind,
      model: matched?.model || source.id,
      modelName: matched?.modelName || `${source.name} library`,
      prompt: assetPrompt || `Pulled from ${source.name}`,
      shape: "",
      seconds: 0,
      settings: {},
      given: [],
      by: "you",
      state: "done",
      task: matched?.id || "",
      files: [file],
      estimate: null,
      credits: null,
      at: matched?.createdAt || new Date().toISOString(),
      doneAt: new Date().toISOString(),
    };
    this.jobs.set(job.id, job);
    this.#save();
    this.emit("studio", this.view(job));
    return { job: this.view(job), file: tilde(file), fullPath: file, name: path.basename(file), kind: kindOf(file) || assetKind };
  }
}
