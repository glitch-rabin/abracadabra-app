// Projects, chats and messages, kept as plain files so anything can read them:
//   <home>/about.md                    what every agent should know about you
//   <home>/projects.json               list of projects
//   <home>/projects/<id>/brief.md      the brief every agent in the project reads
//   <home>/projects/<id>/files/        the project's folder, until you point it at a real one
//   <home>/rooms.json                  list of chats
//   <home>/rooms/<id>/log.jsonl        one message per line
//   <home>/rooms/<id>/files/           the pictures and files you attached in that chat
// The lists, About you and the briefs are written whole or not at all (write.mjs): a write that stops in the
// middle leaves what was there. A message is one line added to its chat's log: a write that stops in the middle
// leaves half a line at its end, which is passed over, and the next message starts on a line of its own.
import fs from "node:fs";
import path from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { cleanName, describe, diskName } from "./files.mjs";
import { writeWhole } from "./write.mjs";

const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};
const readText = (file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
const slug = (name, fallback) =>
  String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || fallback;


// The time something was written. Never the same twice and never going back: what was written later always
// carries the later time, also when two things are written within the same millisecond. Chats and messages are
// listed by this time, most recent first, so without it two things written at once would land in either order.
let lastStamp = 0;
function stamp() {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  return new Date(lastStamp).toISOString();
}

export class Store {
  constructor(home) {
    this.home = home;
    this.projects = new Map();
    this.rooms = new Map();
    this.aboutFile = path.join(home, "about.md");
    this.projectIndex = path.join(home, "projects.json");
    this.roomIndex = path.join(home, "rooms.json");
    fs.mkdirSync(path.join(home, "rooms"), { recursive: true });
    fs.mkdirSync(path.join(home, "projects"), { recursive: true });

    for (const meta of parse(readText(this.projectIndex)) || []) this.#loadProject(meta);
    // The first project of a new data folder. Its agents work in a folder of the app's own, and ask before they change
    // something there, as the welcome says. (In a project you make yourself without a folder they do not have to.)
    if (!this.projects.size) this.updateProject(this.createProject("General").id, { hands: "ask" });
    const fallback = this.projects.keys().next().value;
    // Chats from the first version had no project: they move into the first one.
    for (const meta of parse(readText(this.roomIndex)) || []) {
      this.#loadRoom({ to: [], ...meta, project: this.projects.has(meta.project) ? meta.project : fallback });
    }
    if (!this.rooms.size) this.createRoom({ project: fallback });
    this.#saveRooms();
    for (const room of this.rooms.values()) this.#clearForgottenFiles(room);
  }

  // ---------------------------------------------------------------- you
  about() {
    return readText(this.aboutFile);
  }

  setAbout(text) {
    writeWhole(this.aboutFile, String(text ?? ""));
  }

  // ---------------------------------------------------------------- projects
  #loadProject(meta) {
    const dir = path.join(this.home, "projects", meta.id);
    fs.mkdirSync(path.join(dir, "files"), { recursive: true });
    this.projects.set(meta.id, { ...meta, dir });
  }

  #saveProjects() {
    const list = [...this.projects.values()].map(({ id, name, folder, hands, icon, iconColor, createdAt }) => ({
      id,
      name,
      folder: folder || null,
      ...(hands ? { hands } : {}),
      ...(icon ? { icon } : {}),
      ...(iconColor ? { iconColor } : {}),
      createdAt,
    }));
    writeWhole(this.projectIndex, JSON.stringify(list, null, 2));
  }

  createProject(name, folder = null) {
    const clean = String(name || "").trim().slice(0, 40).trim() || "Project";
    const base = slug(clean, "project");
    let id = base;
    for (let n = 2; this.projects.has(id); n++) id = `${base}-${n}`;
    this.#loadProject({ id, name: clean, folder, createdAt: stamp() });
    this.#saveProjects();
    return this.projects.get(id);
  }

  updateProject(id, { name, folder, hands, icon, iconColor }) {
    const project = this.projects.get(id);
    if (name !== undefined) project.name = String(name).trim().slice(0, 40).trim() || project.name;
    if (folder !== undefined) project.folder = folder || null;
    if (hands !== undefined) project.hands = hands;
    if (icon !== undefined) project.icon = String(icon || "");
    if (iconColor !== undefined) project.iconColor = String(iconColor || "");
    this.#saveProjects();
    return project;
  }

  /** Where the agents of this project work. */
  folderOf(project) {
    return project.folder || path.join(project.dir, "files");
  }

  brief(project) {
    return readText(path.join(project.dir, "brief.md"));
  }

  setBrief(project, text) {
    writeWhole(path.join(project.dir, "brief.md"), String(text ?? ""));
  }

  // ---------------------------------------------------------------- project icons
  #clearIconFiles(project) {
    for (const ext of [".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif"]) {
      try {
        fs.rmSync(path.join(project.dir, `icon${ext}`), { force: true });
      } catch {
        // ignore missing
      }
    }
  }

  saveProjectIcon(project, bytes, ext = ".png") {
    const safeExt = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext) ? ext : ".png";
    this.#clearIconFiles(project);
    fs.writeFileSync(path.join(project.dir, `icon${safeExt}`), bytes);
    project.icon = String(Date.now());
    this.#saveProjects();
    return project.icon;
  }

  projectIconFile(project) {
    for (const ext of [".png", ".jpg", ".jpeg", ".webp", ".gif"]) {
      const file = path.join(project.dir, `icon${ext}`);
      if (fs.existsSync(file)) return file;
    }
    return null;
  }

  clearProjectIcon(project) {
    this.#clearIconFiles(project);
    project.icon = "";
    project.iconColor = "";
    this.#saveProjects();
  }

  // ---------------------------------------------------------------- project notes (<project>/notes/*.md)
  notesDir(project) {
    return path.join(project.dir, "notes");
  }

  #noteFile(project, noteSlug) {
    const clean = String(noteSlug || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(clean)) return null;
    const dir = this.notesDir(project);
    const full = path.join(dir, `${clean}.md`);
    return full.startsWith(dir + path.sep) ? full : null;
  }

  listNotes(project) {
    const dir = this.notesDir(project);
    let names = [];
    try {
      names = fs.readdirSync(dir).filter((name) => name.endsWith(".md"));
    } catch {
      return [];
    }
    const notes = [];
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        const st = fs.statSync(file);
        if (!st.isFile()) continue;
        const text = readText(file);
        const noteSlug = name.slice(0, -3);
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const heading = lines.find((l) => /^#{1,3}\s+/.test(l));
        const title = heading ? heading.replace(/^#{1,3}\s+/, "").slice(0, 80) : noteSlug.replace(/-/g, " ");
        const bodyLine = lines.find((l) => l !== heading) || "";
        notes.push({
          slug: noteSlug,
          title,
          preview: bodyLine.replace(/[`*_#>]/g, "").slice(0, 140),
          updatedAt: new Date(st.mtimeMs).toISOString(),
          size: st.size,
        });
      } catch {
        // skip vanished file
      }
    }
    return notes.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }

  readNote(project, noteSlug) {
    const file = this.#noteFile(project, noteSlug);
    if (!file || !fs.existsSync(file)) return null;
    const st = fs.statSync(file);
    const text = readText(file);
    const clean = path.basename(file, ".md");
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const heading = lines.find((l) => /^#{1,3}\s+/.test(l));
    const title = heading ? heading.replace(/^#{1,3}\s+/, "").slice(0, 80) : clean.replace(/-/g, " ");
    return { slug: clean, title, text, updatedAt: new Date(st.mtimeMs).toISOString() };
  }

  saveNote(project, { slug: givenSlug = "", title = "", text = "" } = {}) {
    const dir = this.notesDir(project);
    fs.mkdirSync(dir, { recursive: true });
    const cleanTitle = String(title || "").replace(/\s+/g, " ").trim().slice(0, 80);
    let rawText = String(text ?? "").slice(0, 40_000);
    let noteSlug = String(givenSlug || "").trim().toLowerCase();
    if (noteSlug) {
      if (!/^[a-z0-9][a-z0-9-]{0,60}$/.test(noteSlug)) throw Object.assign(new Error("Invalid note slug."), { status: 400 });
    } else {
      const base = slug(cleanTitle || rawText.split("\n")[0] || "note", "note");
      noteSlug = base;
      for (let n = 2; fs.existsSync(path.join(dir, `${noteSlug}.md`)); n++) noteSlug = `${base}-${n}`;
    }
    if (cleanTitle && !/^\s*#{1,3}\s+/.test(rawText)) {
      rawText = `# ${cleanTitle}\n\n${rawText.trimStart()}`;
    }
    if (!rawText.trim()) throw Object.assign(new Error("Write something in the note first."), { status: 400 });
    const file = path.join(dir, `${noteSlug}.md`);
    writeWhole(file, rawText.endsWith("\n") ? rawText : `${rawText}\n`);
    return this.readNote(project, noteSlug);
  }

  removeNote(project, noteSlug) {
    const file = this.#noteFile(project, noteSlug);
    if (!file || !fs.existsSync(file)) throw Object.assign(new Error("There is no such note."), { status: 404 });
    fs.rmSync(file, { force: true });
    return { ok: true };
  }

  // ---------------------------------------------------------------- chats
  #loadRoom(meta) {
    const dir = path.join(this.home, "rooms", meta.id);
    const log = path.join(dir, "log.jsonl");
    fs.mkdirSync(dir, { recursive: true });
    const messages = [];
    const byId = new Map();
    const text = readText(log);
    for (const record of text.split("\n").filter(Boolean).map(parse)) {
      if (!record) continue;
      if (record.kind === "patch") {
        // A later change to an earlier message, for example "you picked this answer".
        Object.assign(byId.get(record.target) || {}, record.set);
        continue;
      }
      messages.push(record);
      byId.set(record.id, record);
    }
    // When it was written in last: what the list says, or the last message in its log if that is later (a
    // message is in the log before the list is written, so the list can be one message behind after a crash).
    const said = messages.findLast((message) => message.kind === "msg")?.ts || "";
    const updatedAt = (said > (meta.updatedAt || "") ? said : meta.updatedAt) || messages.at(-1)?.ts || meta.createdAt;
    this.rooms.set(meta.id, { ...meta, updatedAt, dir, log, messages, torn: text !== "" && !text.endsWith("\n") });
  }

  /** Add a line to a chat's log. `room.torn`: the last write stopped in the middle, so its line has to be ended first. */
  #add(room, record) {
    const line = `${room.torn ? "\n" : ""}${JSON.stringify(record)}\n`;
    room.torn = true; // until it is known to be written
    fs.appendFileSync(room.log, line);
    room.torn = false;
  }

  #saveRooms() {
    const list = [...this.rooms.values()].map(({ id, name, project, doorVersion, workId, to, one, chief, lead, workers, workerConfig, extraSeats, mode, oneAgent, compare, swarmLead, swarmCombo, picks, auto, archived, done, doneAt, task, createdAt, updatedAt }) => ({
      id,
      name,
      project,
      ...(doorVersion ? { doorVersion } : {}),
      ...(workId ? {workId} : {}),
      to: to || [],
      ...(one ? { one: true } : {}), // a chat with one agent; left out for a chat with several
      ...(chief ? { chief: true } : {}), // cross-project Chief of Staff room
      ...(lead ? { lead } : {}), // Swarm mode lead orchestrator id; left out when off
      ...(Array.isArray(workers) ? { workers } : {}), // explicit worker pool; omitted = all ready subs
      ...(workerConfig && Object.keys(workerConfig).length ? { workerConfig } : {}), // per-worker { count, model, effort, role }
      ...(Array.isArray(extraSeats) && extraSeats.length ? { extraSeats } : {}), // more models of an app, and the lead's own app (server/seats.mjs)
      ...(mode ? { mode } : {}),
      ...(oneAgent ? { oneAgent } : {}),
      ...(Array.isArray(compare) && compare.length ? { compare } : {}),
      ...(swarmLead ? { swarmLead } : {}),
      ...(swarmCombo ? { swarmCombo } : {}),
      ...(picks && Object.keys(picks).length ? { picks } : {}),
      auto: Boolean(auto),
      archived: Boolean(archived),
      done: Boolean(done), // a task you finished: it leaves the inbox until something new is written in it
      doneAt: doneAt || "",
      ...(task === undefined ? {} : { task: Boolean(task) }), // kept in the inbox as a task; left out until it was ever set
      createdAt,
      updatedAt,
    }));
    writeWhole(this.roomIndex, JSON.stringify(list, null, 2));
  }

  createRoom({ project, name, workId, to = [], one = false, chief = false, lead = "", workers = null, workerConfig = null, extraSeats = null, mode, oneAgent, compare, swarmLead, swarmCombo, picks }) {
    let id;
    do id = `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
    while (this.rooms.has(id));
    const clean = String(name || "").trim().slice(0, 60).trim();
    const now = stamp();
    this.#loadRoom({
      id,
      name: clean || "New chat",
      project,
      ...(workId ? {workId} : {}),
      to,
      one: Boolean(one),
      ...(chief ? { chief: true } : {}),
      ...(lead ? { lead } : {}),
      ...(Array.isArray(workers) ? { workers } : {}),
      ...(workerConfig && Object.keys(workerConfig).length ? { workerConfig } : {}),
      ...(Array.isArray(extraSeats) && extraSeats.length ? { extraSeats } : {}),
      ...(mode ? { mode } : {}),
      ...(oneAgent ? { oneAgent } : {}),
      ...(Array.isArray(compare) && compare.length ? { compare } : {}),
      ...(swarmLead ? { swarmLead } : {}),
      ...(swarmCombo ? { swarmCombo } : {}),
      ...(picks && Object.keys(picks).length ? { picks } : {}),
      auto: !clean && !chief,
      createdAt: now,
      updatedAt: now,
    });
    this.#saveRooms();
    return this.rooms.get(id);
  }

  /** Find or create the pinned cross-project Chief of Staff room. */
  findOrCreateChief({ to = [], one = true } = {}) {
    const existing = [...this.rooms.values()].find((r) => r.chief && !r.archived);
    if (existing) return existing;
    const project = this.projects.keys().next().value;
    return this.createRoom({ project, name: "Chief of Staff", to, one, chief: true });
  }

  updateRoom(id, fields) {
    const room = this.rooms.get(id);
    // A previous tool pass stays revoked even if this chat moves back or the server restarts.
    if (fields.project !== undefined && room.project !== fields.project) room.doorVersion = randomUUID();
    for (const key of ["name", "project", "to", "one", "chief", "lead", "workers", "workerConfig", "extraSeats", "mode", "oneAgent", "compare", "swarmLead", "swarmCombo", "picks", "auto", "archived", "done", "doneAt", "task"]) {
      if (fields[key] !== undefined) room[key] = fields[key];
    }
    this.#saveRooms();
    return room;
  }

  append(roomId, fields) {
    const room = this.rooms.get(roomId);
    const message = { id: randomUUID(), room: roomId, ts: stamp(), kind: "msg", ...fields };
    room.messages.push(message);
    this.#add(room, message);
    if (message.kind === "msg") {
      room.updatedAt = message.ts;
      this.#saveRooms();
    }
    return message;
  }

  // ---------------------------------------------------------------- files you attach
  /** Save a picture or file in its chat. Returns what the page and the log keep about it. */
  saveFile(roomId, givenName, bytes) {
    const room = this.rooms.get(roomId);
    const dir = path.join(room.dir, "files");
    fs.mkdirSync(dir, { recursive: true });
    const name = cleanName(givenName);
    const { ext, ...what } = describe(bytes, name);
    let id;
    do id = `f${randomBytes(8).toString("hex")}`;
    while (this.findFile(roomId, id));
    fs.writeFileSync(path.join(dir, diskName(id, name, ext)), bytes);
    return { id, name, ...what, size: bytes.length };
  }

  /** A picture or file you added to a message but never sent (say, the window was reloaded first) is deleted after a day. */
  #clearForgottenFiles(room) {
    const dir = path.join(room.dir, "files");
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return; // nothing was ever attached in this chat
    }
    const sent = new Set(room.messages.flatMap((m) => (m.attached || []).map((item) => item.id)));
    const dayAgo = Date.now() - 24 * 60 * 60 * 1000;
    for (const name of names) {
      const id = name.slice(0, 17);
      const file = path.join(dir, name);
      if (/^f[0-9a-f]{16}$/.test(id) && !sent.has(id) && fs.statSync(file).mtimeMs < dayAgo) fs.rmSync(file, { force: true });
    }
  }

  /** Where a saved file is on disk, or null. Only a real id finds anything. */
  findFile(roomId, id) {
    const room = this.rooms.get(roomId);
    if (!room || !/^f[0-9a-f]{16}$/.test(String(id))) return null;
    const dir = path.join(room.dir, "files");
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return null;
    }
    const name = names.find((entry) => entry === id || entry.startsWith(`${id}-`) || entry.startsWith(`${id}.`));
    return name ? path.join(dir, name) : null;
  }

  /** What a saved file is, read again from the file itself. */
  fileRecord(roomId, id, givenName) {
    const file = this.findFile(roomId, id);
    if (!file) return null;
    const bytes = fs.readFileSync(file);
    const name = cleanName(givenName);
    const { ext, ...what } = describe(bytes, name);
    return { id, name, ...what, size: bytes.length };
  }

  /** Is this file part of a message in its chat? */
  fileInUse(roomId, id) {
    return this.rooms.get(roomId).messages.some((m) => m.attached?.some((item) => item.id === id));
  }

  removeFile(roomId, id) {
    const file = this.findFile(roomId, id);
    if (file) fs.rmSync(file, { force: true });
    return Boolean(file);
  }

  /** Change an earlier message. The log stays append-only: the change is its own line. */
  patch(roomId, messageId, set) {
    const room = this.rooms.get(roomId);
    const message = room.messages.find((item) => item.id === messageId);
    if (!message) return null;
    Object.assign(message, set);
    this.#add(room, { kind: "patch", target: messageId, set });
    return message;
  }
}
