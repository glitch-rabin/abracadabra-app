// Shared memory: user-shared sources plus notes for the current project.
//   <home>/memory/<name>.md   notes saved here, by you or by an agent: one fact per file
//   <home>/memory.json        which of your tools' folders and mounted vaults are switched on
// Your AI tools keep notes of their own on this Mac (Claude Code, Hermes, Codex, Gemini, Grok, Antigravity),
// and you can mount any local Markdown folder or Obsidian vault recursively (read-only).
// Search uses fast in-memory BM25 ranking with prefix-stem matching, phrase boost, and [[wikilink]] awareness.
import fs from "node:fs";
import path from "node:path";
import { writeWhole } from "./write.mjs";

const HERE = "here";
const PROJECT_NOTES = "project-notes:";
const CHIEF = "@chief"; // Project ids are slugs. Never attach a Chief's synthesis to its host project.
// Only the user's Memory page omits the room. Agents always pass the server's room, never a requested scope.
function scopeFor(room) {
  if (room === undefined) return null;
  if (room?.chief === true) return CHIEF;
  if (!room?.project || room.project === CHIEF) throw new Error("Memory needs a project.");
  return room.project;
}

const KINDS = ["user", "feedback", "project", "reference", "note"];
/** A note can be long. An agent gets this much of it at most. */
const MAX_TEXT = 12_000;
const SKIP_DIRS = new Set([".git", ".obsidian", ".trash", "node_modules", "dist", "build", ".next", "__pycache__"]);

/** What looks like a key, a token or a password. It is left out of everything the memory hands over. */
const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /\b(?:sk|pk|rk)[-_](?:(?:live|test|proj|ant)[-_])?[A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{32,}\b/g, // a long run of letters and digits with nothing in between
];
export const redact = (text) => SECRETS.reduce((out, pattern) => out.replace(pattern, "[left out: looks like a key]"), String(text ?? ""));

const list = (dir) => {
  try {
    return fs.readdirSync(dir).sort();
  } catch {
    return [];
  }
};
const read = (file) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return "";
  }
};
const hasText = (file) => {
  try {
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size > 0;
  } catch {
    return false;
  }
};
const isDir = (dir) => {
  try {
    return fs.statSync(dir).isDirectory();
  } catch {
    return false;
  }
};
/** When a file was written last and how long it is: what says whether it changed. Empty when it is gone. */
const stampOf = (file) => {
  try {
    const stat = fs.statSync(file);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return "";
  }
};
/** The .md files inside a folder that have something in them. `recursive`: walk subfolders (Obsidian vaults). */
function notesIn(dir, { recursive = false, max = 2000 } = {}) {
  if (!recursive) {
    return list(dir)
      .filter((name) => name.endsWith(".md"))
      .map((name) => path.join(dir, name))
      .filter(hasText)
      .slice(0, max);
  }
  const out = [];
  const walk = (current, depth) => {
    if (out.length >= max || depth > 8) return;
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return;
    }
    for (const entry of entries) {
      if (out.length >= max) break;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name) || entry.name.startsWith(".")) continue;
        walk(path.join(current, entry.name), depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        const full = path.join(current, entry.name);
        if (hasText(full)) out.push(full);
      }
    }
  };
  walk(dir, 0);
  return out;
}

const slug = (title) =>
  String(title)
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "") || "note";

function unquote(value) {
  const text = value.trim();
  if (/^".*"$/.test(text)) {
    try {
      return String(JSON.parse(text));
    } catch {
      return text.slice(1, -1);
    }
  }
  if (/^'.*'$/.test(text)) return text.slice(1, -1).replace(/''/g, "'");
  return text;
}

/**
 * A note file: a few "key: value" lines between two lines of dashes, then the text.
 * Keys that sit under another key (Claude Code writes "metadata:" and then "type:") count like the rest.
 */
function parse(raw) {
  const meta = {};
  if (!raw.startsWith("---")) return { meta, text: raw.trim() };
  const end = raw.indexOf("\n---", 3);
  if (end < 0) return { meta, text: raw.trim() };
  for (const line of raw.slice(raw.indexOf("\n") + 1, end).split("\n")) {
    const found = /^\s*([A-Za-z_][\w-]*):\s*(.*)$/.exec(line);
    if (found && found[2] && meta[found[1]] === undefined) meta[found[1]] = unquote(found[2]);
  }
  const after = raw.indexOf("\n", end + 1);
  return { meta, text: after < 0 ? "" : raw.slice(after + 1).trim() };
}

