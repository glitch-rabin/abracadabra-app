// Your own picks, kept with your data and not with the code:
//   <home>/settings.json   { agents: { ID: { model, effort, settings } }, added: [ an agent you added, whole ] }
// The config (server/setup.mjs) holds what the app starts from. This lays your picks over
// it: which model an agent answers with, how hard it thinks, its other switches. An agent you added yourself is
// kept here whole. The config file is read and never written, so an update of the code never touches a pick,
// and a pick never shows up as a change to the code.
import fs from "node:fs";
import { writeWhole } from "./write.mjs";

/** What you can pick for an agent. Everything else about an agent is what the app comes with. */
const PICKS = ["model", "effort", "settings"];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export class Settings {
  /** `file`: where your picks are kept. `config`: what the app starts from; your picks are laid over it here. */
  constructor(file, config) {
    this.file = file;
    this.agents = config.agents ||= [];
    // What each agent starts from, before your picks: a pick equal to it is not worth keeping.
    this.starts = new Map(this.agents.map((def) => [def.id, structuredClone(Object.fromEntries(PICKS.map((key) => [key, def[key]])))]));
    const kept = this.#read();
    for (const def of this.agents) for (const key of PICKS) if (kept.agents?.[def.id]?.[key] !== undefined) def[key] = kept.agents[def.id][key];
    // An agent you added: it joins the others as it is kept, and cannot take the place of one the app comes with.
    this.added = (Array.isArray(kept.added) ? kept.added : []).filter((def) => def?.id && !this.starts.has(def.id));
    this.agents.push(...this.added);
  }

  /** What is kept, or nothing. A file that cannot be read is put aside under another name, never written over. */
  #read() {
    let text;
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch {
      return {};
    }
    try {
      const kept = JSON.parse(text);
      if (kept && typeof kept === "object" && !Array.isArray(kept)) return kept;
    } catch {
      // not something this app wrote
    }
    fs.renameSync(this.file, `${this.file}.unreadable`);
    console.error(`Your picks in ${this.file} could not be read. The file is kept as settings.json.unreadable, and the app starts with what it comes with.`);
    return {};
  }

  /** Write your picks down: for each agent only what differs from what the app starts from. */
  save() {
    const agents = {};
    for (const def of this.agents) {
      const start = this.starts.get(def.id);
      if (!start) continue; // one you added is kept whole, below
      const picks = Object.fromEntries(PICKS.filter((key) => def[key] !== undefined && !same(def[key], start[key])).map((key) => [key, def[key]]));
      if (Object.keys(picks).length) agents[def.id] = picks;
    }
    writeWhole(this.file, `${JSON.stringify({ agents, added: this.added }, null, 2)}\n`);
  }
}
