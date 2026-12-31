// Where your data lives and what the app starts from, worked out once at start.
//
// Your data folder, the first that applies:
//   1. the folder named in ABRACADABRA_HOME
//   2. ~/.crosstalk, on a machine that ran the app under its old name (it stays the one for as long as it
//      exists: a second folder turning up beside it never makes your chats seem to vanish)
//   3. ~/.abracadabra
//
// What the app starts from, the first that applies:
//   1. the file named in ABRACADABRA_CONFIG, whole (the word "defaults" in place of a
//      file: what the app comes with, whatever lies in the code folder, the way a new machine starts)
//   2. abracadabra.config.json or crosstalk.config.json in the code folder, whole (how the app was set up before)
//   3. what the app comes with (server/defaults.mjs), with config.json in your data folder laid over it
//
// So a new machine needs no file at all, an update of the code never touches your choices, and nothing
// personal has to live in the code folder.
//
// The app's old code name (crosstalk) is taken over here, for a machine from before: its data folder
// (~/.crosstalk), its config file (crosstalk.config.json) and its setting names (CROSSTALK_HOME and the like).
// The page does the same for what a window saved (web/app.js, web/index.html), and one tool for such a machine
// reads the old names itself (scripts/move-picks.mjs). Everywhere else the code says abracadabra:
// server/tests/old-name.test.mjs holds it to that.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaultConfig } from "./defaults.mjs";

// What a door is handed (server/memory-door.mjs) carries the app's name too, and is not a setting of the server.
const DOOR_NAMES = new Set(["ABRACADABRA_URL", "ABRACADABRA_AGENT", "ABRACADABRA_ROOM", "ABRACADABRA_PASS", "ABRACADABRA_WORKER"]);
// The config file's name is read under both names by resolveSetup itself: which of the two it was given under
// says whether this is a machine from before the guards. Copying it would lose that.
const NOT_COPIED = new Set([...DOOR_NAMES, "ABRACADABRA_CONFIG"]);
const OLD = "CROSSTALK_";
const NOW = "ABRACADABRA_";

/**
 * The code reads every setting as ABRACADABRA_NAME. A machine set up before the rename may still say
 * CROSSTALK_NAME: that is taken over here, once, at the start. When both are set the app's own name wins.
 * Each setting is then also readable under the old name, so a line that still reads the old name can never
 * miss one: a check that names its stand-in Keychain must not fall through to the real one.
 */
export function aliasEnv(env = process.env) {
  for (const [key, value] of Object.entries(env)) {
    if (!key.startsWith(OLD)) continue;
    const now = NOW + key.slice(OLD.length);
    // (An empty new name says nothing, as everywhere a setting is read: the old one still fills it.)
    if (!NOT_COPIED.has(now) && !env[now]) env[now] = value;
  }
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith(NOW) && !NOT_COPIED.has(key)) env[OLD + key.slice(NOW.length)] = value;
  }
  return env;
}

/** The old way to name a config file in the environment: a file named so is a machine from before the guards. */
export const OLD_CONFIG_SETTING = `${OLD}CONFIG`;

/** Is this one of the app's own settings, under either name? */
export const isSetting = (name) => name.startsWith(OLD) || name.startsWith(NOW);

/** The mark of a check: whatever a check starts keeps away from the real Keychain (server/keychain.mjs). Never set by you. */
export const IN_CHECK = `${NOW}IN_CHECK`;

/** An environment without any of the app's settings: what a check server starts from. The mark of a check stays. */
export function withoutSettings(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !isSetting(key) || key === IN_CHECK));
}

function readConfig(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    throw new Error(`The config file ${file} could not be read (${err.code || err.message}).`);
  }
  try {
    const value = JSON.parse(text);
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  } catch {
    // said below
  }
  throw new Error(`The config file ${file} could not be read: it is not a JSON object. Fix it, or move it away to start from what the app comes with.`);
}

/**
 * Your config.json laid over what the app comes with. A plain value takes the place of the app's. For agents:
 * an entry with a known id changes that agent, `"off": true` takes it off the list, an unknown id adds one.
 */
export function layOver(base, yours) {
  const out = { ...base, ...yours, agents: base.agents.map((agent) => ({ ...agent })) };
  for (const entry of Array.isArray(yours.agents) ? yours.agents : []) {
    if (!entry || typeof entry !== "object" || !entry.id) continue;
    const { off, ...rest } = entry;
    const at = out.agents.findIndex((agent) => agent.id === entry.id);
    if (off) {
      if (at >= 0) out.agents.splice(at, 1);
    } else if (at >= 0) {
      // Naming one of an agent's modes does not take away the others: without the one that asks first it could not be
      // held to it.
      const { modes } = out.agents[at];
      out.agents[at] = { ...out.agents[at], ...rest, ...(modes && rest.modes ? { modes: { ...modes, ...rest.modes } } : {}) };
    }
    else out.agents.push(rest);
  }
  return out;
}

/**
 * Make the data folder if it is not there yet. A new one is for its owner alone: chats, notes and the secret
 * the passes are made from live in it, and another account on this Mac has no business reading them. A folder
 * that is already there is left exactly as it is.
 */
export function makeHome(home) {
  if (fs.existsSync(home)) return;
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  // What the shell allows by default can only take rights away, never add them. Say it once more, plainly.
  fs.chmodSync(home, 0o700);
}

// The guards a new machine starts with (server/defaults.mjs): the server answers its owner only, pages agents make
// ask before they load from the internet, and a paired phone has a narrow pass. A whole config file that does not
// name them gets them too, so nobody loses a guard by writing a config file. Only a file under the app's old name
// (crosstalk.config.json, or one named through CROSSTALK_CONFIG alone) keeps what it had before the guards
// existed: none, until it names them.
const GUARDS = ["localAccess", "pagesFromInternet", "phone"];
function withGuards(config) {
  const comesWith = defaultConfig();
  return { ...Object.fromEntries(GUARDS.map((key) => [key, comesWith[key]])), ...config };
}

/**
 * `root`: the code folder. Gives back `home` (your data folder), `config` (what the app starts from) and
 * `configFrom` (the file it came from, or "" when it is what the app comes with and nothing else).
 */
export function resolveSetup({ root, env = process.env, userHome = os.homedir() }) {
  const old = path.join(userHome, ".crosstalk");
  const fresh = path.join(userHome, ".abracadabra");
  const home = env.ABRACADABRA_HOME || env.CROSSTALK_HOME || (fs.existsSync(old) ? old : fresh);

  const named = env.ABRACADABRA_CONFIG || env.CROSSTALK_CONFIG;
  // A file named under the old name only is a machine from before (see withGuards).
  const oldName = !env.ABRACADABRA_CONFIG && Boolean(env.CROSSTALK_CONFIG);
  if (named && named !== "defaults") return { home, config: oldName ? readConfig(named) : withGuards(readConfig(named)), configFrom: named };
  for (const name of named === "defaults" ? [] : ["abracadabra.config.json", "crosstalk.config.json"]) {
    const file = path.join(root, name);
    if (fs.existsSync(file)) return { home, config: name.startsWith("crosstalk") ? readConfig(file) : withGuards(readConfig(file)), configFrom: file };
  }
  const yours = path.join(home, "config.json");
  if (fs.existsSync(yours)) return { home, config: layOver(defaultConfig(), readConfig(yours)), configFrom: yours };
  return { home, config: defaultConfig(), configFrom: "" };
}
