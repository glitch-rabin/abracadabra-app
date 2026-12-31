// Connect once: the connectors (MCP servers) your agent programs already have, found in those programs' own
// settings files, so that one switch hands a connector to every agent here.
//
// - Nothing is copied. A connector's command, address and keys are read from the file they already live in,
//   at the moment an agent starts a chat, and handed to that agent. This app writes them nowhere.
// - Nothing leaks to the page. The page gets a name, where it was found, what kind it is and whether it can be
//   shared: never a key, never an address with a key in it, never what a connector is started with.
// - Everything is off until you switch it on. The only thing kept is the list of names that are on.
import fs from "node:fs";
import path from "node:path";
import { writeWhole } from "./write.mjs";
import { setupFor } from "./integrations/setup.mjs";

// ---------------------------------------------------------------- reading each program's own file

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const entriesOf = (servers, scope = "") => Object.entries(servers && typeof servers === "object" ? servers : {}).map(([name, raw]) => ({ name, raw: raw || {}, scope }));

// One eligible registration is exactly the HTTP entry that the built-in setup
// creates. In particular, custom headers, helper commands and disabled entries
// must not be treated as a vendor sign-in just because the names match.
export function claudeVendorEntry(name, raw) {
  const vendor = setupFor(name);
  return !!vendor && raw?.type === "http" && raw.url === vendor.url &&
    Object.keys(raw).every(key => key === "type" || key === "url");
}

// Discovery and the CLI must agree on the user profile. A simulated userHome
// must never inherit the signed-in user's config directory.
export function claudeSettings(userHome, env = process.env, strict = false) {
  const file = path.join(userHome, ".claude.json");
  if (env.CLAUDE_CONFIG_DIR && env.HOME && path.resolve(userHome) === path.resolve(env.HOME)) {
    if (!path.isAbsolute(env.CLAUDE_CONFIG_DIR)) {
      if (strict) throw new Error("Claude needs an absolute configuration directory.");
      return readJson(file);
    }
    const alternate = path.join(env.CLAUDE_CONFIG_DIR, ".claude.json");
    if (fs.existsSync(alternate)) {
      if (alternate !== file && fs.existsSync(file)) {
        if (strict) throw new Error("Ambiguous Claude profile.");
        return readJson(file);
      }
      return readJson(alternate);
    }
  }
  return readJson(file);
}

/** Claude Code: connectors for every project, and connectors that only one project has. */
function claudeCode(userHome) {
  const all = claudeSettings(userHome);
  return [...entriesOf(all.mcpServers), ...Object.entries(all.projects || {}).flatMap(([folder, project]) => entriesOf(project?.mcpServers, folder))];
}

/** A text between quotes, or a bare word, as its value. */
function scalar(text) {
  const value = text.trim();
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value.slice(0, value.lastIndexOf('"') + 1));
    } catch {
      return value.slice(1, value.lastIndexOf('"'));
    }
  }
  if (value.startsWith("'")) return value.slice(1, value.lastIndexOf("'"));
  const bare = value.replace(/\s+#.*$/, "");
  if (bare === "true") return true;
  if (bare === "false") return false;
  return bare !== "" && !Number.isNaN(Number(bare)) ? Number(bare) : bare;
}

const quoted = (text) => [...text.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)].map((found) => (found[1] !== undefined ? scalar(`"${found[1]}"`) : found[2]));

/** Codex keeps its settings in TOML. Only the tables of its connectors are read: [mcp_servers.NAME] and what is under them. */
function codex(userHome) {
  const lines = fs.readFileSync(path.join(userHome, ".codex/config.toml"), "utf8").split("\n");
  const servers = {};
  let into = null; // the object the lines that follow belong to
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at].trim();
    if (!line || line.startsWith("#")) continue;
    const table = /^\[([^\]]+)\]$/.exec(line);
    if (table) {
      const parts = [...table[1].matchAll(/"([^"]*)"|'([^']*)'|([^.\s]+)/g)].map((found) => found[1] ?? found[2] ?? found[3]);
      into = null;
      if (parts[0] === "mcp_servers" && parts[1]) {
        const server = (servers[parts[1]] ||= {});
        into = parts.length === 2 ? server : parts.length === 3 ? (server[parts[2]] ||= {}) : null;
      }
      continue;
    }
    if (!into) continue;
    const pair = /^("[^"]*"|'[^']*'|[A-Za-z0-9_.-]+)\s*=\s*(.*)$/.exec(line);
    if (!pair) continue;
    const key = pair[1].replace(/^["']|["']$/g, "");
    let value = pair[2];
    if (value.startsWith("[")) {
      // A list, on one line or over several.
      while (!/\]\s*(#.*)?$/.test(value) && at + 1 < lines.length) value += ` ${lines[++at].trim()}`;
      into[key] = quoted(value);
    } else if (value.startsWith("{")) {
      into[key] = Object.fromEntries([...value.matchAll(/("[^"]*"|'[^']*'|[A-Za-z0-9_.-]+)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/g)].map((found) => [found[1].replace(/^["']|["']$/g, ""), scalar(found[2])]));
    } else {
      into[key] = scalar(value);
    }
  }
  return entriesOf(servers).map((entry) => ({ ...entry, raw: { ...entry.raw, headers: entry.raw.headers || entry.raw.http_headers } }));
}

