// "abracadabra doctor": what is on this machine, in plain lines. It asks each agent program the same free
// question the app asks when it starts (is it here, is it signed in). Nothing is sent to a model.
//
// There are two reports.
// - The plain one is made to be pasted in public: fixed words and versions, nothing else. An agent is named only
//   when the app itself comes with it, by the app's own name for it. Every other agent is counted. Nothing that
//   was read from a config file, a folder or a program is ever printed there. server/tests/doctor.test.mjs holds it
//   to that, line by line. A new line must be a fixed one too.
// - "--details" is for the person at this Mac: folders, commands, addresses, error text, and the step that is left
//   for each agent. It still holds no argument and no password: a key could sit in one.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { agentPath, createMembers, insideCode, shippedDirs } from "../server/agents.mjs";
import { defaultConfig } from "../server/defaults.mjs";
import { whoAnswers } from "../server/running.mjs";
import { Settings } from "../server/settings.mjs";
import { aliasEnv, resolveSetup } from "../server/setup.mjs";
import { NEEDS_NODE, nodeIsNewEnough } from "./launch-rules.mjs";

const UNSURE = "installed, sign-in not checked";

/** How an agent stands, in one of these words and no other: the plain report may say nothing else about it. */
export function stateOf(view) {
  if (view.status === "ready") return view.checked === "unknown" ? UNSURE : view.checked === "no" ? "not signed in" : "ready";
  if (view.status === "sign-in") return "not signed in";
  if (view.status === "missing") return "not installed";
  // A program that is here and is held back by the app (Hermes, when its own rules cannot be read), or a model
  // server that gives no answer.
  if (view.status === "off") return view.kind === "openai" ? "not answering" : "paused";
  return "could not be checked";
}

/** How many can be used. One whose sign-in nobody can check is said apart, never counted as ready. */
export function lastLine(states) {
  const ready = states.filter((state) => state === "ready").length;
  const unsure = states.filter((state) => state === UNSURE).length;
  const others = `${unsure}${ready ? " more" : ""} ${unsure === 1 ? "is" : "are"} installed: nothing here can tell whether ${unsure === 1 ? "it is" : "they are"} signed in.`;
  if (ready) return `${ready} of ${states.length} ready.${unsure ? ` ${others}` : ""}`;
  return unsure ? `No agent is known to be ready. ${others}` : "No agent is ready yet. Install or sign in to one first.";
}

