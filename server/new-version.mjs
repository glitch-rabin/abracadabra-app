// "A new version is out." The app does not update itself: it tells you, and you decide.
//
// Once a day it asks the place its releases are at (GitHub) which one is the newest. That is one small question
// for an address everybody can open. It carries nothing about you, not even which version you have. The answer is
// the name of the newest release, and the comparing is done here. (GitHub sees the address of your internet
// connection, as every site you open does.) Settings, General, switches it off.
//
//   <home>/new-version.json   { off, at, newest, page, later }
//
// "releases" in the config names another place, for a version of your own, or false: then nobody is asked.
import fs from "node:fs";
import path from "node:path";
import { IN_CHECK } from "./setup.mjs";
import { writeWhole } from "./write.mjs";

/**
 * Where this app's releases are. While the stand-in word is still in it the code has no public address, and nobody
 * is asked. The word is written in two parts here, so that filling in the real address leaves none behind.
 */
export const UNFILLED = "OWN" + "ER";
const HOME = "https://github.com/glitch-rabin/abracadabra-app";
const DAY = 86_400_000;
const numbers = (version) => /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? ""))?.slice(1).map(Number);

/** Is version `a` newer than `b`? Only plain ones, like 0.2.0, count: a trial version is never offered. */
export function newer(a, b) {
  const [left, right] = [numbers(a), numbers(b)];
  if (!left || !right) return false;
  const at = left.findIndex((n, i) => n !== right[i]);
  return at >= 0 && left[at] > right[at];
}

/** The place to ask, or "" when nobody is asked. `named`: "releases" in the config. A check never asks the real one. */
export function placeOf(named, home = HOME) {
  if (named === undefined && process.env[IN_CHECK]) return "";
  let url;
  try {
    url = new URL(named === undefined ? home : typeof named === "string" ? named : "");
  } catch {
    return "";
  }
  const here = url.protocol === "http:" && url.hostname === "127.0.0.1";
  if ((url.protocol !== "https:" && !here) || url.pathname.startsWith(`/${UNFILLED}/`)) return "";
  return `${url.origin}${url.pathname}`.replace(/\/+$/, "");
}

export class NewVersion {
  #kept;
  #asking = null;

  /** `have`: the version that runs. `packed`: is it the downloaded app? `changed`: told when there is news. */
  constructor({ file, have, place, packed = false, chip = process.arch, changed = () => {}, now = Date.now, waitMs = 10_000 }) {
    Object.assign(this, { file, have, place, packed, chip, changed, now, waitMs });
    try {
      const kept = JSON.parse(fs.readFileSync(file, "utf8"));
      this.#kept = kept && typeof kept === "object" && !Array.isArray(kept) ? kept : {};
    } catch {
      this.#kept = {};
    }
  }

  /** What the page shows. `next`: the newer version. `later`: you said Later to it, so only Settings names it. */
  view() {
    const { off, newest, page, later } = this.#kept;
    const news = this.place && !off && newer(newest, this.have) && String(page).startsWith(`${new URL(this.place).origin}/`);
    // The file is for Macs with Apple silicon, and only the downloaded app is replaced by it.
    const fits = this.packed && this.chip === "arm64";
    return { can: Boolean(this.place), on: !off, have: this.have, next: news ? { version: newest, later: newest === later, app: fits, get: fits ? `${this.place}/releases/latest/download/abracadabra.dmg` : page, page } : null };
  }

  /** Ask when the last answer is a day old. Called often: it looks at the clock and mostly does nothing. */
  async due() {
    const since = this.now() - (Number(this.#kept.at) || 0);
    if (since >= 0 && since < DAY) return;
    await this.look();
  }

  /** Ask now. Without a network, or with an answer that makes no sense, nothing is said. */
  async look() {
    if (!this.place || this.#kept.off) return;
    await (this.#asking ||= this.#ask().finally(() => (this.#asking = null)));
  }

  async #ask() {
    const before = this.#kept.newest;
    let found;
    try {
      found = await this.#newest();
    } catch {
      return; // asked again within the hour
    }
    this.#keep({ at: this.now(), newest: found?.version || "", page: found?.page || "" });
    if (this.#kept.newest !== before && this.view().next) this.changed();
  }

  /** The place answers with an address that ends on the newest release's name. A repository that moved sends on first. */
  async #newest() {
    const { origin } = new URL(this.place);
    let address = `${this.place}/releases/latest`;
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(address, { method: "HEAD", redirect: "manual", headers: { "User-Agent": "abracadabra" }, signal: AbortSignal.timeout(this.waitMs) });
      if (res.status >= 500 || res.status === 429) throw new Error(`the answer was ${res.status}`);
      const to = res.headers.get("location");
      if (!to) return null;
      const next = new URL(to, address);
      if (next.origin !== origin) return null;
      const version = /\/releases\/tag\/v?(\d+\.\d+\.\d+)$/.exec(next.pathname)?.[1];
      if (version) return { version, page: `${next.origin}${next.pathname}` };
      address = next.href;
    }
    return null;
  }

  /** Not now: this version does not show itself again. The next one does. */
  later(version) {
    if (numbers(version)) this.#keep({ later: version });
    return this.view();
  }

  set(on) {
    this.#keep({ off: !on });
    return this.view();
  }

  #keep(fields) {
    this.#kept = { ...this.#kept, ...fields };
    try {
      writeWhole(this.file, `${JSON.stringify(this.#kept, null, 2)}\n`);
    } catch (err) {
      console.error(`${path.basename(this.file)} could not be written: ${err.message}`);
    }
  }
}
