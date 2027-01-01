// The parts of the app you can switch on and off.
//
// Always there: chats (one agent, Compare, Swarm), your agents, the shared memory, briefs and notes, the
// inbox of what needs you, and the connectors your agent programs already have. Everything else is a part.
//
//   <data folder>/parts.json   { welcomed: "2026-12-29T…" or "", on: ["studio", …] }
//   <data folder>/parts.known  a mark: a choice was written down here once
//
// A new machine starts with every part off and a welcome that asks. A machine that already has chats and never made
// a choice (it is from before there were parts) starts with every part on, as it always was, and sees no welcome:
// that is written down at once. From then on a choice that is gone or cannot be read is never taken for "from
// before": every part is off and the page says so, because nobody's yes to spending or sending is left to go by.
// A part that is off answers nothing that changes something, starts no timer, and is not offered to an agent.
import fs from "node:fs";
import path from "node:path";
import { writeWhole } from "./write.mjs";

/** Every part: what it is, and in a few words what it needs. The steps are in its guide (web/ui/part-guides.js). */
export const PARTS = [
  { id: "studio", name: "Studio", about: "Make pictures, video and sound.", needs: "Higgsfield, Kie.ai, FLORA or similar" },
  { id: "socials", name: "Socials", about: "Read feeds, draft posts, send on your yes.", needs: "keys to post and to read feeds" },
  { id: "analytics", name: "Analytics", about: "Your visitors, search and ads as reports.", needs: "Google, Meta Ads or Promptwatch" },
  { id: "team", name: "Team inbox", about: "Mail and requests arrive as tasks.", needs: "an AgentMail key and luck, gl lol" },
  { id: "connections", name: "Connections", about: "A catalog of tools to connect.", needs: "an account with each tool" },
  { id: "tools", name: "Tools", about: "Small tools your agents build for you.", needs: "nothing" },
  { id: "phone", name: "Phone", about: "Reach your chats from your phone.", needs: "the same Wi-Fi as this Mac" },
  { id: "mac", name: "Mac control", about: "Let agents drive apps on this Mac.", needs: "one macOS permission" },
];
const KNOWN = new Set(PARTS.map((part) => part.id));

// The first word of an address after /api/, for the addresses that are one part's own. What several parts
// share (integrations, the workbench, a project's made things) and the core belong to no part.
const WORDS = [
  [/^(studio|studio-.+)$/, "studio"],
  [/^(socials|socials-.+|feeds|feeds-.+|x-signin)$/, "socials"],
  [/^growth-.+$/, "analytics"],
  [/^project-inbox$/, "team"],
  [/^(tools|draft-schedules)$/, "tools"],
  [/^phone$/, "phone"],
  [/^app-control$/, "mac"],
];
// The third word of a project's address: /api/projects/ID/WORD.
// "made" is what the picture editor and a capture keep (looking at what was made is open, as all reading is).
// "video" is the video editor, and the sequence it builds. "refs" takes a file from this Mac for the Studio's box
// and for a post in Socials: it is there while either is.
const PROJECT_WORDS = [
  [/^(picture-ads|picture-choice|picture-example|studio-.+|made|video)$/, "studio"],
  [/^refs$/, "studio", "socials"],
  [/^social-results$/, "socials"],
  [/^experiments$/, "analytics"],
];
const match = (table, word) => table.find(([shape]) => shape.test(word || ""))?.slice(1) || [];

/**
 * The parts an address belongs to: none for the core, and more than one for what is there while any of them is on.
 * `words`: the address split at its slashes.
 */
export function partsOfAddress(words) {
  if (words[0] !== "api") return [];
  if (words[1] === "projects") return match(PROJECT_WORDS, words[3]);
  return match(WORDS, words[1]);
}

/** The part a call at an agent's door belongs to, or "" for the core (memory, the swarm's board, a chat's status). */
export function partOfDoor(words) {
  const [, , area, ask = ""] = words;
  if (area === "studio") return ask === "app-control" ? "mac" : "studio";
  if (area === "tools") return "tools";
  if (area === "connections") return "connections";
  if (area === "workspace" && ask.startsWith("socials-")) return "socials";
  return "";
}

