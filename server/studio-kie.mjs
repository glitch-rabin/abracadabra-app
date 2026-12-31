// Kie.ai as a source for the Studio: a generation service that is asked with your own key. Pictures, videos and
// sound (voices, music, sound effects) are all ordered the same way.
//
// Your key is read from the Mac's Keychain each time it is needed (server/keychain.mjs). It is never written to
// a file here, never logged, and never sent to the page. It goes to the service's own addresses only, not to the
// hosts the finished files are fetched from. More than one account fits: each has its own item in the Keychain.
//
// How the service is spoken to was read from its documentation (docs.kie.ai) on 20 Nov 2026:
// - start a job:   POST {base}/api/v1/jobs/createTask { model, input }      -> { code: 200, data: { taskId } }
// - look at it:    GET  {base}/api/v1/jobs/recordInfo?taskId=…              -> data.state: waiting, queuing,
//                  generating, success or fail; data.resultJson is a text holding { resultUrls: [...] }.
//                  Suno's music, sound effects and speech report their tracks in their own place:
//                  data.response.data[] with audio_url (read 22 Nov 2026 on Kie's page "Generate sounds";
//                  not seen from the real service yet)
// - hand a file:   POST {uploads}/api/file-stream-upload (a form with "file") -> data.downloadUrl
//                  (free; pictures, videos and sound files; deleted there after a day; read 22 Nov 2026)
// - credits left:  GET  {base}/api/v1/chat/credit                           -> { data: 100.5 }
// - an error comes with a plain "200" and the real code inside the answer, so "code" is always checked.
import fs from "node:fs";
import path from "node:path";
import { keychainOff, looksLikeKey, readKey, removeKey, writeKey } from "./keychain.mjs";
import { menuFrom, modesOf, taskOf, viewOf, lineOf } from "./studio-kie-menu.mjs";
import { pricesFor } from "./studio-kie-prices.mjs";

const failure = (status, message) => Object.assign(new Error(message), { status });

// ---------------------------------------------------------------- what can be made
// The menu is built from Kie's own description of its models (server/kie-models.json, read from docs.kie.ai by
// scripts/kie-models.py; how a description becomes a line and an order: server/studio-kie-menu.mjs). The models
// the box starts on come first: one for pictures, one for videos, one for sound (a voice).
const DESCRIBED = JSON.parse(fs.readFileSync(new URL("./kie-models.json", import.meta.url), "utf8"));
const { entries: MENU, left: LEFT_OUT } = menuFrom(DESCRIBED, { first: ["nano-banana-2-1", "bytedance/seedance-2-5-flash", "elevenlabs/text-to-speech-multilingual-v2"] });
const BY_ID = new Map(MENU.map((entry) => [entry.id, entry]));
// The names three models had while the menu was written by hand: jobs and choices kept from then still find them.
const BEFORE = { "nano-banana": "google/nano-banana", "seedance-2-5-flash": "bytedance/seedance-2-5-flash", "grok-imagine": "grok-imagine/text-to-video" };
const entryOf = (id) => BY_ID.get(id) || BY_ID.get(BEFORE[id]) || null;
/** What Kie has and the box cannot order yet, with the reason: [{ model, title, why }]. */
export const kieLeftOut = () => LEFT_OUT;

// ---------------------------------------------------------------- what it costs
// Kie's own public price list (server/kie-prices.json, read from kie.ai/pricing by scripts/kie-prices.py), tied
// to each model's settings (server/studio-kie-prices.mjs). The box shows the price next to Make. The prices are
// an extra: without the list (the public copy has none, it is Kie's) everything is made as before, the box says
// where Kie's prices are, and an agent asks before every order.
const PRICED = new Map();
let USD = 0; // what a credit is worth in dollars, as the list says
try {
  const listed = JSON.parse(fs.readFileSync(process.env.ABRACADABRA_KIE_PRICES || new URL("./kie-prices.json", import.meta.url), "utf8"));
  for (const entry of MENU) PRICED.set(entry.id, pricesFor(entry, listed));
  USD = Number(listed.usdPerCredit) || 0;
} catch (err) {
  if (err.code !== "ENOENT") console.error(`Kie's price list could not be read, so no prices are shown: ${err.message}`);
}

