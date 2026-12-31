// The Hermes instance Abracadabra launches must use its own sign-in.
// The auth switch covers borrowed Claude Code and Codex CLI logins together.
// Keep the catalog exclusion too for older versions that probe Claude on startup.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { writeWhole } from "./write.mjs";

function settings(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

// Read only the simple settings used here. Leave an unfamiliar list untouched
// and pause Hermes instead of replacing the user's exclusions with a guess.
function section(text, key) {
  const lines = text.split(/\r?\n/).map(line => line.replace(/(^|\s)#.*$/, "").trimEnd()).filter(Boolean);
  const matches = lines.filter(line => line.split(":",1)[0].replace(/^(["'])(.*)\1$/, "$2") === key);
  if (matches.length > 1) throw new Error("Duplicate configuration");
  const start = lines.indexOf(matches[0]);
  if (start < 0) return "";
  const inline = lines[start].slice(lines[start].indexOf(":")+1).trim();
  if (inline) return inline;
  let end = start + 1;
  while (end < lines.length && /^\s/.test(lines[end])) end++;
  return lines.slice(start+1, end).join("\n");
}

function leftOut(text) {
  const catalog = section(text, "model_catalog");
  if (/^[*&]|^\s*<<:/m.test(catalog)) throw new Error("Unsupported catalog");
  if (!/\bexcluded_providers\b/.test(catalog)) return [];
  const lines = catalog.split("\n");
  let raw;
  if (catalog.startsWith("{")) {
    const match = /(?:^|[{,])\s*["']?excluded_providers["']?\s*:\s*\[([^\]]*)\]/.exec(catalog);
    if (match) raw = match[1].split(",");
  } else {
    const indent = lines[0].search(/\S/);
    const fields = lines.filter(line => line.search(/\S/) === indent && /^\s+["']?excluded_providers["']?\s*:/.test(line));
    if (fields.length !== 1) throw new Error("Unsupported catalog");
    const found = lines.indexOf(fields[0]);
    if (found >= 0) {
      const value = lines[found].slice(lines[found].indexOf(":")+1).trim();
      if (/^\[[^\]]*\]$/.test(value)) raw = value.slice(1,-1).split(",");
      else if (!value) {
        raw = [];
        for (const line of lines.slice(found+1)) {
          if (!/^\s+-\s+/.test(line)) break;
          raw.push(line.trim().slice(1));
        }
      } else if (/^[\w.:-]+$/.test(value)) raw = [value];
    }
  }
  if (!raw) throw new Error("Unsupported list");
  return raw.map(name => name.trim().replace(/^(["'])(.*)\1$/, "$2"))
    .filter(name => /^[a-z0-9][a-z0-9_.:-]*$/i.test(name));
}

const paused = reason => new Error("Hermes is paused. " + reason);

export function ownSignIn(program, { home, env = process.env, userHome = env.HOME || os.homedir(), system = "/etc/hermes" }) {
  if (program !== "hermes") return {};
  // Never override an existing administrator policy.
  const managed = env.HERMES_MANAGED_DIR || (fs.existsSync(system) ? system : "");
  if (managed) {
    try {
      if (path.isAbsolute(managed)) {
        const config = settings(path.join(managed, "config.yaml"));
        const auth = section(config, "auth").split("\n");
        const keys = auth.filter(line => line.search(/\S/) === auth[0].search(/\S/) && /^\s+adopt_external_logins:/.test(line));
        if (leftOut(config).includes("anthropic") && keys.length === 1 && /:\s*false$/.test(keys[0])) return {};
      }
    } catch { /* no private config details in the message */ }
    throw paused("Ask your administrator to exclude anthropic from the model catalog and set auth.adopt_external_logins to false.");
  }
  const profile = env.HERMES_HOME || path.join(userHome, ".hermes");
  let providers;
  try {
    if (!path.isAbsolute(profile)) throw new Error("Relative profile");
    providers = leftOut(settings(path.join(profile, "config.yaml")));
  } catch {
    throw paused("Check the Hermes profile path and its model_catalog.excluded_providers list, then check the agent again.");
  }
  const names = [...new Set([...providers.filter(name => name.toLowerCase() !== "anthropic"), "anthropic"])];
  const rule = [
    "# Managed by abracadabra for the Hermes it starts.",
    "auth:",
    "  adopt_external_logins: false",
    "model_catalog:",
    "  excluded_providers:",
    ...names.map(name => "    - " + name),
    "",
  ].join("\n");
  try {
    // Two configured profiles may have different exclusions. Keep them separate.
    const custom = Boolean(env.HERMES_HOME || env.HOME) && profile !== path.join(env.ABRACADABRA_USER_HOME || os.homedir(), ".hermes");
    const suffix = custom ? "-" + createHash("sha256").update(profile).digest("hex").slice(0,16) : "";
    const dir = path.join(home, "hermes-rules" + suffix);
    const file = path.join(dir, "config.yaml");
    if (settings(file) !== rule) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeWhole(file, rule);
      if (settings(file) !== rule) throw new Error("Unconfirmed policy");
    }
    return { HERMES_MANAGED_DIR: dir };
  } catch {
    throw paused("Check that abracadabra can write its hermes-rules folder and check the agent again.");
  }
}