export class Parts {
  /**
   * `file`: where your choices are kept. `fresh`: this data folder had no chats before this start.
   * `named`: a setting that names the parts that are on ("all", "none", or a list); it wins over the file and
   * needs no welcome. `onChange(id, on)`: told when a part is switched.
   */
  constructor({ file, fresh, named = "", onChange = () => {} }) {
    Object.assign(this, { file, onChange, lost: false, times: new Map() }); // times: how often a part was switched on
    this.mark = path.join(path.dirname(file), "parts.known");
    this.named = String(named || "").trim();
    const { kept, lost } = this.#read();
    if (this.named) {
      const list = this.named.toLowerCase();
      this.live = new Set(list === "all" ? KNOWN : list === "none" ? [] : list.split(",").map((word) => word.trim()).filter((word) => KNOWN.has(word)));
      this.welcomed = "set by a setting";
    } else if (kept) {
      this.live = new Set((Array.isArray(kept.on) ? kept.on : []).filter((id) => KNOWN.has(id)));
      this.welcomed = typeof kept.welcomed === "string" ? kept.welcomed : "";
      this.lost = kept.lost === true; // not chosen anew since they were lost
      this.#marked();
    } else if (lost) {
      this.live = new Set();
      this.welcomed = fresh ? "" : "before the choice was lost";
      this.lost = !fresh; // a machine with no chats asks in its welcome anyway
      this.#save();
    } else {
      // No choice was ever made here: a machine with chats keeps everything, a new one starts with the core.
      this.live = new Set(fresh ? [] : KNOWN);
      this.welcomed = fresh ? "" : "before the welcome existed";
      // Both are written down at once. A new machine's data folder holds a first chat by its next start, and would
      // look like one from before parts existed. And one from before is that only once.
      this.#save();
    }
  }

  /**
   * What is kept: { kept }, and { lost: true } when a choice was made here once and is gone, or is there and cannot
   * be read. A file that is not this app's is put aside under another name, never written over.
   */
  #read() {
    let text;
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch (err) {
      const lost = err.code !== "ENOENT" || fs.existsSync(this.mark);
      if (lost) console.error(`Your parts in ${this.file} could not be read (${err.code}), so every part is off.`);
      return { kept: null, lost };
    }
    try {
      const kept = JSON.parse(text);
      if (kept && typeof kept === "object" && !Array.isArray(kept) && Array.isArray(kept.on)) return { kept, lost: false };
    } catch {
      // not something this app wrote
    }
    try {
      fs.renameSync(this.file, `${this.file}.unreadable`);
    } catch {
      // it stays where it is; writing over it is what #save would do then, and that is tried below
    }
    console.error(`Your parts in ${this.file} could not be read, so every part is off. The file is kept as parts.json.unreadable.`);
    return { kept: null, lost: true };
  }

  /** The mark that a choice was written down here once. */
  #marked() {
    if (!fs.existsSync(this.mark)) writeWhole(this.mark, "The parts of this app were chosen here. Without parts.json beside this file, every part is off.\n");
  }

  #save() {
    if (this.named) return; // a setting decides: nothing of it is written down
    this.#marked();
    writeWhole(this.file, `${JSON.stringify({ welcomed: this.welcomed, on: PARTS.map((part) => part.id).filter((id) => this.live.has(id)), ...(this.lost ? { lost: true } : {}) }, null, 2)}\n`);
  }

  on(id) {
    return this.live.has(id);
  }

  /**
   * 0 while a part is off, and otherwise a number that is a new one each time it is switched on. Work that takes a
   * while remembers it at its start and stops when it is another one: whoever switched the part off called that work
   * off, also when the part is on again by now.
   */
  since(id) {
    return this.on(id) ? 1 + (this.times.get(id) || 0) : 0;
  }

  /** The ids that are on, in the order of PARTS. */
  list() {
    return PARTS.map((part) => part.id).filter((id) => this.live.has(id));
  }

  /** What the page is told. "partsLost": what was chosen here could not be read, and nothing was chosen since. */
  view() {
    return { welcomed: Boolean(this.welcomed), ...(this.lost ? { partsLost: true } : {}), parts: PARTS.map((part) => ({ ...part, on: this.live.has(part.id) })) };
  }

  savePending = false;

  set(id, on) {
    if (!KNOWN.has(id)) throw Object.assign(new Error(`There is no part named "${id}".`), { status: 404 });
    this.lost = false; // you are choosing: the note about the lost choice has done its work
    const changed = this.live.has(id) !== Boolean(on);
    if (!changed && !this.savePending) return this.view();
    if (on) this.live.add(id);
    else this.live.delete(id);
    try {
      this.#save();
      this.savePending = false;
    } catch (error) {
      // Revocation is immediate even on a full disk. A failed enable grants nothing.
      this.savePending = true;
      if (changed && on) this.live.delete(id);
      throw error;
    } finally {
      if (changed && !on) this.onChange(id, false);
    }
    if (changed && on) {
      this.times.set(id, (this.times.get(id) || 0) + 1);
      this.onChange(id, true);
    }
    return this.view();
  }

  /** The welcome is over. */
  welcome() {
    if (!this.welcomed) {
      this.welcomed = new Date().toISOString();
      this.#save();
    }
    return this.view();
  }
}