// ---------------------------------------------------------------- the service
/**
 * The connection dropped, or the service gave no answer: worth another try. What goes wrong with an order also says
 * `never` when it is known that nothing was ordered. Without that, the order may have arrived.
 */
export class Unreachable extends Error {}
// Kie's codes for "not now": too many questions, maintenance, trouble of its own. A job that has its number is looked for again.
const PASSING = new Set([408, 429, 455, 500, 502, 503, 504]);
// Only explicit refusals are safe to reorder. An unknown code or timeout leaves the charge uncertain.
const REFUSED = new Set([400, 401, 402, 403, 404, 422, 429, 455]);
const creditsOf = (raw) => {
  const credits = typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw.trim()) ? Number(raw) : raw;
  return Number.isFinite(credits) && credits >= 0 ? credits : null;
};

const NO_KEY = "Add your Kie key first. The Studio shows the one step for it.";

/** What the service's error codes mean, in plain words. */
function wordsFor(code, message) {
  if (code === 401) return "Kie did not accept your key. Check it at kie.ai/api-key, then add it again.";
  if (code === 402) return "Not enough Kie credits for this. Top up at kie.ai, then try again.";
  if (code === 429) return "Kie is busy right now. Try again in a moment.";
  if (code === 455) return "Kie is down for maintenance. Try again later.";
  return `Kie said: ${String(message || `error ${code}`).replace(/\s+/g, " ").trim().slice(0, 200)}`;
}

class Kie {
  constructor({ base, uploads, key }) {
    this.base = base;
    this.uploads = uploads;
    this.key = key;
  }

