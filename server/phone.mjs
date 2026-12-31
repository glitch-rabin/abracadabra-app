// Connect Your Phone (QR Bridge): reach your chats from your phone without exposing your Mac.
// Architecture:
//   - Main abracadabra server stays 100% loopback-only (127.0.0.1:<port>) with strict trusted() + passes.
//   - Only when explicitly turned on, PhoneBridge starts an authenticated proxy on 0.0.0.0:<bridgePort>
//     (and optional cloudflared quick tunnel if installed).
//   - Unauthenticated requests receive 401 Locked (zero unauthenticated read OR write access).
//   - Scanning the 5-minute single-use QR (/pair/<token>) issues an HttpOnly paired-device cookie
//     (HMAC-hashed in <home>/phone.json) and proxies cleanly to 127.0.0.1:<port> including SSE streams.
//   - The code to pair with is made when the Mac's own page asks for one, and handed to that request alone. No
//     status and no event ever carries it: those also reach phones that are already paired.
//   - A phone's pass runs out on the server, not only in the phone's browser. Taking a phone off, its pass running
//     out, and switching the link off each cut what that phone has open at once: a stream of what happens in your
//     chats would otherwise go on for as long as the phone keeps it.
//   - What the link passes on carries a pass of its own (server/pass.mjs), never the desktop's.
//   - A tunnel that ends by itself closes the whole link, and the status says why ("problem"). After a restart a
//     tunnel comes back as a tunnel or not at all: your Wi-Fi is never opened in its place.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { writeWhole } from "./write.mjs";
import { qrSvg } from "./qr.mjs";
import { childEnv } from "./child-env.mjs";

const COOKIE_NAME = "abracadabra-phone";
const PAIR_TTL_MS = 5 * 60_000;
const DEVICE_DAYS = 30; // how long a paired phone stays paired, counted from the pairing
const DEVICE_TTL_MS = DEVICE_DAYS * 24 * 3600_000;
const SWEEP_MS = 60_000; // how often passes that ran out are looked for

function failure(status, message) {
  return Object.assign(new Error(message), { status });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ""));
  const right = Buffer.from(String(b || ""));
  return left.length === right.length && timingSafeEqual(left, right);
}

function findBin(name, searchPath = "") {
  const dirs = `${searchPath || process.env.PATH || ""}:/opt/homebrew/bin:/usr/local/bin`.split(":").filter(Boolean);
  for (const dir of dirs) {
    const full = path.join(dir, name);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // keep looking
    }
  }
  return "";
}

function detectLanIp() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [iface, addrs] of Object.entries(nets)) {
    for (const addr of addrs || []) {
      if (addr.family !== "IPv4" || addr.internal) continue;
      if (addr.address.startsWith("169.254.")) continue; // link-local
      if (addr.address.startsWith("100.")) continue; // tailscale CGNAT handled separately
      candidates.push({ iface, ip: addr.address, prio: iface === "en0" ? 0 : iface.startsWith("en") ? 1 : 2 });
    }
  }
  candidates.sort((a, b) => a.prio - b.prio);
  return candidates[0]?.ip || "127.0.0.1";
}

function detectTailscale(searchPath = "") {
  const bin = findBin("tailscale", searchPath);
  if (!bin) return { installed: false, ip: "", dns: "" };
  try {
    const raw = execFileSync(bin, ["status", "--json"], { env: childEnv(), timeout: 1500, stdio: ["ignore", "pipe", "ignore"] }).toString("utf8");
    const parsed = JSON.parse(raw);
    if (parsed?.BackendState !== "Running") return { installed: true, ip: "", dns: "" };
    const ip = (parsed.TailscaleIPs || []).find((v) => /^\d+\./.test(v)) || "";
    const dns = String(parsed.Self?.DNSName || "").replace(/\.$/, "");
    return { installed: true, ip, dns };
  } catch {
    return { installed: true, ip: "", dns: "" };
  }
}

function deviceLabel(ua = "") {
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android";
  if (/Macintosh/i.test(ua)) return "Mac";
  return "Mobile browser";
}

