// Where each agent is in each chat: which session of its own program holds that chat, and how much of the chat
// it has been sent. Kept in one small file, so an agent can pick a chat back up after the server, or its own
// program, was started again. Ids and counts only: never a word of a chat.
//
//   { "<agent id>": { "<chat id>": { session, seen, brief, folder, at } } }
//
// session: the id the agent's program gave that session. seen: how many of the chat's messages it was sent.
// brief: the stamp of the brief it was told. folder: where it works there (a session belongs to its folder).
import fs from "node:fs";
import path from "node:path";
import { writeWhole } from "./write.mjs";

export class Places {
  constructor({ home }) {
    this.file = path.join(home, "places.json");
    try {
      this.all = JSON.parse(fs.readFileSync(this.file, "utf8")) || {};
    } catch {
      this.all = {}; // no file yet, or one that cannot be read: every agent starts fresh
    }
  }

  get(agent, room) {
    return this.all[agent]?.[room] || null;
  }

  set(agent, room, place) {
    (this.all[agent] ||= {})[room] = { ...place, at: new Date().toISOString() };
    this.#save();
  }

  drop(agent, room) {
    if (!this.all[agent]?.[room]) return;
    delete this.all[agent][room];
    if (!Object.keys(this.all[agent]).length) delete this.all[agent];
    this.#save();
  }

  /** Let go of the places in chats that are gone, and of agents that are gone. */
  keepOnly(agents, rooms) {
    let changed = false;
    for (const agent of Object.keys(this.all)) {
      if (!agents.has(agent)) {
        delete this.all[agent];
        changed = true;
        continue;
      }
      for (const room of Object.keys(this.all[agent])) {
        if (rooms.has(room)) continue;
        delete this.all[agent][room];
        changed = true;
      }
      if (!Object.keys(this.all[agent]).length) delete this.all[agent];
    }
    if (changed) this.#save();
  }

  // Written whole or not at all: a crash in the middle never leaves half a file.
  #save() {
    writeWhole(this.file, `${JSON.stringify(this.all, null, 2)}\n`);
  }
}