function runs(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The folders a Terminal of this person looks in. npm puts folders of its own in front for what it runs: not those. */
const ownPath = (env) => String(env.PATH || "").split(":").filter((dir) => dir && !/\/node_modules\/\.bin\/?$|node-gyp-bin\/?$/.test(dir));

/** A path as one word on a command line, whatever is in it. */
const quoted = (file) => `'${file.replaceAll("'", "'\\''")}'`;

/**
 * A sign-in line that works when it is pasted into a Terminal. The programs the app comes with (claude, codex) are
 * on nobody's PATH, so a word that is not found there becomes the full path of the program. "" when there is none.
 */
export function signInLine(line, { root, env }) {
  const [name, ...rest] = String(line || "").trim().split(/\s+/);
  if (!name) return "";
  const find = (folders) => folders.map((dir) => path.join(dir, name)).find(runs) || "";
  if (!name.includes("/") && find(ownPath(env))) return [name, ...rest].join(" ");
  const file = !name.includes("/") ? find([...shippedDirs(root), ...agentPath().split(":")]) : path.isAbsolute(name) ? name : insideCode(root, name);
  return file && runs(file) ? [quoted(file), ...rest].join(" ") : "";
}

/** The commands that start the app and give the detailed report, as they work for this copy of the code. */
export function howToStart(root, env) {
  const real = (file) => {
    try {
      return fs.realpathSync(file);
    } catch {
      return "";
    }
  };
  const mine = real(path.join(root, "bin/abracadabra.mjs"));
  const word = ownPath(env).map((dir) => path.join(dir, "abracadabra")).find(runs);
  if (word && mine && real(word) === mine) return { start: "abracadabra", details: "abracadabra doctor --details" };
  // A copy npm put somewhere has no folder of its own to run "npm run" in.
  if (root.split(path.sep).includes("node_modules")) return { start: 'the command you ran for this, without "doctor"', details: "the same command, with --details behind it" };
  return { start: "npm run open  (in the code folder)", details: "npm run doctor -- --details" };
}

/** Which system this is: the version Apple gives it, and whose chip. */
function system() {
  if (process.platform !== "darwin") return "not a Mac";
  let version = "";
  try {
    version = /<key>ProductVersion<\/key>\s*<string>(\d+(?:\.\d+)*)<\/string>/.exec(fs.readFileSync("/System/Library/CoreServices/SystemVersion.plist", "utf8"))?.[1] || "";
  } catch {
    // said as unknown below
  }
  return `macOS ${version || "of an unknown version"}, ${/apple/i.test(os.cpus()[0]?.model || "") ? "Apple" : "Intel"} chip`;
}

/** Your home folder is written "~" in the detailed report. */
function tilde(text) {
  const home = os.homedir().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(text).replace(new RegExp(`${home}(?![\\w.-])`, "g"), "~");
}

/** The address of a model server without what may be secret in it: a name and password in front, words behind a "?". */
function plainAddress(address) {
  try {
    const url = new URL(address);
    return `${url.origin}${url.pathname}`;
  } catch {
    return "(an address that cannot be read)";
  }
}

/** The picks you made in the app and the agents you added there, laid over it the way the server does. A file that
 * does not read is left alone: putting it aside is the server's work, the doctor only looks. */
function withYours(config, home) {
  const file = path.join(home, "settings.json");
  try {
    const kept = JSON.parse(fs.readFileSync(file, "utf8"));
    if (kept && typeof kept === "object" && !Array.isArray(kept)) new Settings(file, config);
  } catch {
    // no picks yet
  }
  return config;
}

/** What the detailed report adds under an agent: where it is, what it said, and the one step that is left. */
function detailsOf(member, view, state, { root, env }) {
  const { def } = member;
  const clean = (text) => tilde(def.baseUrl ? String(text).replaceAll(def.baseUrl, plainAddress(def.baseUrl)) : text);
  const line = (label, text) => `                 ${label.padEnd(8)} ${text}`;
  const out = [line(...(def.baseUrl ? ["address", plainAddress(def.baseUrl)] : ["program", tilde(member.command || def.command || "")]))];
  const signIn = signInLine(def.signIn, { root, env });
  // (A key is pasted in the app: the agent's own words say so.)
  const toSignIn = signIn ? `run: ${signIn}` : def.apiKeyItem ? "" : "sign in inside the program itself";
  const next = {
    "not signed in": toSignIn,
    [UNSURE]: toSignIn && `if it does not answer, ${toSignIn}`,
    "not installed": view.get?.line ? `get it with: ${view.get.line}` : "",
  }[state];
  if (state !== "ready" && view.detail) out.push(line("says", clean(view.detail)));
  if (next) out.push(line("next", next));
  return out;
}

/** Prints the report. Gives back 0 when at least one agent is ready, 1 when none is. */
export async function doctor({ root, version, say, details = false }) {
  const env = aliasEnv({ ...process.env });
  const how = howToStart(root, env);
  const line = (label, plain, more = "") => say(`  ${label.padEnd(12)} ${details && more ? more : plain}`);
  if (details) {
    say("For this Mac only: it names your folders, programs and addresses. Do not paste it in public.");
    say();
  }
  const node = `${process.versions.node}${nodeIsNewEnough(process.versions.node) ? "" : `  (needs ${NEEDS_NODE} or newer)`}`;
  say(`abracadabra ${version}`);
  line("Node", node, `${node}  ${tilde(process.execPath)}`);
  line("System", system());
  if (details) line("Code", tilde(root));

  let setup;
  try {
    setup = resolveSetup({ root, env });
  } catch (err) {
    line("Config file", "yes, and it cannot be read");
    say();
    say(details ? tilde(err?.message || err) : `Which file, and what is wrong with it, for you alone: ${how.details}`);
    return 1;
  }
  const { home } = setup;
  const config = withYours(setup.config, home);
  const port = Number(env.PORT || config.port || 4700);
  const address = `http://127.0.0.1:${port}`;
  const kind = env.ABRACADABRA_HOME ? "named by a setting" : path.basename(home) === ".abracadabra" ? "the usual place" : "the old place";
  const made = fs.existsSync(home) ? "" : ", not made yet";
  line("Data folder", `${kind}${made}`, `${tilde(home)}  (${kind}${made})`);
  line("Config file", setup.configFrom ? "yes" : "no", setup.configFrom && tilde(setup.configFrom));
  line("Port", port === 4700 ? "the usual one" : "another one", address);
  line("Running", { ours: "yes", before: "an older version of it", other: "something else is on its port" }[await whoAnswers(address, home)] || "no");
  say();
  say("Agents");

  // The agents write their own small files (what Hermes is told, for one) in the folder they are given. Here that is a
  // folder thrown away right after, so looking changes nothing and makes no data folder.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "abra-doctor-"));
  const members = createMembers(config, { root, home: scratch, onChange() {}, log() {} });
  const known = new Map(defaultConfig().agents.map((agent) => [agent.id, agent.name]));
  const states = [];
  const yours = [];
  try {
    for (const member of members.values()) {
      let view;
      try {
        await member.check();
        view = member.view();
      } catch (err) {
        view = { ...member.view(), status: "failed", detail: String(err?.message || err) };
      }
      const state = stateOf(view);
      states.push(state);
      if (!details && !known.has(member.id)) yours.push(state);
      else line(details ? member.name : known.get(member.id), state);
      if (details) for (const one of detailsOf(member, view, state, { root, env })) say(one);
    }
  } finally {
    for (const member of members.values()) member.shutdown?.();
    fs.rmSync(scratch, { recursive: true, force: true });
  }
  if (yours.length) say(`  and ${yours.length} of your own: ${[...new Set(yours)].map((state) => `${yours.filter((one) => one === state).length} ${state}`).join("; ")}`);
  say();
  say(lastLine(states));
  say(`Start with: ${how.start}`);
  if (!details && states.some((state) => state !== "ready")) say(`What is left for each agent, for you alone: ${how.details}`);
  return states.includes("ready") ? 0 : 1;
}