/** Hermes keeps its settings in YAML. Only the part under "mcp_servers:" is read. */
function hermes(userHome) {
  const file = [".hermes/config.yaml", ".hermes/config.yml"].map((name) => path.join(userHome, name)).find((name) => fs.existsSync(name));
  if (!file) return [];
  const all = fs.readFileSync(file, "utf8").split("\n");
  const start = all.findIndex((line) => /^mcp_servers:\s*(#.*)?$/.test(line));
  if (start < 0) return [];
  const lines = [];
  for (const line of all.slice(start + 1)) {
    if (/^\S/.test(line)) break; // the next part of the file
    if (line.trim() && !line.trim().startsWith("#")) lines.push({ indent: line.search(/\S/), text: line.trim() });
  }
  let at = 0;
  /** Everything that is indented deeper than `under`: a list ("- item") or names with values. */
  function block(under) {
    if (at >= lines.length || lines[at].indent <= under) return {};
    const indent = lines[at].indent;
    if (lines[at].text.startsWith("- ")) {
      const items = [];
      while (at < lines.length && lines[at].indent === indent && lines[at].text.startsWith("- ")) items.push(scalar(lines[at++].text.slice(2)));
      return items;
    }
    const map = {};
    while (at < lines.length && lines[at].indent === indent) {
      const pair = /^("[^"]*"|'[^']*'|[^:]+):\s*(.*)$/.exec(lines[at].text);
      at += 1;
      if (!pair) continue;
      const key = pair[1].replace(/^["']|["']$/g, "").trim();
      map[key] = pair[2] === "" || pair[2].startsWith("#") ? block(indent) : scalar(pair[2]);
    }
    return map;
  }
  return entriesOf(block(-1));
}

/** A program that keeps its connectors under "mcpServers" in one JSON file. */
const jsonFile = (name) => (userHome) => entriesOf(readJson(path.join(userHome, name)).mcpServers);

/** The programs whose settings are read. `key` is the program an agent of yours can be (see onmac.mjs). */
const PROGRAMS = [
  { key: "claude", label: "Claude Code", read: claudeCode, own: [".claude/", "CLAUDE_"] },
  { key: "claude-app", label: "Claude app", read: jsonFile("Library/Application Support/Claude/claude_desktop_config.json"), own: [] },
  { key: "codex", label: "Codex", read: codex, own: [".codex/", "Codex.app/", "CODEX_"] },
  { key: "hermes", label: "Hermes", read: hermes, own: [".hermes/", "HERMES_"] },
  { key: "cursor", label: "Cursor", read: jsonFile(".cursor/mcp.json"), own: [".cursor/", "Cursor.app/"] },
  { key: "gemini", label: "Gemini", read: jsonFile(".gemini/settings.json"), own: [".gemini/"] },
];

// ---------------------------------------------------------------- what a connector is, and whether it can be shared

const texts = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string" || typeof item === "number").map(String) : []);
const pairs = (value) => Object.entries(value && typeof value === "object" && !Array.isArray(value) ? value : {}).filter(([, item]) => typeof item !== "object").map(([name, item]) => ({ name, value: String(item) }));

/** One connector as one program wrote it down, in one shape. */
function shaped(raw, program) {
  const off = raw.enabled === false || raw.disabled === true;
  if (raw.url && !raw.command) {
    let host = "";
    try {
      host = new URL(String(raw.url)).host;
    } catch {
      // an address that cannot be read: it is listed, and cannot be shared
    }
    const headers = pairs(raw.headers);
    const here = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
    return { kind: "online", transport: raw.type === "sse" ? "sse" : "http", url: String(raw.url), headers, where: host, share: off ? "off" : !host ? "sign-in" : headers.length || here ? "yes" : "sign-in" };
  }
  const command = String(raw.command || "");
  const env = pairs(raw.env);
  // Part of the program itself: what it starts lives inside that program's own folders, or it is told where
  // they are. A script of yours that is merely kept in such a folder is still yours, and can be shared.
  const own = program.own.some((mark) => (mark.endsWith("_") ? env.some((item) => item.name.startsWith(mark)) : command.includes(mark)));
  return { kind: "local", command, args: texts(raw.args), env, where: "", share: off ? "off" : !command ? "off" : own ? "own" : "yes" };
}

const WHY = {
  "sign-in": () => "It signs in by itself in each program, so there is no key to hand over. Sharing it needs abracadabra to hold the sign-in: not built yet.",
  own: (label) => `It is part of ${label} itself and only works there.`,
  off: (label) => `It is switched off in ${label}.`,
};

export class Connectors {
  /** home: where this app keeps its own files (only the names that are switched on go there). userHome: your home folder. */
  constructor({ home, userHome }) {
    this.file = path.join(home, "connectors.json");
    this.userHome = userHome;
  }

  /** The names that are switched on. */
  #on() {
    try {
      return new Set(readJson(this.file).on || []);
    } catch {
      return new Set();
    }
  }

  /**
   * Every connector found right now, one per name. Read anew each time: the programs' own files are the truth.
   * { name, from: [{ program, label, scope }], kind, where, share, why, hand } where `hand` is what an agent is
   * handed (it holds keys: it must never leave this file except towards an agent).
   */
  find() {
    const byName = new Map();
    for (const program of PROGRAMS) {
      let entries = [];
      try {
        entries = program.read(this.userHome);
      } catch {
        continue; // no such file, or one that cannot be read: the other programs are still looked at
      }
      for (const { name, raw, scope } of entries) {
        const shape = shaped(raw, program);
        const from = { program: program.key, enabled: shape.share !== "off", label: scope ? `${program.label} (${path.basename(scope).trim()})` : program.label, scope };
        if (program.key === "claude") from.vendorLogin = !scope && claudeVendorEntry(name, raw);
        // Keep just the eligibility bit from Codex's own entry. Another
        // program may also have a connector of this name at a different URL.
        if(program.key==="codex") {
          const target=setupFor(name);
          from.vendorLogin=!!target && shape.share==="sign-in" && shape.url===target.url &&
            !raw.bearer_token_env_var && !raw.env_http_headers && !raw.bearer_token;
        }
        const known = byName.get(name);
        if (!known) byName.set(name, { name, from: [from], ...shape, why: WHY[shape.share]?.(program.label) || "" });
        else {
          if (!known.from.some((item) => item.label === from.label && item.scope === from.scope && item.enabled === from.enabled)) known.from.push(from);
          // The first program that can share it decides what is handed over.
          if ((known.share === "off" && shape.share !== "off") || (known.share !== "yes" && shape.share === "yes")) Object.assign(known, shape, { why: WHY[shape.share]?.(program.label) || "" });
        }
      }
    }
    return [...byName.values()];
  }

  /** Does this agent's own program already have the connector, in a chat that works in `folder`? */
  #has(connector, member, folder) {
    return connector.from.some((item) => item.program === member.program && (!item.scope || (folder && path.resolve(item.scope) === path.resolve(folder))));
  }

  /** For the page: every connector, without anything it is started with, and who would get it. `members`: your agents. */
  list(members) {
    const on = this.#on();
    // An agent whose program is not on this Mac can be handed nothing: it is not named.
    const programs = members.filter((member) => member.kind === "acp" && member.status !== "missing");
    return this.find().map((connector) => {
      const row = { name: connector.name, from: connector.from.map((item) => item.label), kind: connector.kind, where: connector.where, share: connector.share, why: connector.why, on: connector.share === "yes" && on.has(connector.name), to: [], has: [], cannot: [] };
      if (connector.share !== "yes") return row;
      for (const member of programs) {
        if (this.#has(connector, member, "")) row.has.push(member.name);
        else if (connector.kind === "online" && member.takes(connector.transport) === false) row.cannot.push(member.name);
        else row.to.push(member.name);
      }
      return row;
    });
  }

  /** Switch a connector on or off. Gives the reason when it cannot be shared, or null when there is no such connector. */
  set(name, value) {
    const connector = this.find().find((item) => item.name === name);
    if (!connector) return null;
    if (connector.share !== "yes") return { error: connector.why };
    const on = this.#on();
    if (value) on.add(name);
    else on.delete(name);
    writeWhole(this.file, `${JSON.stringify({ on: [...on].sort() }, null, 2)}\n`);
    return { ok: true };
  }

  /**
   * What one agent is handed when it starts a chat that works in `folder`: every connector that is on, that it
   * does not have itself, and that it can take. `taken`: names it is handed anyway (they are not doubled).
   */
  for(member, folder, taken = []) {
    const on = this.#on();
    if (!on.size) return [];
    const out = [];
    for (const connector of this.find()) {
      if (!on.has(connector.name) || connector.share !== "yes" || taken.includes(connector.name)) continue;
      if (this.#has(connector, member, folder)) continue;
      if (connector.kind === "online") {
        if (member.takes(connector.transport) !== true) continue;
        out.push({ type: connector.transport, name: connector.name, url: connector.url, headers: connector.headers });
      } else {
        out.push({ name: connector.name, command: connector.command, args: connector.args, env: connector.env });
      }
    }
    return out;
  }
}