  async #ask(url, options = {}, timeoutMs = 90_000) {
    let res;
    try {
      res = await fetch(url, { ...options, headers: { Authorization: `Bearer ${this.key}`, ...(options.headers || {}) }, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      // `never`: it did not get there at all. Without it, what was asked for may have arrived.
      const never = ["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"].includes(err?.cause?.code);
      throw Object.assign(new Unreachable("Could not reach Kie. Check the connection, then try again."), { never });
    }
    const body = await res.json().catch(() => null);
    if (!body) throw new Unreachable(`Kie answered ${res.status} without saying why.`);
    const code = typeof body.code === "string" && /^\d{3}$/.test(body.code.trim()) ? Number(body.code) : body.code;
    if (code !== 200 || !res.ok) {
      const never = REFUSED.has(code) && (res.ok || code === res.status);
      throw Object.assign(new (PASSING.has(code) ? Unreachable : Error)(wordsFor(code, body.msg)), { code, never });
    }
    return body.data;
  }

  credits() {
    return this.#ask(`${this.base}/api/v1/chat/credit`);
  }

  /**
   * Hand a file over (a picture, a video, a sound file), and get the address the service can read it from. It
   * is deleted there after a day. It goes out under a plain name: what your file is called stays on your Mac.
   * A big video takes its time: this waits up to ten minutes. The file is read from the disk as it goes out,
   * never into memory whole.
   */
  async upload(file, kind = "picture") {
    const form = new FormData();
    form.append("file", await fs.openAsBlob(file), `${kind}${path.extname(file).toLowerCase()}`);
    form.append("uploadPath", "abracadabra");
    const data = await this.#ask(`${this.uploads}/api/file-stream-upload`, { method: "POST", body: form }, 600_000);
    const address = data?.downloadUrl || data?.fileUrl;
    if (!address) throw new Error("Kie took the file but gave no address for it.");
    return address;
  }

  async start(task, bill = () => {}) {
    const data = await this.#ask(`${this.base}/api/v1/jobs/createTask`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(task) });
    bill({ state: "making", credits: creditsOf(data?.creditsConsumed) });
    if (!data?.taskId) throw new Error("Kie took the order but gave no number for it.");
    return data.taskId;
  }

  async look(task) {
    const data = (await this.#ask(`${this.base}/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(task)}`)) || {};
    let result = {};
    try {
      result = data.resultJson ? JSON.parse(data.resultJson) : {};
    } catch {
      // not the text it promised: treated as no result
    }
    // The finished files: the usual list, or Suno's tracks (the songs themselves, not the address to listen
    // while one is made, and not its cover picture).
    const tracks = Array.isArray(data.response?.data) ? data.response.data.map((one) => one?.audio_url || one?.audioUrl).filter((one) => typeof one === "string" && one) : [];
    const addresses = Array.isArray(result.resultUrls) && result.resultUrls.length ? result.resultUrls : tracks;
    return { state: data.state === "success" ? "done" : data.state === "fail" ? "failed" : "making", addresses, why: data.failMsg || "", credits: creditsOf(data.creditsConsumed) };
  }

  /** Fetch a finished file. The key is not sent to the host that holds it. */
  async result(address) {
    const get = async (from) => {
      const res = await fetch(from, { signal: AbortSignal.timeout(300_000) });
      return res.ok ? { bytes: Buffer.from(await res.arrayBuffer()), type: res.headers.get("content-type") || "" } : null;
    };
    const direct = await get(address).catch(() => null);
    if (direct) return direct;
    // Some of its hosts want a short-lived link first.
    const link = await this.#ask(`${this.base}/api/v1/common/download-url`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: address }) });
    const second = typeof link === "string" ? await get(link).catch(() => null) : null;
    if (!second) throw new Error("Kie finished it, but the file could not be fetched. It is kept for 14 days at kie.ai/logs.");
    return second;
  }
}

// ---------------------------------------------------------------- one Kie account, as the Studio sees it
export class KieSource {
  kind = "kie";
  service = "Kie"; // the name used when something goes wrong: also an account you named yourself is Kie
  later = "Kie may still finish it: look at kie.ai/logs.";
  usd = USD; // what one of its credits is worth in dollars: what a made thing cost is said in both

  /** `id`: "kie" is the first account; others are "kie-2", "kie-3"... `own`: you added it, so you can take it away. */
  constructor({ id, name, own = false, where }) {
    Object.assign(this, { id, name, own, where });
    this.item = id === "kie" ? "abracadabra.kie" : `abracadabra.kie.${id}`;
    this.kept = { key: "", at: 0 };
    this.refused = ""; // the key the service refused last, if any: kept here only, to see when another one is there
  }

  async key() {
    if (this.id === "kie" && process.env.KIE_API_KEY) return process.env.KIE_API_KEY;
    if (keychainOff()) return ""; // the checks never read your Keychain
    // The key is kept for a minute, so the Keychain is not asked for every little thing. A key the service
    // refused is not kept: the Keychain is then read every time, so the key you add next is used at once.
    if (this.kept.key && this.kept.key !== this.refused && Date.now() - this.kept.at < 60_000) return this.kept.key;
    this.kept = { key: await readKey(this.item), at: Date.now() };
    return this.kept.key;
  }

  async ready() {
    return Boolean(await this.key());
  }

  /**
   * "ready", or the one step it needs: "key" (none here yet) or "refused" (the service did not take the one that
   * is here). `fresh`: the Keychain is read again now.
   */
  async state({ fresh = false } = {}) {
    if (fresh) this.kept = { key: "", at: 0 };
    const key = await this.key();
    return !key ? "key" : key === this.refused ? "refused" : "ready";
  }

  notReady = NO_KEY;

  /** The menu as the list shows it: one short line per model. What a model takes is told when it is picked. */
  models() {
    return MENU.map(lineOf);
  }

  /**
   * One model of the menu. `modes` says what it takes when it is made from words alone and with things added
   * (each null when it is not made that way). `task(...)` fills in its order.
   */
  model(id, kind) {
    const entry = entryOf(id);
    if (!entry || (kind && entry.kind !== kind)) return null;
    return { id: entry.id, kind: entry.kind, name: entry.name, modes: modesOf(entry), prices: PRICED.get(entry.id), task: (order) => taskOf(entry, order) };
  }

  /** What the page is told about one model when it is picked: what it takes, and what Kie lists as its prices. */
  modelView(id) {
    const entry = entryOf(id);
    if (!entry) return null;
    const prices = PRICED.get(entry.id);
    return prices ? { ...viewOf(entry), prices } : { ...viewOf(entry), pricesAt: "kie.ai/pricing" };
  }

  async view() {
    return { id: this.id, kind: this.kind, name: this.name, own: this.own, state: await this.state(), models: this.models() };
  }

  /**
   * The service refused this key (its number for that is 401). Which key that was is remembered, here only and
   * never on disk, so it is not kept any longer (see key()). The page hears a refused key as a number of its own.
   */
  #refusedWith(err, key) {
    if (err?.code !== 401) return err;
    this.refused = key;
    return failure(401, err.message);
  }

  async #service() {
    const key = await this.key();
    if (!key) throw failure(400, NO_KEY);
    return new Kie({ ...this.where, key });
  }

