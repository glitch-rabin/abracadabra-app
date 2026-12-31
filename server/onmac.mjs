// What is on this Mac: the agent programs and apps this app knows by name.
// - which known program an agent of yours is, so it can wear that program's own icon
// - where each known program and app is on this Mac, and whether it answers here
// Nothing here starts an agent or goes online: it looks at folders, and asks the Mac for the icon it
// shows for an app (server/icon-of.js).
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { agentPath } from "./agents.mjs";

/**
 * The programs known by name.
 * kind: "agent" (a command-line agent), "runner" (runs models on this Mac) or "chat" (a chat app).
 * commands: the names it goes by on the command line.
 * apps: its own apps, first found wins. An agent wears the icon of its own app only: an app that is merely
 *   by the same maker is another entry (Antigravity is not Gemini).
 * speaks: how another program can drive it. "acp": the way this app drives agents. "own": a way of its own.
 * get: the maker's own one line that installs the command-line program, where the maker has one and it was
 *   read from the maker's own pages. It is run in a Terminal window on your click, never by itself.
 */
export const KNOWN = [
  { key: "claude", name: "Claude", maker: "Anthropic", kind: "agent", commands: ["claude"], apps: ["Claude.app"], speaks: "acp" },
  { key: "codex", name: "Codex", maker: "OpenAI", kind: "agent", commands: ["codex"], apps: ["Codex.app", "ChatGPT.app"], speaks: "acp" },
  { key: "grok", name: "Grok", maker: "xAI", kind: "agent", commands: ["grok"], apps: ["Grok.app"], speaks: "acp" },
  { key: "hermes", name: "Hermes", maker: "Nous Research", kind: "agent", commands: ["hermes"], apps: ["Hermes.app", "Hermes Setup.app"], speaks: "acp" },
  { key: "gemini", name: "Gemini", maker: "Google", kind: "agent", commands: ["gemini"], apps: ["Gemini.app"], speaks: "acp" },
  // Antigravity's command-line program is "agy"; "agy acp" speaks the protocol. The app alone cannot be driven.
  // The line is from antigravity.google/docs/getting-started (read 21 Nov 2026): it puts agy into ~/.local/bin.
  { key: "antigravity", name: "Antigravity", maker: "Google", kind: "agent", commands: ["agy"], apps: ["Antigravity.app"], speaks: "acp", get: "curl -fsSL https://antigravity.google/cli/install.sh | bash" },
  { key: "opencode", name: "OpenCode", maker: "", kind: "agent", commands: ["opencode"], apps: ["OpenCode.app"], speaks: "acp" },
  { key: "droid", name: "Droid", maker: "Factory", kind: "agent", commands: ["droid"], apps: [], speaks: "own" },
  { key: "cursor", name: "Cursor", maker: "Anysphere", kind: "agent", commands: ["cursor-agent"], apps: ["Cursor.app"], speaks: "own" },
  { key: "ollama", name: "Ollama", maker: "", kind: "runner", commands: ["ollama"], apps: ["Ollama.app"], port: 11434 },
  { key: "lmstudio", name: "LM Studio", maker: "", kind: "runner", commands: ["lms"], apps: ["LM Studio.app"], port: 1234 },
  { key: "perplexity", name: "Perplexity", maker: "", kind: "chat", commands: [], apps: ["Perplexity.app"] },
];

const known = (key) => KNOWN.find((item) => item.key === key);

/** How to get a known program's command-line program: { line, by }, the maker's own line and the maker. null when this app knows none. */
export function getting(key) {
  const item = known(key);
  return item?.get ? { line: item.get, by: item.maker } : null;
}

/** Who makes a known program. */
export const maker = (key) => known(key)?.maker || "";

/** Which known program an agent from the config file is. "": none of them. */
export function programOf(def) {
  if (def.program) return known(def.program) ? def.program : "";
  // A model server on this Mac is known by the port it listens on.
  if (def.baseUrl) {
    const port = Number(String(def.baseUrl).match(/:(\d+)/)?.[1]);
    return KNOWN.find((item) => item.port && item.port === port)?.key || "";
  }
  // The program it runs says it: "codex-acp" is Codex, "claude-agent-acp" is Claude, "grok" is Grok.
  const words = [def.command, ...(def.args || [])].filter(Boolean).map((word) => path.basename(String(word)).toLowerCase());
  const byProgram = KNOWN.find((item) => item.commands.some((command) => words.some((word) => word === command || word.startsWith(`${command}-`))));
  return byProgram?.key || known(def.id)?.key || "";
}

const list = (value) => String(value || "").split(":").filter(Boolean);
/** A stamp that changes when the app does: the address of its icon carries it, so a new icon is fetched anew. */
const stamp = (app) => String(Math.round(fs.statSync(app).mtimeMs));

export class OnThisMac {
  #reading = new Map();

