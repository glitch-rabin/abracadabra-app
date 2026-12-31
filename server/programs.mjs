// The programs behind Claude and Codex, fetched when you ask for them. Only the downloaded Mac app does this.
//
// A clone brings them with "npm install". The downloaded app has no npm and does not carry them: together they are
// about 800 MB, and they are their makers' to hand out. So a press on "Get Claude" fetches Claude's from where its
// maker publishes it, and nothing else.
//
// What is fetched is fixed by the app's own package-lock.json: every package by its exact version, and by the
// fingerprint (sha512) of its file. A file with another fingerprint is thrown away. No script of a package is run.
//
// They go into "programs" in your data folder, never into the app: an app that changes itself is no longer the one
// its maker signed. An update of the app that names other versions fetches only what changed.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeWhole } from "./write.mjs";

const run = promisify(execFile);

/** What each agent needs: the package its adapter is, and the commands it is called by. */
const NEEDS = {
  claude: { from: "@agentclientprotocol/claude-agent-acp", commands: { "claude-agent-acp": "@agentclientprotocol/claude-agent-acp" } },
  codex: { from: "@agentclientprotocol/codex-acp", commands: { "codex-acp": "@agentclientprotocol/codex-acp", codex: "@openai/codex" } },
};
const AT_ONCE = 6;
const TRIES = 3;
const SILENT_MS = 45_000;
const ROOM = 1_500_000_000; // bytes that have to be free: the packed file and the unpacked program lie side by side for a moment

const fits = (list, here) => !Array.isArray(list) || (!list.includes(`!${here}`) && (list.every((item) => item.startsWith("!")) || list.includes(here)));

/**
 * Every package an agent needs on this machine, from the lock file: [{ at, url, integrity, bin }]. `at` is its place
 * ("node_modules/zod"). A package is looked for the way Node does it: beside the one that asks, then further up.
 */
