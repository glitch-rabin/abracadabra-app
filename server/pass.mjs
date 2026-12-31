// A pass for every caller.
// - A launch link gives an owner's page two things: an HttpOnly cookie and passes for this origin alone.
//   Browsers send cookies to other ports on 127.0.0.1. The cookie by itself only opens the packaged page.
// - The phone's link (server/phone.mjs) has a pass of its own. It never passes for the desktop's, so what a phone
//   may do is told from what it carries, not from what it says about itself.
// - A door's pass is handed to one agent's door for one chat, in the door's environment. The server takes it at
//   the door's own addresses only, and knows from it which agent asks, in which chat. A worker of a Swarm gets a
//   door of its own, with a pass that also names the hand-off it works on: so the server tells a worker from the
//   lead, also when both run in the same app.
// All are made from one secret, kept in a file only you can read. The secret itself never leaves the server.
//
// A launch link: whoever can read that file (the `abracadabra` command, the Mac window) makes a link out of it by
// itself, with no request to anyone. It works once, for two minutes, on one port, and only on a server that was
// already running when it was made: a link that was seen later is worth nothing.
//
// While the app is down, anything on this Mac can listen on its port, and a browser hands it the pass that belongs
// there. So the desktop's pass is good for one run of the server only: what somebody caught in between opens nothing
// afterwards. A page that stayed open over a restart still goes on by itself. It holds a key of its own, never sends
// it, and answers with it the name of the new run (againKey). That answer is good for this one run too.
//
// Everything a program shows or asks here names the port. Else a stranger on one port could pass the question on to
// the app on another, and hand its answer back as its own.
//
// A machine from before this keeps handing its page a pass with no link (`locked: false`), until its config says
// "localAccess": "owner" (server/setup.mjs).
//
// What this is not: a wall against a program that runs as you. Such a program can read what you can read, this
// file too. It keeps other accounts out, and an agent's command or a script from changing things by the way.
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const madeFrom = (secret, what) => createHmac("sha256", secret).update(what).digest("hex");
/** The same text, compared in a way that does not tell how much of it was right. */
function same(a, b) {
  const [left, right] = [Buffer.from(String(a)), Buffer.from(String(b))];
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Where the secret lies in a data folder. */
export const passFile = (home) => path.join(home, "pass");

/** The secret in the file, or "" when there is none. For whoever may read the file: it makes nothing. */
function keptIn(file) {
  try {
    const kept = fs.readFileSync(file, "utf8").trim();
    return /^[0-9a-f]{64}$/.test(kept) ? kept : "";
  } catch {
    return "";
  }
}

/** The secret kept in the file, or a new one when there is none yet. Only you can read the file. */
function secretIn(file) {
  const kept = keptIn(file);
  if (kept) {
    fs.chmodSync(file, 0o600);
    return kept;
  }
  const secret = randomBytes(32).toString("hex");
  fs.writeFileSync(file, `${secret}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return secret;
}

const LINK_MS = 2 * 60_000; // how long a launch link works
const KEEP_S = 30 * 24 * 3600; // how long a browser keeps the desktop's pass; every use of the page starts it again

/** What stands behind /enter/ in a launch link: when it was made, a word used once, and the proof of all it says. */
const linkMark = (secret, port, at, word, to) => madeFrom(secret, `enter\u0000${port}\u0000${at}\u0000${word}\u0000${to}`);

/**
 * The address that opens the app at `base` (its origin) as its owner, made from the data folder's secret. "" when
 * there is no secret to read there (the app never ran there, or it is another account's). `to`: the page of the app
 * to land on.
 */
export function launchLink(base, home, { to = "/", now = Date.now() } = {}) {
  const secret = keptIn(passFile(home));
  if (!secret) return "";
  const at = now.toString(36);
  const word = randomBytes(16).toString("hex");
  const mark = linkMark(secret, portOf(base), at, word, to);
  return `${new URL(base).origin}/enter/${at}.${word}.${mark}${to === "/" ? "" : `?to=${encodeURIComponent(to)}`}`;
}

/** The port an address leads to, also where it is not written out. */
const portOf = (base) => Number(new URL(base).port || 80);
const proofOf = (secret, port, word) => madeFrom(secret, `health\u0000${port}\u0000${word}`);

/**
 * Is the program that answers at `base` this app, running on this very data folder? It is asked a word, and only a
 * server that holds the folder's secret can answer it: something else on the port, or another account's copy of
 * the app, cannot. Gives "ours", "other" (something answers, and it is not that), or "" (nothing answers).
 */
export async function whoRuns(base, home, { timeoutMs = 1500 } = {}) {
  const word = randomBytes(16).toString("hex");
  let said;
  try {
    const res = await fetch(`${base}/api/health?word=${word}`, { signal: AbortSignal.timeout(timeoutMs), redirect: "manual" });
    said = await res.json().catch(() => ({}));
  } catch {
    return "";
  }
  const secret = keptIn(passFile(home));
  return secret && said?.app === "abracadabra" && same(said.proof || "", proofOf(secret, portOf(base), word)) ? "ours" : "other";
}

export class Passes {
  /**
   * `file`: where the secret is kept. `port`: the server's own, so two copies of the app keep their passes apart.
   * `locked`: is the desktop's pass handed out for a launch link only?
   */
  constructor(file, port, { locked = true, now = Date.now } = {}) {
    this.secret = secretIn(file);
    this.port = port;
    this.locked = locked;
    this.now = now;
    this.since = now();
    this.run = randomBytes(16).toString("hex"); // the name of this run of the server: no secret
    this.name = `abracadabra-pass-${port}`;
    this.phoneName = `abracadabra-link-${port}`;
    // A pass that was once handed to anyone who asked is not one that lets its owner in: the two differ.
    this.pagePass = madeFrom(this.secret, locked ? `owner\u0000${port}\u0000${this.run}` : "page");
    this.phonePass = madeFrom(this.secret, "phone link");
    this.used = new Map(); // the words of links that were used, until they would be too old anyway
  }

  /** The cookie is deliberately insufficient for any private address in owner mode. */
  cookie() {
    return `${this.name}=${this.pagePass}; Path=/; HttpOnly; SameSite=Strict${this.locked ? `; Max-Age=${KEEP_S}` : ""}`;
  }

  /** What the phone's link sends along with every request it passes on. */
  phoneCookie() {
    return `${this.phoneName}=${this.phonePass}`;
  }

  #carries(req, name, pass) {
    const given = String(req.headers.cookie || "").split(";").map((one) => one.trim()).find((one) => one.startsWith(`${name}=`));
    return Boolean(given) && same(given.slice(name.length + 1), pass);
  }

  /** Does this request carry the page's pass? */
  page(req) {
    return this.#carries(req, this.name, this.pagePass);
  }

  // Separate the ordinary API, event stream and previews. Neither the owner header nor a stream pass
  // should ever appear in a preview or be handed to a page made by an agent.
  get browser() {
    return this.originPasses ??= Object.fromEntries(["page", "events", "media"].map(kind =>
      [kind, madeFrom(this.secret, `browser\u0000${kind}\u0000${this.port}\u0000${this.run}`)]));
  }

  /** Hand the extra passes to our two packaged pages only. A fragment does not travel in HTTP requests. */
  landing(target) {
    if (!this.locked) return target;
    const { pathname, search, hash } = new URL(target, "http://127.0.0.1");
    const page = ["/", "/index.html", "/classic/index.html"].includes(pathname) ? pathname + search : "/";
    const { page: api, events, media } = this.browser;
    return `${page}#abra=${api}.${events}.${media}${hash}`;
  }

  /** EventSource and media elements cannot attach custom headers. Only these specific reads take URL passes.
   * Redirect previews to a grant for the exact requested file before serving any untrusted content. */
  access(req, url, route) {
    if (!this.page(req)) return false;
    if (!this.locked || same(req.headers["x-abracadabra-page"] || "", this.browser.page)) return true;
    if (route === "GET events") return same(url.searchParams.get("listen") || "", this.browser.events);
    if (!/^GET (wallpaper|(programs|agents|projects)\/:id\/icon|(projects|rooms)\/:id\/artifact|rooms\/:id\/(files\/:id|messages\/:id\/page)|tools\/:id\/ui)$/.test(route)) return false;
    const match = /^(\/api\/[^?#][^#]*?)[?&](view|item)=([a-f0-9]{64})$/.exec(req.url);
    if (!match) return false;
    const [, address, kind, pass] = match;
    const ticket = madeFrom(this.browser.media, address);
    if (kind === "view") {
      if (!same(pass, this.browser.media)) return false;
      return address + (address.includes("?") ? "&" : "?") + "item=" + ticket;
    }
    if (!same(pass, ticket)) return false;
    req.url = address; // page permissions and previews use the address without the ticket
    return true;
  }

  /** Did this request come through the phone's link? */
  phone(req) {
    return this.#carries(req, this.phoneName, this.phonePass);
  }

  /**
   * Take a launch link: true once for a link that was made with this secret, for this port and this page of the app,
   * a moment ago, while this server ran.
   */
  enter(mark, to = "/") {
    const [, at = "", word = "", proof = ""] = /^([0-9a-z]{1,12})\.([0-9a-f]{32})\.([0-9a-f]{64})$/.exec(String(mark || "")) || [];
    if (!at || !same(proof, linkMark(this.secret, this.port, at, word, to))) return false;
    const now = this.now();
    const made = parseInt(at, 36);
    for (const [old, when] of this.used) if (now - when > LINK_MS) this.used.delete(old);
    if (made < this.since || made > now + 5000 || now - made > LINK_MS || this.used.has(word)) return false;
    this.used.set(word, made);
    return true;
  }

  /** The answer to a word whoRuns() asks. */
  proof(word) {
    return proofOf(this.secret, this.port, word);
  }

  /** What an open page keeps to come back in with after a restart: { made, key }. It never leaves the page. */
  againKey(made = this.now()) {
    return { made, key: madeFrom(this.secret, `again\u0000${this.port}\u0000${made}`) };
  }

  /** Prove this restart to an open page before it answers. The page asks a fresh question each time. */
  restartProof(made, word) {
    if (!this.locked || !/^\d{1,16}$/.test(made || "") || !/^[0-9a-f]{32}$/.test(word)) return undefined;
    return madeFrom(this.againKey(made).key, `restart\u0000${word}\u0000${this.run}`);
  }

  /** Is this the answer to the name of this run, made with a key that was handed out in the last thirty days? */
  again(made, answer) {
    const at = Number(made);
    if (!Number.isSafeInteger(at) || at > this.now() || this.now() - at > KEEP_S * 1000) return false;
    return same(answer || "", madeFrom(this.againKey(at).key, `again\u0000${this.run}`));
  }

  /** The pass of one agent's door in one chat. `worker`: the hand-off it works on there, for a worker's own door. */
  door(agent, room, worker, scope) {
    return madeFrom(this.secret, JSON.stringify(["door", agent, room, worker || "", scope]));
  }

  /** The agent and the chat a door's request speaks for (and the hand-off, for a worker's door), when its pass is
   * the one for them. Otherwise nothing. */
  doorOf(req, scopeFor) {
    const given = /^Bearer ([0-9a-f]{64})$/.exec(String(req.headers.authorization || ""))?.[1];
    const agent = String(req.headers["x-abracadabra-agent"] || "");
    const room = String(req.headers["x-abracadabra-room"] || "");
    const worker = String(req.headers["x-abracadabra-worker"] || "");
    return given && agent && room && same(given, this.door(agent, room, worker, scopeFor(room))) ? { agent, room, worker } : null;
  }
}