  async credits() {
    const service = await this.#service();
    try {
      const left = await service.credits();
      return typeof left === "number" ? left : null;
    } catch (err) {
      throw this.#refusedWith(err, service.key);
    }
  }

  /**
   * Keep a key you pasted. It is checked with the service first: a key the service does not take is not kept.
   * When the service cannot be reached, the key is kept anyway and the answer says that it was not checked.
   */
  async saveKey(given) {
    const key = String(given ?? "").trim();
    if (!key) throw failure(400, "Paste your key first.");
    if (!looksLikeKey(key)) throw failure(400, "That does not look like a key. Copy it again from kie.ai/api-key.");
    if (keychainOff()) throw failure(400, "This Mac's Keychain is switched off for this app, so the key cannot be kept.");
    let credits = null;
    let checked = false;
    try {
      const left = await new Kie({ ...this.where, key }).credits();
      credits = typeof left === "number" ? left : null;
      checked = true;
    } catch (err) {
      if (err?.code === 401) throw failure(401, "Kie did not accept this key. Check it at kie.ai/api-key.");
      // No connection, or the service is busy: that says nothing about the key.
    }
    if (!(await writeKey(this.item, key))) throw failure(500, "The Mac's Keychain did not keep the key. Try again.");
    this.kept = { key, at: Date.now() };
    this.refused = "";
    return { checked, credits };
  }

  /** Take this account's key out of the Keychain. */
  async forget() {
    await removeKey(this.item);
    this.kept = { key: "", at: 0 };
    this.refused = "";
  }

  /** One go at a job: the same key from the order to the finished file. */
  async open() {
    const service = await this.#service();
    return {
      /**
       * Hand over what was added to the box, one file after the other, then order. Each address goes into the
       * place its thing was given. `live()` says whether the job is still wanted, `out()` is told right before
       * the order itself goes out.
       */
      start: async (job, model, live, out = () => {}, bill) => {
        if (!live()) return "";
        const given = [];
        for (const thing of job.given || []) {
          given.push({ kind: thing.kind, place: thing.place, address: await service.upload(thing.file, thing.kind) });
          if (!live()) return "";
        }
        const order = model.task({ prompt: job.prompt, shape: job.shape, seconds: job.seconds, given, settings: job.settings || {} });
        out();
        return service.start(order, bill);
      },
      look: (task) => service.look(task),
      result: (address) => service.result(address),
      /** What went wrong is told to the source too: a refused key is remembered. Says whether the source changed. */
      failed: (err) => {
        if (err?.code !== 401) return false;
        this.refused = service.key;
        return true;
      },
    };
  }
}