/**
 * Claude Code names a project's notes folder after the project's path, with dashes for the slashes.
 * The name shown is the project's own: without your home folder and the usual parent folder in front.
 */
function projectName(folder) {
  const rest = folder.replace(/^-Users-[^-]+-?/, "");
  const own = rest.replace(/^(?:Documents|Desktop|Downloads|Developer|Projects|Code|code|src|dev)-(?=.)/, "");
  return (own || rest).replace(/-+/g, " ").trim() || folder;
}

const firstLine = (text) => (text.split("\n").find((line) => line.trim()) || "").trim().replace(/^#+\s*/, "").slice(0, 160);
const tokenize = (text) =>
  String(text ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 1);

/** Extract [[wikilinks]] and #headings from Markdown for higher retrieval weight. */
function structuralTerms(text) {
  const terms = [];
  for (const [, link] of text.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)) terms.push(link);
  for (const [, heading] of text.matchAll(/^#{1,3}\s+(.+)$/gm)) terms.push(heading);
  return terms.join(" ");
}

export class Memory {
  /** `home`: abracadabra's own data folder. `userHome`: your home folder, where your tools keep their notes. */
  constructor({ home, userHome, extraSources = null }) {
    this.dir = path.join(home, "memory");
    this.settings = path.join(home, "memory.json");
    this.userHome = userHome;
    this.extraSources = typeof extraSources === "function" ? extraSources : null;
    // Notes as they were read last, by file: a note is read again only when its time or its size changed.
    this.kept = new Map();
    fs.mkdirSync(this.dir, { recursive: true });
    this.on = new Set();
    this.off = new Set(); // auto-on sources explicitly turned off by the user
    this.custom = []; // [{ id, name, where, obsidian }]
    try {
      const saved = JSON.parse(read(this.settings));
      this.on = new Set(Array.isArray(saved.on) ? saved.on : []);
      this.off = new Set(Array.isArray(saved.off) ? saved.off : []);
      this.custom = Array.isArray(saved.custom)
        ? saved.custom.filter((item) => item && typeof item.id === "string" && typeof item.where === "string")
        : [];
    } catch {
      // fresh state
    }
  }

  #isOn(source) {
    return source.autoOn ? !this.off.has(source.id) : this.on.has(source.id);
  }

  projectNotesEnabled(project) {
    return !this.off.has(PROJECT_NOTES + project);
  }

  #saveSettings() {
    const payload = {
      on: [...this.on].sort(),
      ...(this.off.size ? { off: [...this.off].sort() } : {}),
      ...(this.custom.length ? { custom: this.custom } : {}),
    };
    writeWhole(this.settings, JSON.stringify(payload, null, 2));
  }

  /** The folders on this Mac where your tools keep notes, plus any mounted vaults/folders. Looked up fresh every time. */
  #found() {
    const home = this.userHome;
    const found = [];
    const projects = path.join(home, ".claude/projects");
    for (const folder of list(projects)) {
      const dir = path.join(projects, folder, "memory");
      // MEMORY.md is Claude Code's table of contents for the folder, not a note.
      const files = notesIn(dir).filter((file) => path.basename(file) !== "MEMORY.md");
      if (files.length) found.push({ id: `claude:${folder}`, name: `Claude Code: ${projectName(folder)}`, where: dir, files });
    }
    const claudeGlobal = [path.join(home, ".claude/CLAUDE.md")].filter(hasText);
    if (claudeGlobal.length) found.push({ id: "claude-global", name: "Claude Code (global)", where: path.join(home, ".claude"), files: claudeGlobal });

    const hermes = notesIn(path.join(home, ".hermes/memories"));
    if (hermes.length) found.push({ id: "hermes", name: "Hermes", where: path.join(home, ".hermes/memories"), files: hermes, kinds: { USER: "user" } });

    const codex = [path.join(home, ".codex/AGENTS.md")].filter(hasText).concat(notesIn(path.join(home, ".codex/memories")));
    if (codex.length) found.push({ id: "codex", name: "Codex", where: path.join(home, ".codex"), files: codex });

    const gemini = [path.join(home, ".gemini/GEMINI.md")].filter(hasText);
    if (gemini.length) found.push({ id: "gemini", name: "Gemini", where: path.join(home, ".gemini"), files: gemini });

    const grok = [path.join(home, ".grok/GROK.md"), path.join(home, ".grok/instructions.md")].filter(hasText).concat(notesIn(path.join(home, ".grok/memories")));
    if (grok.length) found.push({ id: "grok", name: "Grok", where: path.join(home, ".grok"), files: grok });

    const antigravity = notesIn(path.join(home, ".gemini/antigravity/knowledge"), { recursive: true, max: 500 });
    if (antigravity.length) found.push({ id: "antigravity", name: "Antigravity knowledge", where: path.join(home, ".gemini/antigravity/knowledge"), files: antigravity, recursive: true });

    // Custom mounted folders & Obsidian vaults.
    for (const mount of this.custom) {
      if (!isDir(mount.where)) continue;
      const obsidian = isDir(path.join(mount.where, ".obsidian"));
      const files = notesIn(mount.where, { recursive: true, max: 2000 });
      found.push({ id: mount.id, name: mount.name, where: mount.where, files, recursive: true, custom: true, obsidian });
    }

    // Dynamic extra sources (e.g. per-project Notes folders that contain at least one .md note).
    if (this.extraSources) {
      for (const extra of this.extraSources() || []) {
        if (extra && extra.id && Array.isArray(extra.files) && extra.files.length) {
          found.push({ autoOn: true, ...extra });
        }
      }
    }

    // A mounted parent must not expose an app-owned note again under a second id or bypass a project toggle.
    if (this.custom.length) {
      const projectFiles = new Set(found.filter((source) => source.id.startsWith(PROJECT_NOTES)).flatMap((source) => source.files));
      for (const source of found) {
        if (source.custom) source.files = source.files.filter((file) => !projectFiles.has(file) && path.dirname(file) !== this.dir);
      }
    }
    found.sort((a, b) => Number(Boolean(b.custom)) - Number(Boolean(a.custom)) || Number(Boolean(b.autoOn)) - Number(Boolean(a.autoOn)) || b.files.length - a.files.length || a.name.localeCompare(b.name));
    // Two folders can end up with the same name (their paths differ only in a character a name cannot show).
    const seen = new Map();
    for (const source of found) {
      const count = (seen.get(source.name) || 0) + 1;
      seen.set(source.name, count);
      if (count > 1) source.name = `${source.name} (${count})`;
    }
    return found;
  }

  #note(file, source) {
    const rel = source.recursive ? path.relative(source.where, file).replace(/\\/g, "/").replace(/\.md$/i, "") : path.basename(file, ".md");
    const base = path.basename(file, ".md");
    const stamp = stampOf(file);
    if (this.kept.get(file)?.stamp !== stamp || !stamp) {
      const parsed = parse(read(file));
      const structure = structuralTerms(parsed.text);
      const tokens = tokenize(parsed.text);
      const tf = new Map();
      for (const token of tokens) tf.set(token, (tf.get(token) || 0) + 1);
      this.kept.set(file, {
        stamp,
        ...parsed,
        structure,
        structTokens: new Set(tokenize(structure)),
        tf,
        len: tokens.length || 1,
      });
    }
    const cached = this.kept.get(file);
    // Keep old agent saves available to the user and Chief. They lack reliable ownership,
    // so silently treating them as global preferences could disclose a client's notes.
    const savedScope = cached.meta.abra_project || (cached.meta.by && cached.meta.by !== "you" ? CHIEF : null);
    return {
      id: `${source.id}/${rel}`,
      name: cached.meta.name || (source.recursive ? rel : base),
      description: cached.meta.description || firstLine(cached.text),
      kind: KINDS.includes(cached.meta.type) ? cached.meta.type : source.kinds?.[base] || "note",
      source: source.name,
      by: cached.meta.by || "",
      own: source.id === HERE,
      scope: source.id === HERE ? savedScope : null,
      file,
      text: cached.text,
      cached,
    };
  }

  #here() {
    return { id: HERE, name: "Saved here", where: this.dir, files: notesIn(this.dir) };
  }

  /** How many notes are shared right now. */
  count() {
    return this.overview().notes;
  }

  /** Scope the corpus before computing frequencies, matches, name resolution or result limits. */
  #all(room) {
    const scope = scopeFor(room);
    const scoped = scope !== null && scope !== CHIEF;
    const found = this.#found();
    const sources = [this.#here(), ...found.filter((source) => this.#isOn(source))];
    const notes = [];
    const shared = new Set();
    for (const source of sources) {
      const projectSource = source.id.startsWith(PROJECT_NOTES);
      for (const file of source.files) {
        shared.add(file);
        if (projectSource && scoped && source.id !== PROJECT_NOTES + scope) continue;
        const note = this.#note(file, source);
        if (scoped && note.scope && note.scope !== scope) continue;
        notes.push(note);
      }
    }
    // A note that is gone, or whose folder is no longer shared, is not kept in mind either.
    for (const file of this.kept.keys()) if (!shared.has(file)) this.kept.delete(file);
    return notes;
  }

  /** What the page shows: how much is shared, and the folders that could be. */
  overview(tilde = (file) => file) {
    const found = this.#found();
    const here = this.#here().files.length;
    return {
      notes: here + found.filter((source) => this.#isOn(source)).reduce((sum, source) => sum + source.files.length, 0),
      here,
      sources: found.map((source) => ({
        id: source.id,
        name: source.name,
        where: tilde(source.where),
        notes: source.files.length,
        on: this.#isOn(source),
        ...(source.custom ? { custom: true } : {}),
        ...(source.obsidian ? { obsidian: true } : {}),
        ...(source.autoOn ? { projectNote: true } : {}),
      })),
    };
  }

  /** Share one of your tools' folders, or stop sharing it. */
  turn(id, on) {
    const source = this.#found().find((item) => item.id === id);
    if (!source) throw new Error("That folder is not on this Mac.");
    if (on) {
      this.on.add(id);
      this.off.delete(id);
    } else {
      this.on.delete(id);
      if (source.autoOn) this.off.add(id);
    }
    this.#saveSettings();
  }

  /** Mount an external Markdown folder or Obsidian vault into Shared Memory (read-only, recursive). */
  mount(folder, customName = "") {
    const resolved = path.resolve(String(folder || "").trim());
    if (!resolved || !isDir(resolved)) throw new Error("Pick an existing folder.");
    const homeResolved = path.resolve(this.userHome);
    if (resolved === "/" || resolved === homeResolved) {
      throw new Error("Pick a specific folder or Obsidian vault, not your entire home drive.");
    }
    const existing = this.custom.find((item) => path.resolve(item.where) === resolved);
    if (existing) {
      this.on.add(existing.id);
      this.#saveSettings();
      return existing;
    }
    const obsidian = isDir(path.join(resolved, ".obsidian"));
    const label = String(customName || "").replace(/\s+/g, " ").trim().slice(0, 60) || (obsidian ? `${path.basename(resolved)} (Obsidian)` : path.basename(resolved));
    let id = `mount:${slug(path.basename(resolved))}`;
    for (let n = 2; this.custom.some((item) => item.id === id); n++) id = `mount:${slug(path.basename(resolved))}-${n}`;
    const entry = { id, name: label, where: resolved, obsidian };
    this.custom.push(entry);
    this.on.add(id);
    this.#saveSettings();
    return entry;
  }

  /** Unmount a custom folder or Obsidian vault (never deletes files on disk). */
  unmount(id) {
    const before = this.custom.length;
    this.custom = this.custom.filter((item) => item.id !== id);
    if (this.custom.length === before) throw new Error("That mounted folder was not found.");
    this.on.delete(id);
    this.#saveSettings();
  }

  #view(note, extra = {}) {
    const scope = note.scope === CHIEF ? { chiefOnly: true } : note.scope ? { project: note.scope } : {};
    return { id: note.id, name: note.name, description: redact(note.description), kind: note.kind, source: note.source, ...scope, ...extra };
  }

  /** Every shared note, without its text. */
  list() {
    return this.#all().map((note) => this.#view(note, { own: note.own }));
  }

  /** What the memory holds about the person: who they are and how they want things done. */
  #person(all, limit) {
    const notes = all.filter((note) => note.kind === "user" || note.kind === "feedback");
    return notes.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "user" ? -1 : 1)).slice(0, limit).map((note) => this.#view(note));
  }

  aboutPerson(limit = 12) {
    return this.#person(this.#all(), limit);
  }

  /** The scope also identifies the cached prompt when a room changes projects. */
  card(room) {
    const notes = this.#all(room);
    const person = this.#person(notes, 12).map(({ name, description }) => ({ name, description: description.slice(0, 200) }));
    return { scope: scopeFor(room), chief: room.chief === true, empty: !notes.length, person };
  }

  /**
   * BM25 + structural (name, description, headings, [[wikilinks]]) ranked search with prefix-stem matching.
   * Fast in-memory (~1-3ms across hundreds of notes), zero external dependencies.
   */
  search(query, limit = 8, room) {
    const raw = String(query ?? "").trim().toLowerCase();
    const words = [...new Set(tokenize(raw))];
    if (!words.length) return [];
    const notes = this.#all(room);
    if (!notes.length) return [];

    const N = notes.length;
    const avgLen = notes.reduce((sum, note) => sum + note.cached.len, 0) / N || 1;
    const k1 = 1.2;
    const b = 0.75;

    // Document frequency per query word (including prefix stem matches for words >= 4 chars).
    const df = new Map();
    const matchesWord = (tfMap, word) => {
      let count = tfMap.get(word) || 0;
      if (word.length >= 4) {
        const stem = word.slice(0, Math.max(4, word.length - 1));
        for (const [term, freq] of tfMap) {
          if (term !== word && (term.startsWith(stem) || (term.length >= 4 && word.startsWith(term)))) count += freq * 0.65;
        }
      }
      return count;
    };

    for (const word of words) {
      let docs = 0;
      for (const note of notes) {
        const nameLower = note.name.toLowerCase().replace(/[-_/]+/g, " ");
        const descLower = note.description.toLowerCase();
        if (nameLower.includes(word) || descLower.includes(word) || matchesWord(note.cached.tf, word) > 0) docs++;
      }
      df.set(word, docs);
    }

    const hits = [];
    for (const note of notes) {
      const nameLower = note.name.toLowerCase().replace(/[-_/]+/g, " ");
      const descLower = note.description.toLowerCase();
      const textLower = note.text.toLowerCase();
      let matched = 0;
      let score = 0;

      for (const word of words) {
        const idf = Math.log(1 + (N - (df.get(word) || 0) + 0.5) / ((df.get(word) || 0) + 0.5));
        const tf = matchesWord(note.cached.tf, word);
        const inName = nameLower.includes(word);
        const inDesc = descLower.includes(word);
        const inStruct = note.cached.structTokens.has(word);
        if (inName || inDesc || inStruct || tf > 0) matched++;
        const bm25 = tf > 0 ? idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * note.cached.len) / avgLen))) : 0;
        score += bm25 + (inName ? 6 * idf : 0) + (inDesc ? 3.5 * idf : 0) + (inStruct ? 2.5 * idf : 0);
      }

      if (words.length > 1 && (nameLower.includes(raw) || descLower.includes(raw) || textLower.includes(raw))) {
        score += 4;
      }

      if (matched * 2 >= words.length && score > 0) hits.push({ note, matched, score });
    }

    hits.sort((a, b) => b.matched - a.matched || b.score - a.score || a.note.name.localeCompare(b.note.name));
    return hits.slice(0, limit).map(({ note }) => {
      const line = note.text.split("\n").find((candidate) => words.some((word) => candidate.toLowerCase().includes(word)));
      return this.#view(note, { snippet: redact((line || note.description).trim().slice(0, 300)) });
    });
  }

  /** One whole note. A very long one is cut. */
  read(id, room) {
    const all = this.#all(room);
    // An agent may pass just the note's name. That works as long as only one note has it.
    const note = all.find((item) => item.id === id) || (all.filter((item) => item.name === id).length === 1 ? all.find((item) => item.name === id) : null);
    if (!note) return null;
    const cut = note.text.length > MAX_TEXT;
    return this.#view(note, { own: note.own, by: note.by, text: redact(cut ? note.text.slice(0, MAX_TEXT) : note.text), cut });
  }

  /** Save a note here. `by`: who saved it ("you", or an agent's name). */
  save({ title, text, kind = "note", by = "you" }, room) {
    const scope = scopeFor(room);
    const heading = redact(String(title ?? "").replace(/\s+/g, " ").trim()).slice(0, 160);
    const body = redact(String(text ?? "").trim());
    if (!heading) throw new Error("Give the note a title.");
    if (!body) throw new Error("The note has no text.");
    let name = slug(heading);
    for (let n = 2; fs.existsSync(path.join(this.dir, `${name}.md`)); n++) name = `${slug(heading)}-${n}`;
    const lines = [
      "---", `name: ${name}`, `description: ${JSON.stringify(heading)}`,
      `type: ${KINDS.includes(kind) ? kind : "note"}`, `by: ${String(by).replace(/\s+/g, " ").trim() || "you"}`,
      ...(scope ? [`abra_project: ${JSON.stringify(scope)}`] : []),
      `saved: ${new Date().toISOString().slice(0, 10)}`, "---", "", body, "",
    ];
    writeWhole(path.join(this.dir, `${name}.md`), lines.join("\n"));
    return this.read(`${HERE}/${name}`, room);
  }

  /** Remove a note that was saved here. Your tools' own notes are never touched. */
  remove(id) {
    const note = this.#all().find((item) => item.id === id);
    if (!note) throw new Error("There is no such note.");
    if (!note.own) throw new Error(`That note belongs to ${note.source}. It can only be removed there.`);
    fs.rmSync(note.file);
  }
}