export function packagesOf(lock, name, { platform = process.platform, arch = process.arch } = {}) {
  const all = lock.packages || {};
  const find = (from, wanted) => {
    for (let dir = from; ; ) {
      const at = `${dir ? `${dir}/` : ""}node_modules/${wanted}`;
      if (all[at]) return at;
      if (!dir) return "";
      const up = dir.lastIndexOf("/node_modules/");
      dir = up < 0 ? "" : dir.slice(0, up);
    }
  };
  const out = new Map();
  const add = (at) => {
    const item = all[at];
    if (out.has(at) || !fits(item.os, platform) || !fits(item.cpu, arch)) return;
    if (!/^https:\/\/registry\.npmjs\.org\//.test(item.resolved || "") || !/^sha512-/.test(item.integrity || "")) throw new Error(`The app's list of packages has no address and fingerprint for ${at}.`);
    out.set(at, { at, url: item.resolved, integrity: item.integrity, bin: item.bin || null });
    // "peer": what a package expects beside it. npm brings those too, unless they are marked as optional.
    const peers = Object.keys(item.peerDependencies || {}).map((one) => [one, Boolean(item.peerDependenciesMeta?.[one]?.optional)]);
    for (const [wanted, optional] of [...Object.keys(item.dependencies || {}).map((one) => [one, false]), ...peers, ...Object.keys(item.optionalDependencies || {}).map((one) => [one, true])]) {
      const next = find(at, wanted);
      if (next) add(next);
      else if (!optional) throw new Error(`The app's list of packages names ${wanted} and does not have it.`);
    }
  };
  add(find("", NEEDS[name].from));
  return [...out.values()];
}

const quoted = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

/**
 * `dir`: where they go. `lock`: the app's package-lock.json, read. `node`: the Node that runs them. A stranger's Mac
 * has none, or an old one, so the app's own is named in every command.
 * `registry`: where the files come from instead (the checks have a stand-in).
 */
export class Programs {
  #busy = new Map(); // agent -> the fetching that is under way
  #writing = Promise.resolve();

  constructor({ dir, lock, node = process.execPath, registry = "", platform, arch }) {
    this.dir = dir;
    this.lock = lock;
    this.node = node;
    this.registry = registry;
    this.here = { platform, arch };
    this.list = path.join(dir, "installed.json");
    this.kept = { wanted: [], packages: {} };
    try {
      const said = JSON.parse(fs.readFileSync(this.list, "utf8"));
      if (Array.isArray(said.wanted) && said.packages && typeof said.packages === "object") this.kept = { wanted: said.wanted.filter((name) => NEEDS[name]), packages: said.packages };
    } catch {
      // none yet, or not readable: what is missing is fetched again
    }
    // Written anew at every start: the app may have been moved since, and its Node with it.
    for (const name of Object.keys(NEEDS)) this.#commands(name);
  }

  static knows = (name) => Object.hasOwn(NEEDS, name);

  #has(item) {
    return this.kept.packages[item.at] === item.integrity && fs.existsSync(path.join(this.dir, item.at));
  }

  /** Is everything here that this agent needs, in the versions this app was made for? */
  ready(name) {
    return packagesOf(this.lock, name, this.here).every((item) => this.#has(item));
  }

  /** Agents you asked for before whose programs are not all here: an update of the app named others, or it broke off. */
  unfinished() {
    return this.kept.wanted.filter((name) => !this.ready(name));
  }

  /** The commands of an agent. Without all of its packages it has none: then it shows as not here. */
  #commands(name) {
    const bin = path.join(this.dir, "node_modules/.bin");
    const whole = this.ready(name);
    for (const [command, from] of Object.entries(NEEDS[name].commands)) {
      const file = path.join(bin, command);
      if (!whole) {
        fs.rmSync(file, { force: true });
        continue;
      }
      const at = `node_modules/${from}`;
      const said = this.lock.packages[at].bin;
      const script = path.join(this.dir, at, typeof said === "string" ? said : said[command]);
      fs.mkdirSync(bin, { recursive: true, mode: 0o700 });
      writeWhole(file, `#!/bin/sh\nexec ${quoted(this.node)} ${quoted(script)} "$@"\n`);
      fs.chmodSync(file, 0o700);
    }
  }

  #keep(change) {
    change(this.kept);
    // One after the other: several packages arrive at once.
    this.#writing = this.#writing.then(() => writeWhole(this.list, JSON.stringify(this.kept)));
    return this.#writing;
  }

  /**
   * Fetch what an agent needs. `onProgress({ bytes, of })` hears how far it is. Asked twice, it is done once.
   * It can be asked again after it failed: what already came stays.
   */
  fetch(name, onProgress = () => {}, { signal } = {}) {
    if (!this.#busy.has(name)) this.#busy.set(name, this.#fetchAll(name, onProgress, signal).finally(() => this.#busy.delete(name)));
    return this.#busy.get(name);
  }

  async #fetchAll(name, onProgress, signal) {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const missing = packagesOf(this.lock, name, this.here).filter((item) => !this.#has(item));
    if (missing.length) {
      const { bavail, bsize } = fs.statfsSync(this.dir);
      if (bavail * bsize < ROOM) throw new Error("There is not enough free space on this Mac. It needs about 1.5 GB for a moment.");
    }
    await this.#keep((kept) => kept.wanted.includes(name) || kept.wanted.push(name));
    const sizes = new Map();
    const got = new Map();
    const tell = () => onProgress({ bytes: [...got.values()].reduce((a, b) => a + b, 0), of: [...sizes.values()].reduce((a, b) => a + b, 0) });
    const stop = new AbortController();
    const ends = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal;
    // The programs themselves come first: they are nearly all of it, so how far it is can be told from the start.
    const big = (item) => (/-(darwin|linux|win32)-/.test(`${item.at}-`) ? 0 : 1);
    const depth = (item) => item.at.split("node_modules/").length;
    const work = async (queue) => {
      for (let item = queue.shift(); item; item = queue.shift()) {
        for (let turn = 1; ; turn++) {
          try {
            await this.#fetchOne(item, (bytes, of) => {
              got.set(item.at, bytes);
              if (of) sizes.set(item.at, of);
              tell();
            }, ends);
            break;
          } catch (err) {
            if (ends.aborted || turn === TRIES || err.final) throw err;
            await new Promise((done) => setTimeout(done, 700 * turn));
          }
        }
      }
    };
    // A package that lies inside another one comes after it: the outer one is put in its place whole.
    for (let level = 2; ; level++) {
      const left = packagesOf(this.lock, name, this.here).filter((item) => !this.#has(item));
      if (!left.length) break;
      if (level > 12) throw new Error("Its files do not stay where they are put. Try again.");
      const queue = left.filter((item) => depth(item) <= level).sort((a, b) => big(a) - big(b));
      const workers = Array.from({ length: AT_ONCE }, () => work(queue));
      try {
        await Promise.all(workers);
      } catch (err) {
        stop.abort();
        await Promise.allSettled(workers); // nothing writes any more once this fails
        throw err;
      }
    }
    this.#commands(name);
  }

  async #fetchOne(item, onBytes, ends) {
    const url = this.registry ? item.url.replace("https://registry.npmjs.org", this.registry) : item.url;
    const stage = path.join(this.dir, `.coming-${randomUUID()}`);
    fs.mkdirSync(stage, { mode: 0o700 });
    try {
      // Given up when nothing came for a while, however long the whole file takes.
      const quiet = new AbortController();
      let timer;
      const heard = () => {
        clearTimeout(timer);
        timer = setTimeout(() => quiet.abort(), SILENT_MS);
      };
      const packed = path.join(stage, "file.tgz");
      const hash = createHash("sha512");
      const out = await fs.promises.open(packed, "wx", 0o600);
      heard();
      try {
        const answer = await fetch(url, { signal: AbortSignal.any([ends, quiet.signal]) });
        // A plain no stays a no: only a service that is busy or broken for a moment is asked again.
        if (!answer.ok || !answer.body) throw Object.assign(new Error(`The package service answered ${answer.status}.`), { final: answer.status < 500 && ![408, 429].includes(answer.status) });
        const of = Number(answer.headers.get("content-length")) || 0;
        let bytes = 0;
        for await (const chunk of answer.body) {
          heard();
          hash.update(chunk);
          await out.write(chunk);
          onBytes((bytes += chunk.length), of);
        }
      } catch (err) {
        if (ends.aborted || /answered \d/.test(err.message)) throw err;
        throw new Error("The download broke off. Check the internet connection, then try again.");
      } finally {
        clearTimeout(timer);
        await out.close();
      }
      if (`sha512-${hash.digest("base64")}` !== item.integrity) throw Object.assign(new Error("A downloaded file is not the one this app was made for, so it was thrown away. Try again, or update the app."), { final: true });
      const unpacked = path.join(stage, "unpacked");
      fs.mkdirSync(unpacked);
      await run("/usr/bin/tar", ["-xzf", packed, "-C", unpacked, "--strip-components", "1"], { env: { PATH: "/usr/bin:/bin" } });
      ends.throwIfAborted();
      const place = path.join(this.dir, item.at);
      fs.mkdirSync(path.dirname(place), { recursive: true, mode: 0o700 });
      // A package can hold packages of its own (node_modules in it). They are entries of the list too, so they are
      // marked as gone with it and come again.
      if (fs.existsSync(place)) {
        for (const at of Object.keys(this.kept.packages)) if (at === item.at || at.startsWith(`${item.at}/`)) delete this.kept.packages[at];
        fs.renameSync(place, path.join(stage, "old"));
      }
      fs.renameSync(unpacked, place);
      await this.#keep((kept) => (kept.packages[item.at] = item.integrity));
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  }
}