  /**
   * home: where this app keeps its own files (the icons go there). userHome: your home folder.
   * appsDirs, binDirs: the folders to look in for apps and for programs. Left out, they are the Mac's own;
   * a check points both at stand-in folders (ABRACADABRA_APPS_DIRS, ABRACADABRA_BIN_DIRS), so it never looks at
   * what is installed for real.
   */
  constructor({ home, userHome, appsDirs, binDirs }) {
    this.icons = path.join(home, "icons");
    this.userHome = userHome;
    this.appsDirs = appsDirs || (process.env.ABRACADABRA_APPS_DIRS ? list(process.env.ABRACADABRA_APPS_DIRS) : ["/Applications", path.join(userHome, "Applications")]);
    this.binDirs = binDirs || (process.env.ABRACADABRA_BIN_DIRS ? list(process.env.ABRACADABRA_BIN_DIRS) : list(agentPath()));
  }

  #tilde(file) {
    return file && file.startsWith(this.userHome) ? `~${file.slice(this.userHome.length)}` : file;
  }

  /** Where a known program is: the full path of its command and of its app. "" for what is not here. */
  where(key) {
    const item = known(key);
    if (!item) return { command: "", app: "" };
    const first = (folders, names, isIt) => {
      for (const name of names) for (const folder of folders) if (isIt(path.join(folder, name))) return path.join(folder, name);
      return "";
    };
    const runs = (file) => {
      try {
        fs.accessSync(file, fs.constants.X_OK);
        return fs.statSync(file).isFile();
      } catch {
        return false;
      }
    };
    const isApp = (file) => fs.existsSync(path.join(file, "Contents"));
    return { command: first(this.binDirs, item.commands, runs), app: first(this.appsDirs, item.apps, isApp) };
  }

  /**
   * The icon of a known program: the one the Mac shows for its app. Read once, kept as a PNG, and read
   * again when the app changes. Gives { file, version }, or null when its app is not on this Mac.
   */
  async icon(key) {
    const { app } = this.where(key);
    if (!app) return null;
    const version = stamp(app);
    const file = path.join(this.icons, `${key}.png`);
    const note = path.join(this.icons, `${key}.json`);
    try {
      const kept = JSON.parse(fs.readFileSync(note, "utf8"));
      if (kept.app === app && kept.version === version && fs.statSync(file).size > 0) return { file, version };
    } catch {
      // not read yet, or the app changed: read it now
    }
    if (!this.#reading.has(key)) {
      const reading = new Promise((resolve) => {
        fs.mkdirSync(this.icons, { recursive: true });
        execFile("/usr/bin/osascript", ["-l", "JavaScript", path.join(import.meta.dirname, "icon-of.js"), app, file, "128"], { timeout: 20_000 }, (err) => {
          this.#reading.delete(key);
          const ok = !err && fs.existsSync(file) && fs.statSync(file).size > 0;
          if (ok) fs.writeFileSync(note, JSON.stringify({ app, version }));
          resolve(ok ? { file, version } : null);
        });
      });
      this.#reading.set(key, reading);
    }
    return this.#reading.get(key);
  }

  /**
   * What is on this Mac of the programs known by name. `members`: the agents of this app.
   * found: every known program that is here, as a program on the command line or as an app, and which of your
   *   agents it is, if any. `title` is what to call it: its own name, or the name of the app when only an app is here.
   *   `icon` is the stamp of its app's icon ("" without an app): GET /api/programs/KEY/icon?v=STAMP.
   * missing: the names of the known programs that are not here, without the ones an agent of yours stands for
   *   (that agent's own card says what it needs).
   */
  list(members) {
    const found = [];
    const missing = [];
    for (const item of KNOWN) {
      const { command, app } = this.where(item.key);
      const agent = members.find((member) => member.program === item.key);
      if (!command && !app) {
        if (!agent) missing.push(item.name);
        continue;
      }
      const appName = app ? path.basename(app, ".app") : "";
      const title = agent || command || !appName ? item.name : appName;
      found.push({ key: item.key, name: item.name, title, maker: item.maker, kind: item.kind, command: this.#tilde(command), app: this.#tilde(app), icon: app ? stamp(app) : "", agent: agent?.id || "", note: agent ? "" : this.#note(item, command) });
    }
    return { found, missing };
  }

  /** One plain line on why something that is on this Mac does not answer here. */
  #note(item, command) {
    if (item.kind === "chat") return "A chat app. Other programs cannot drive it, so it cannot answer here.";
    if (item.kind === "runner") return "It runs models on this Mac. It is not set up as an agent here yet.";
    if (!command) return `Only the app is here. ${item.name}'s command-line agent was not found on this Mac, so it cannot answer here.`;
    if (item.speaks === "own") return "It is here, but it speaks its own language to other programs. Not supported here yet.";
    return "It is here and could answer. It is not set up as an agent here yet.";
  }
}
