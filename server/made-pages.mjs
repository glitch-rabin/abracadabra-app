// Pages an agent made, and the internet.
//
// A page an agent hands over is shown in a locked frame: it cannot reach the app, your chats or this Mac. It
// could still load a script, a font or a picture from any https address. An address can carry whatever the
// agent put into the page, so that is a way out with no yes from you.
//
// With the guard on (`"pagesFromInternet": "ask"`, what the app comes with), a made page loads nothing from the
// internet. What it carries inside itself still works. The app's own page can allow one page; the yes is for
// that page as it is, letter for letter, at the address it is shown from. A page that changed asks again, and
// so does the same page under another name: a page can read its own address, and could pass it on.
//
// A machine that starts from a whole config file of its own (the old way) and says nothing about this keeps
// things as they were before the guard existed: every page loads over https. `"pagesFromInternet": "always"`
// says the same in words. Any other value that is there, a misspelt one too, keeps the guard on.
//
//   <data folder>/pages-internet.json   { allowed: ["<the page's fingerprint>", …] }
import fs from "node:fs";
import { createHash } from "node:crypto";
import { writeWhole } from "./write.mjs";

// The rules a made page is served with. They travel with the page itself, so they also hold when its address
// is opened on its own:
// - "sandbox allow-scripts": the page gets no address of its own, so it cannot read the app, its chats or its
//   files, and it cannot take over the window. Its own scripts run.
// - It may load pictures, styles, fonts and scripts over https (and what it carries inside itself).
// - It may not connect anywhere by itself, send a form, or hold a frame. Nothing on this Mac (http) is in reach.
export const PAGE_RULES = [
  "sandbox allow-scripts",
  "default-src 'none'",
  "script-src 'unsafe-inline' https:",
  "style-src 'unsafe-inline' https:",
  "img-src data: blob: https:",
  "font-src data: https:",
  "media-src data: blob: https:",
  "connect-src 'none'",
  "frame-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");
/** The same rules with no address to load from: the page has what it carries, and nothing else. */
export const PAGE_RULES_ALONE = PAGE_RULES.replaceAll(" https:", "");

// The places in a page that load something over https. A plain link is not one: nothing is loaded until you
// press it, and a press inside the frame goes nowhere. What a yes could not unblock anyway (plain http, a
// frame) is not counted.
// A tag is taken whole first and looked at on its own, and no pattern holds two stretches of blanks side by
// side: a page built to keep this busy cannot (measured: a megabyte of any shape in a few milliseconds).
const TAG = /<(?:script|img|link|video|audio|source|track|input|image|use)\b[^>]*>?/gi;
const FROM = /\s(?:src|href|srcset|poster|xlink:href)\s*=\s*(?:["']\s*)?https:\/\//i;
const MAP = /\stype\s*=\s*["']?importmap/i;
const REST = [/url\(\s*(?:["']\s*)?https:\/\//i, /@import\s+["']https:\/\//i, /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'`]https:\/\//i];

/** Does this page load something from the internet? A hint for the line the app shows, not the guard itself. */
export function wantsInternet(html) {
  const text = Buffer.isBuffer(html) ? html.toString("utf8") : String(html || "");
  for (const [tag] of text.matchAll(TAG)) if (FROM.test(tag) || MAP.test(tag)) return true;
  return REST.some((shape) => shape.test(text));
}

const KEEP = 500; // the newest yeses that are kept

export class PageGuard {
  /**
   * `file`: where the pages you allowed are kept. `setting`: what the config says ("ask", "always", or nothing
   * at all). Nothing at all leaves the guard off; "always" too; anything else that is there keeps it on.
   */
  constructor({ file, setting }) {
    Object.assign(this, { file, ask: setting !== undefined && setting !== "always" });
    this.allowed = new Set(this.#read());
    this.seen = new Map(); // a page the app's own page asked about: only such a page can be allowed
  }

  #read() {
    try {
      const kept = JSON.parse(fs.readFileSync(this.file, "utf8"));
      return Array.isArray(kept?.allowed) ? kept.allowed.filter((id) => /^[0-9a-f]{64}$/.test(id)) : [];
    } catch {
      return []; // no file yet, or not one this app wrote: nothing is allowed
    }
  }

  /**
   * A page's fingerprint: the page letter for letter, at the address it is shown from (`where`, as the page
   * itself can read it). The same text somewhere else, or reached with something extra in the address, is
   * another page.
   */
  idOf(html, where) {
    return createHash("sha256").update(String(where)).update("\0").update(html).digest("hex");
  }

  /** May this page load from the internet? Without the guard every page may, as it always did. */
  open(html, where) {
    return !this.ask || this.allowed.has(this.idOf(html, where));
  }

  /** What the app's own page is told when it asks about a page it is about to show. */
  about(html, where) {
    if (!this.ask) return { ask: false, wants: false, allowed: true, id: "" };
    const id = this.idOf(html, where);
    this.seen.set(id, true);
    if (this.seen.size > KEEP) this.seen.delete(this.seen.keys().next().value);
    return { ask: true, wants: wantsInternet(html), allowed: this.allowed.has(id), id };
  }

  /** Allow one page that was asked about. False for a page nobody asked about. */
  allow(id) {
    if (!this.seen.has(id) && !this.allowed.has(id)) return false;
    this.allowed.delete(id);
    this.allowed.add(id); // newest last
    while (this.allowed.size > KEEP) this.allowed.delete(this.allowed.values().next().value);
    writeWhole(this.file, JSON.stringify({ allowed: [...this.allowed] }, null, 2) + "\n");
    return true;
  }
}