const LOCKED_HTML = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>abracadabra · Paired access only</title><style>body{font:16px/1.5 -apple-system,system-ui,sans-serif;margin:16vh auto 0;max-width:24rem;padding:0 1.5rem;color:#f5f5f7;background:#14151a;text-align:center}h1{font-size:1.3rem;margin:0 0 .5rem}p{color:#a1a1aa;margin:0}</style><h1>Pair this device first</h1><p>Open <b>abracadabra → Phone</b> on your Mac and scan the QR code to connect.</p></html>`;

export class PhoneBridge {
  constructor({ home, port, passes, emit, agentPath, preferredPort = 0, pass = "narrow", now = Date.now }) {
    this.pass = pass; // what a paired phone may do ("narrow" or "wide"), for the page to say
    this.now = now;
    this.pendingRemovals = new Set();
    this.open = new Map(); // device id -> what it has open right now: { res, upstream }
    this.up = false; // is the link on? Not yet while it starts
    this.turn = 0; // goes up with every start and stop, so a start that was overtaken by a stop ends as stopped
    this.home = home;
    this.port = port;
    this.passes = passes;
    this.emit = emit;
    this.agentPath = agentPath;
    this.preferredPort = preferredPort; // 0 = auto (port + 1, fallback ephemeral)
    this.file = path.join(home, "phone.json");
    this.server = null;
    this.bridgePort = 0;
    this.mode = "lan"; // "lan" | "tailscale" | "tunnel"
    this.tunnelProc = null;
    this.tunnelUrl = "";
    this.pairToken = null; // { token, expiresAt }
    this.problem = ""; // why the link was closed by the app itself, until it is switched on or off again
    this.state = { enabled: false, devices: [] }; // and "tunnel": true when that is the way in you chose
    this.#load();
  }

  #hash(sessionToken) {
    return createHmac("sha256", this.passes.secret).update(`phone\u0000${sessionToken}`).digest("hex");
  }

  #load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (parsed && typeof parsed === "object") {
        this.state = {
          enabled: Boolean(parsed.enabled),
          ...(parsed.tunnel === true ? { tunnel: true } : {}),
          devices: Array.isArray(parsed.devices) ? parsed.devices.filter((d) => d && d.id && d.hash) : [],
        };
      }
    } catch {
      // fresh
    }
  }

  #save() {
    writeWhole(this.file, JSON.stringify(this.state, null, 2));
    this.pendingRemovals.clear();
    this.retryStop = false;
    try {
      fs.chmodSync(this.file, 0o600);
    } catch {
      // ignore on unusual fs
    }
  }

  #cookieOf(req) {
    const raw = String(req.headers.cookie || "")
      .split(";")
      .map((s) => s.trim())
      .find((s) => s.startsWith(`${COOKIE_NAME}=`));
    return raw ? raw.slice(COOKIE_NAME.length + 1) : "";
  }

  #deviceFor(req) {
    const token = this.#cookieOf(req);
    if (!token) return null;
    const hashed = this.#hash(token);
    return this.state.devices.find((d) => safeEqual(d.hash, hashed) && !this.#ranOut(d)) || null;
  }

  /** When a phone's pass runs out. One paired before this was kept counts from its pairing too. */
  #until(device) {
    const from = Date.parse(device.createdAt);
    return Number.isFinite(from) ? from + DEVICE_TTL_MS : 0; // no date it can be counted from: it is over
  }

  #ranOut(device) {
    return this.now() >= this.#until(device);
  }

  /** Let go of what a phone has open: its stream, and what is still under way for it on the server. */
  #cut(id) {
    const held = this.open.get(id);
    this.open.delete(id);
    for (const { res, upstream } of held || []) {
      upstream.destroy();
      res.destroy();
    }
  }

  /** Phones whose pass ran out are gone, with what they have open. */
  sweep() {
    const gone = this.state.devices.filter((device) => this.#ranOut(device));
    if (!gone.length && !this.pendingRemovals.size) return;
    this.#remove(gone, true);
  }

  // Cut access first. A failed write must not crash the timer or lose the id needed to retry.
  #remove(gone, automatic) {
    this.state.devices = this.state.devices.filter((device) => !gone.includes(device));
    for (const device of gone) {
      this.pendingRemovals.add(device.id);
      this.#cut(device.id);
    }
    try {
      this.#save();
    } catch (error) {
      if (!automatic) throw error;
      // The next sweep will try again even when no other pass has expired.
    } finally {
      this.#notify();
    }
  }

  /** A code to pair with that still works. */
  get #code() {
    return this.pairToken && this.pairToken.expiresAt > this.now() ? this.pairToken : null;
  }

  /** Base URL for the current transport mode. */
  #baseUrl() {
    if (!this.bridgePort) return "";
    if (this.mode === "tunnel" && this.tunnelUrl) return this.tunnelUrl;
    const sp = this.agentPath ? this.agentPath() : "";
    const ts = detectTailscale(sp);
    if ((this.mode === "tailscale" || ts.ip) && ts.ip) {
      return `http://${ts.dns || ts.ip}:${this.bridgePort}`;
    }
    return `http://${detectLanIp()}:${this.bridgePort}`;
  }

  /**
   * How the link stands. This goes to every page that asks or listens, a paired phone's too: it says that a code
   * waits to be scanned, never which one.
   */
  status() {
    const sp = this.agentPath ? this.agentPath() : "";
    const ts = detectTailscale(sp);
    const hasCloudflared = Boolean(findBin("cloudflared", sp));
    const lanIp = detectLanIp();
    const base = this.#baseUrl();
    return {
      enabled: Boolean(this.server && this.bridgePort),
      mode: this.mode,
      bridgePort: this.bridgePort,
      url: base,
      lanIp,
      tailscale: ts,
      hasCloudflared,
      tunnelUrl: this.tunnelUrl,
      pass: this.pass,
      problem: this.problem || (this.pendingRemovals.size ? "Phone access was removed. Saving failed and will be retried. Keep the app open." : ""),
      pairing: Boolean(this.#code && base),
      deviceDays: DEVICE_DAYS,
      devices: this.state.devices.filter((device) => !this.#ranOut(device)).map((device) => ({ id: device.id, label: device.label, createdAt: device.createdAt, lastSeenAt: device.lastSeenAt, ip: device.ip, until: new Date(this.#until(device)).toISOString() })),
    };
  }

  #notify() {
    this.emit?.("phone", this.status());
  }

  /**
   * A fresh code to pair with, for the Mac's own page that asked for it and for nobody else: it works once, for
   * five minutes. An earlier one stops working.
   */
  mintPair() {
    if (!this.server || !this.bridgePort) throw failure(400, "Turn on Phone Bridge first.");
    this.pairToken = { token: randomBytes(16).toString("hex"), expiresAt: this.now() + PAIR_TTL_MS };
    this.#notify();
    const url = `${this.#baseUrl()}/pair/${this.pairToken.token}`;
    return { ...this.status(), pair: { url, svg: qrSvg(url), expiresAt: this.pairToken.expiresAt } };
  }

  async start({ mode = "auto", bindHost = "0.0.0.0" } = {}) {
    // Isolated page fixtures (including restored profiles) never listen on the LAN.
    // The tunnel program reaches the link from this Mac: then nothing else has to.
    const host = process.env.ABRACADABRA_TEST_LOOPBACK === "1" || mode === "tunnel" ? "127.0.0.1" : bindHost;
    // While it moves from one way in to another there is a moment without a server: a second press waits for that.
    for (const at = this.turn; this.moving; ) {
      await this.moving;
      if (at !== this.turn) throw failure(409, "The phone link was switched off meanwhile.");
    }
    const turn = ++this.turn;
    this.problem = "";
    if (!this.server) {
      const server = http.createServer((req, res) => this.#handle(req, res));
      const tryListen = (candidatePort) =>
        new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(candidatePort, host, () => {
            server.removeListener("error", reject);
            resolve(server.address().port);
          });
        });

      const firstPort = this.preferredPort || (this.port ? this.port + 1 : 0);
      let port;
      try {
        port = await tryListen(firstPort);
      } catch {
        port = await tryListen(0);
      }
      if (turn !== this.turn) {
        server.close();
        throw failure(409, "The phone link was switched off meanwhile.");
      }
      this.bridgePort = port;
      this.server = server;
      this.host = host;
      clearInterval(this.sweeper);
      this.sweeper = setInterval(() => this.sweep(), SWEEP_MS);
      this.sweeper.unref?.();
    }

    const sp = this.agentPath ? this.agentPath() : "";
    const ts = detectTailscale(sp);
    if (mode === "tunnel") {
      try {
        await this.#startTunnel(sp, turn);
      } catch (err) {
        // Asked for one way in, and it did not come: another way (your Wi-Fi) is not left open instead. (Only a link
        // that was on already stays as it was. One that another press had only begun to open was not on.)
        if (!this.up && turn === this.turn) await this.stop(`The tunnel did not start, so the phone link is off. ${err.message}`);
        throw err;
      }
      await this.#moveTo(host, turn);
      this.mode = "tunnel";
    } else {
      await this.#stopTunnel();
      if (turn !== this.turn) throw failure(409, "The phone link was switched off meanwhile.");
      await this.#moveTo(host, turn);
      this.mode = mode === "tailscale" || (mode === "auto" && ts.ip) ? "tailscale" : "lan";
    }

    this.up = true;
    this.state.enabled = true;
    this.state.tunnel = mode === "tunnel" || undefined; // undefined is left out of the file, as before this was kept
    try {
      this.#save();
      this.sweep();
    } catch (error) {
      await this.stop("The phone settings could not be saved.").catch(() => {});
      throw error;
    }
    const view = this.status();
    this.#notify();
    return view;
  }

  /**
   * Another way in was chosen while the link is on: it listens where that one needs it, and nowhere else. The port
   * stays the same, because a tunnel was already told which one. What a phone has open is cut; it comes back by itself.
   */
  async #moveTo(host, turn) {
    if (this.host === host) return;
    const moved = this.#move(host, turn);
    this.moving = moved.catch(() => {}).then(() => (this.moving = null));
    await moved;
  }

  async #move(host, turn) {
    const [old, port] = [this.server, this.bridgePort];
    Object.assign(this, { server: null, bridgePort: 0 });
    const next = http.createServer((req, res) => this.#handle(req, res));
    const closed = new Promise((done) => old.close(() => done()));
    old.closeAllConnections();
    await closed;
    try {
      if (turn !== this.turn) throw failure(409, "The phone link was switched off meanwhile.");
      await new Promise((resolve, reject) => {
        next.once("error", reject);
        next.listen(port, host, () => (next.removeListener("error", reject), resolve()));
      });
      if (turn !== this.turn) throw failure(409, "The phone link was switched off meanwhile.");
    } catch (err) {
      next.close();
      if (turn === this.turn) await this.stop("The phone link could not change to the way you chose, so it is off. Switch it on again.").catch(() => {});
      throw err;
    }
    Object.assign(this, { server: next, bridgePort: port, host });
  }

  async #startTunnel(searchPath, turn) {
    const overtaken = () => failure(409, "The phone link was switched off meanwhile.");
    if (this.tunnelProc && this.tunnelUrl) return;
    const bin = findBin("cloudflared", searchPath);
    if (!bin) throw failure(400, "Install cloudflared first (`brew install cloudflared`) for remote tunnel access.");
    await this.#stopTunnel();
    if (turn !== this.turn) throw overtaken();
    await new Promise((resolve, reject) => {
      const child = spawn(bin, ["tunnel", "--no-autoupdate", "--url", `http://127.0.0.1:${this.bridgePort}`], { env: childEnv(), stdio: ["ignore", "pipe", "pipe"] });
      this.tunnelProc = child;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        void this.#stopTunnel(child);
        reject(failure(504, "cloudflared tunnel took too long to start."));
      }, 15_000);
      const scan = (chunk) => {
        const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i.exec(chunk.toString("utf8"));
        if (match && !settled && this.tunnelProc === child) {
          settled = true;
          clearTimeout(timer);
          this.tunnelUrl = match[0];
          resolve();
        }
      };
      child.stdout.on("data", scan);
      child.stderr.on("data", scan);
      const over = () => {
        const starting = !settled;
        if (starting) {
          settled = true;
          clearTimeout(timer);
          reject(turn === this.turn ? failure(500, "cloudflared tunnel exited unexpectedly.") : overtaken());
        }
        // An earlier one that ends late says nothing about the one that runs now.
        if (this.tunnelProc !== child) return;
        this.tunnelProc = null;
        this.tunnelUrl = "";
        // It was the way in. What would be left is an address on your Wi-Fi that nobody chose, so the link is closed.
        if (!starting) void this.stop("The tunnel program ended by itself, so the phone link is off.").catch(() => {}); // stop reports the failure in status
      };
      child.once("exit", over);
      child.once("error", over); // it could not be started at all
    });
  }

  /**
   * End the tunnel, and wait until it is gone. It is not asked nicely: cloudflared then goes on for up to half a
   * minute, and "off" would leave a public address open. It keeps nothing that could be lost.
   */
  async #stopTunnel(child = this.tunnelProc) {
    if (child === this.tunnelProc) {
      this.tunnelProc = null;
      this.tunnelUrl = "";
    }
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((done) => child.once("exit", done));
    child.kill("SIGKILL");
    await gone;
  }

  /**
   * Off, at once: it is written down first, so the link does not come back after a crash or a restart, the code to
   * pair with is worth nothing, and every phone is cut off in the middle of whatever it has open. (Left to itself
   * a server that closes waits for its open connections, and a phone holds one for as long as its page is open.)
   * `problem`: why, when it was not you who switched it off.
   */
  async stop(problem = "") {
    this.turn++;
    this.up = false;
    this.problem = problem;
    this.pairToken = null;
    let saveError;
    if (this.state.enabled || this.retryStop || this.pendingRemovals.size) {
      this.state.enabled = false;
      try {
        this.#save();
      } catch (error) {
        this.retryStop = true;
        this.problem = "Phone is off now. Save again before restarting the app.";
        saveError = error;
      }
    }
    const ended = this.#stopTunnel();
    clearInterval(this.sweeper);
    for (const id of [...this.open.keys()]) this.#cut(id);
    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.bridgePort = 0;
      const closed = new Promise((done) => srv.close(() => done()));
      srv.closeAllConnections();
      await closed;
    }
    await ended;
    const view = this.status();
    this.#notify();
    if (saveError) throw saveError;
    return view;
  }

  /** Take a phone off, or all of them: its pass is worth nothing from here on, and what it has open is cut. */
  revoke({ id = "", all = false } = {}) {
    const gone = this.state.devices.filter((device) => all || device.id === id);
    if (!all && !gone.length && !this.pendingRemovals.has(id)) throw failure(404, "Device not found.");
    if (all) this.pairToken = null; // nor does a phone that was about to pair
    this.#remove(gone, false);
    return this.status();
  }

  /**
   * Auto-resume bridge after server restart ONLY if previously enabled by the user, the way it was chosen. A tunnel
   * that does not start this time leaves the link off, and the status says why.
   */
  async resume() {
    if (this.state.enabled) {
      await this.start({ mode: this.state.tunnel ? "tunnel" : "auto" }).catch(() => {});
    }
  }

  shutdown() {
    void this.#stopTunnel();
    clearInterval(this.sweeper);
    this.up = false;
    try {
      this.server?.close();
      this.server?.closeAllConnections();
    } catch {
      // ignore
    }
    this.server = null;
    this.bridgePort = 0;
  }

  #handle(req, res) {
    let url;
    try {
      url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    } catch {
      res.writeHead(400, { "Cache-Control": "no-store" });
      return res.end();
    }
    // Another site open in the phone's browser may not use the phone's pass. (What is passed on below says that it
    // comes from the app's own page, so this is the place to look.)
    const origin = req.headers.origin;
    if (["cross-site", "same-site"].includes(req.headers["sec-fetch-site"]) && !(req.method === "GET" && req.headers["sec-fetch-mode"] === "navigate") || (origin && origin.replace(/^https?:\/\//, "") !== req.headers.host)) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ error: "This address only answers its own page." }));
    }

    // 1. Single-use QR pairing endpoint: /pair/<token>
    const pairMatch = /^\/pair\/([0-9a-f]{32})$/.exec(url.pathname);
    if (req.method === "GET" && pairMatch) {
      const given = pairMatch[1];
      if (!this.#code || !safeEqual(given, this.#code.token)) {
        res.writeHead(403, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(LOCKED_HTML);
      }
      // Consume single-use pairing token immediately
      this.pairToken = null;
      const sessionToken = randomBytes(32).toString("hex");
      const now = new Date(this.now()).toISOString();
      const device = {
        id: `dev_${randomBytes(6).toString("hex")}`,
        label: deviceLabel(req.headers["user-agent"] || ""),
        hash: this.#hash(sessionToken),
        ip: String(req.socket.remoteAddress || "").replace(/^::ffff:/, ""),
        createdAt: now,
        lastSeenAt: now,
      };
      this.state.devices.push(device);
      try {
        this.#save();
      } catch {
        this.state.devices.pop();
        this.#notify();
        res.writeHead(503, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
        return res.end("Could not save this phone. Ask for a new code and try again.");
      }
      this.#notify();

      const secure = url.protocol === "https:" || req.headers["x-forwarded-proto"] === "https";
      res.writeHead(302, {
        Location: "/",
        "Cache-Control": "no-store",
        "Set-Cookie": `${COOKIE_NAME}=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_TTL_MS / 1000}${secure ? "; Secure" : ""}`,
      });
      return res.end();
    }

    // 2. Every other request requires a valid paired device cookie
    const device = this.#deviceFor(req);
    if (!device) {
      if ((req.headers.accept || "").includes("application/json") || url.pathname.startsWith("/api/")) {
        res.writeHead(401, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
        return res.end(JSON.stringify({ error: "Pair this device via QR on your Mac first." }));
      }
      res.writeHead(401, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      return res.end(LOCKED_HTML);
    }

    // Block phone from calling /api/phone/* control mutations directly (Mac-only admin)
    if (req.method !== "GET" && url.pathname.startsWith("/api/phone")) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: "Phone pairing controls can only be changed on your Mac." }));
    }
    const parts = url.pathname.split("/").filter(Boolean);
    const foreground = parts[0] === "api" && (parts[1] === "projects" && ["studio-apps", "studio-app-handoffs", "studio-app-returns", "open-file"].includes(parts[3]) ||
      parts[1] === "rooms" && (parts[3] === "open-file" || parts[3] === "files" && parts[5] === "open"));
    if (req.method !== "GET" && foreground) {
      res.writeHead(403, { "Content-Type": "application/json; charset=utf-8" });
      return res.end(JSON.stringify({ error: "Open files and manage creative apps on your Mac." }));
    }

    device.lastSeenAt = new Date(this.now()).toISOString();

    // 3. Forward cleanly to loopback abracadabra server with authentic loopback headers & the link's own pass
    const headers = { ...req.headers };
    headers["x-abracadabra-client"] = "phone";
    delete headers["sec-fetch-site"];
    headers.host = `127.0.0.1:${this.port}`;
    headers.origin = `http://127.0.0.1:${this.port}`;
    headers.cookie = this.passes.phoneCookie();

    const upstream = http.request(
      {
        hostname: "127.0.0.1",
        port: this.port,
        path: req.url,
        method: req.method,
        headers,
      },
      (upRes) => {
        const outHeaders = { ...upRes.headers };
        // Never leak the internal Mac pass cookie back to the phone; keep phone cookie isolated.
        delete outHeaders["set-cookie"];
        res.writeHead(upRes.statusCode || 502, outHeaders);
        upRes.pipe(res);
      },
    );
    const held = { res, upstream };
    if (!this.open.has(device.id)) this.open.set(device.id, new Set());
    this.open.get(device.id).add(held);
    upstream.on("error", () => {
      if (res.destroyed) return; // cut on purpose, or the phone left
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      res.end("abracadabra server is unavailable.");
    });
    res.on("close", () => {
      this.open.get(device.id)?.delete(held);
      if (!res.writableEnded) upstream.destroy();
    });
    req.pipe(upstream);
  }
}
