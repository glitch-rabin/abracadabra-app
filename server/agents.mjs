// The agents you can ask. Two kinds:
//   "acp"    an agent program on this Mac (Claude Code, Codex, Grok, Hermes...),
//            driven over the Agent Client Protocol, on that program's own sign-in.
//   "openai" any OpenAI-style chat server (Ollama, LM Studio, a gateway...).
// Add an agent by adding one entry to config.json in your data folder (docs/config.md).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AcpAgent, AcpError } from "./acp.mjs";
import { codexCatalog, CodexModelUnavailable, rejectedCodexModel } from "./codex-models.mjs";
import { keychainOff, looksLikeKey, readKey, removeKey, writeKey } from "./keychain.mjs";
import { ownSignIn } from "./own-sign-in.mjs";
import { childEnv } from "./child-env.mjs";
import { getting, programOf } from "./onmac.mjs";

const failure = (status, message) => Object.assign(new Error(message), { status });

// What is left of the plan an agent runs on comes from its own program, never from a login:
// { lines: [{ label, left, resets }], at }. "left" is in percent (null when the program gives no number, then
// "says" holds its word for it). "resets" is the program's own words, or "resets " and a date.
const PLAN_FRESH_MS = 120_000; // how long a status that was read is kept
const STATUS_BY_ITSELF = new Set(["codex"]); // the programs whose "/status" is answered by the program, not by its model (read in its adapter)
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/** The limit lines of a status text, the way Codex writes them: "**5h limit:** 82% left (resets 15:00)". */
export function planLines(text) {
  return [...String(text || "").matchAll(/\*\*([^*\n]+?):\*\*\s*(\d{1,3})% left(?:\s*\(([^)\n]*)\))?/g)].map((found) => ({ label: found[1].trim().replace(/^codex\s+/i, ""), left: Number(found[2]), resets: (found[3] || "").trim() })); // Codex puts its own name in front of a limit: it is left out
}

const LIMIT_NAMES = { five_hour: "5h limit", seven_day: "Weekly limit", seven_day_opus: "Weekly limit, Opus", seven_day_sonnet: "Weekly limit, Sonnet" };
/** One limit the way Claude attaches it to an answer, as one line. */
export function limitLine(info) {
  if (!info || typeof info !== "object") return null;
  const label = LIMIT_NAMES[info.rateLimitType] || (info.rateLimitType ? String(info.rateLimitType).replaceAll("_", " ") : "Limit");
  const used = info.utilization === undefined || info.utilization === null ? NaN : Number(info.utilization);
  const left = Number.isFinite(used) ? Math.max(0, Math.round(100 - (used <= 1 ? used * 100 : used))) : null;
  const at = Number(info.resetsAt);
  const resets = Number.isFinite(at) && at > 0 ? `resets ${new Date(at < 1e12 ? at * 1000 : at).toISOString()}` : "";
  return { label, left, resets, ...(left === null ? { says: info.status === "rejected" ? "used up" : info.status === "allowed_warning" ? "nearly used up" : "fine" } : {}) };
}

export class SignInNeeded extends Error {}
/** An agent was not asked, because it could not be held to what the project allows. */
export class HeldBack extends Error {}
/** An agent's session in a chat is there and could not be opened. Its place is kept: you say what happens next. */
export class NotPickedUp extends Error {}
/** An agent program is on this Mac and could not start its first chat: most likely nobody has set it up yet. */
export class NotSetUp extends Error {}

const HANDS = { ask: "Ask first", edit: "Change freely", free: "Don't ask" }; // as the page calls them
const NO_STATUS_MS = 10 * 60_000;
const REFUSES = new Set([-32602, -32601]); // the protocol's words for "not with these values" and "I cannot do that"
const YES_COUNTS_MS = 10_000; // how long after an "always" that names no mode a change of mode is the one you said yes to
const ABOUT_MODES = new Set(["switch_mode", "edit", "delete", "move"]); // the questions whose "always" can change a program's mode

// How the programs say it: "No conversation found with session ID", "no rollout found for thread id", "Session not found".
const GONE = [
  /\bno such (session|thread|conversation)\b/i,
  /\bno (saved )?(session|thread|conversation|rollout)\b.*\bfound\b/i,
  /\b(session|thread|conversation|rollout)\b.*\b(not found|does not exist|doesn't exist|no longer exists|was deleted)\b/i,
  /\bunknown (session|thread|conversation)\b/i,
];
/** Did the program say that it does not have this session any more? Only then is there nothing to go back to. */
export function sessionIsGone(err) {
  if (!(err instanceof AcpError)) return false;
  if (err.code === -32002) return true; // the protocol's "resource not found"
  // A session that is held by another program, or was made with another setup, is there. Its message can still say
  // "not found" about something else.
  if (/\b(provider|lock(ed)?|writer|in use|busy|timed? ?out)\b/i.test(err.message)) return false;
  return GONE.some((words) => words.test(err.message));
}

/**
 * The value of a switch as a program offers it now. Codex's Fast switch was "on" and "off" and became "off", "fast"
 * and "ultrafast" in a later bridge: "on" and "fast" are the same wish. The dearer one is never picked for it.
 */
export function sameSwitch(value, offered) {
  if (!value) return "";
  if (offered.includes(value)) return value;
  const other = { on: "fast", fast: "on" }[value];
  return other && offered.includes(other) ? other : "";
}

const EXTRA_PATH = [".local/bin", ".grok/bin", ".npm-global/bin", ".bun/bin"].map((dir) => path.join(os.homedir(), dir)).concat("/opt/homebrew/bin", "/usr/local/bin");

// The code folder: this file sits in its "server" folder.
const CODE_ROOT = path.resolve(import.meta.dirname, "..");

/**
 * The node_modules folder that holds this app's own packages. In a clone that is inside the code folder. When
 * npm installed the app itself (npx, a global install) it puts the packages beside the app, in a folder above.
 */
export function ownModules(root = CODE_ROOT) {
  // The downloaded Mac app keeps them in your data folder, and fetches them when you ask (server/programs.mjs).
  if (process.env.ABRACADABRA_PROGRAMS) return path.join(process.env.ABRACADABRA_PROGRAMS, "node_modules");
  for (let dir = root; ; dir = path.dirname(dir)) {
    const modules = path.join(dir, "node_modules");
    if (fs.existsSync(path.join(modules, "@agentclientprotocol"))) return modules;
    if (path.dirname(dir) === dir) return path.join(root, "node_modules");
  }
}

/** A path the config gives from the code folder: "node_modules/..." is looked for where the packages really are. */
export function insideCode(root, value) {
  return value.startsWith("node_modules/") ? path.join(path.dirname(ownModules(root)), value) : path.join(root, value);
}

/**
 * What an agent says when its program is not found. One that comes with the app's own packages (Claude, Codex)
 * names the one step that brings it: someone who starts a clone without "npm install" would otherwise read a
 * file name that means nothing to them. Any other program is only named.
 */
export function missingWords(command) {
  const comesWith = /^(\.\/)?node_modules\//.test(command);
  if (comesWith && process.env.ABRACADABRA_PROGRAMS) return "Its program is not on this Mac yet.";
  return comesWith
    ? `It comes with the app's packages, and they are not installed yet. Run "npm install" in the app's folder, then check again.`
    : `Could not find the program "${command}" on this Mac.`;
}

/**
 * The folders that hold the programs the app comes with: its packages' own commands (codex, the two adapters)
 * and the Claude Code built for this machine. They are searched last, so your own "claude" or "codex" wins, and
 * a machine with neither can still check a sign-in and sign in.
 */
export function shippedDirs(root = CODE_ROOT) {
  const modules = ownModules(root);
  const claude = path.join(modules, "@anthropic-ai", `claude-agent-sdk-${process.platform}-${process.arch}`);
  return [path.join(modules, ".bin"), claude].filter((dir, at) => fs.existsSync(at ? path.join(dir, "claude") : dir));
}

/** Every folder where agent programs are looked up. */
const searchPath = () => [...new Set([...(process.env.PATH || "").split(":"), ...EXTRA_PATH, ...shippedDirs()].filter(Boolean))].join(":");

/**
 * The environment an agent program, or its free check, starts with: the Mac's basics, and what this agent was given
 * by name in the config (server/child-env.mjs). Nothing of another Claude session is ever among it: every agent
 * uses its own sign-in.
 */
function cleanEnv(program = "", more = []) {
  const asked = (Array.isArray(more) ? more : []).filter((name) => !/^(CLAUDE|ANTHROPIC_)/.test(String(name)));
  return { ...childEnv({ program, more: asked }), PATH: searchPath() };
}

function which(name, searchPath) {
  if (name.includes("/")) return fs.existsSync(name) ? name : null;
  for (const dir of searchPath.split(":")) {
    const full = path.join(dir, name);
    try {
      fs.accessSync(full, fs.constants.X_OK);
      return full;
    } catch {
      // keep looking
    }
  }
  return null;
}

const local = (value) => value.startsWith("node_modules/") || value.startsWith("./");
const resolveCommand = (command, root, searchPath) => which(local(command) ? insideCode(root, command) : command, searchPath);

/** Config values: "which:name" becomes that program's full path, "node_modules/..." is inside this project. */
function resolveEnv(values = {}, root, searchPath) {
  const out = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value !== "string") continue;
    if (value.startsWith("which:")) out[key] = which(value.slice(6), searchPath) || value.slice(6);
    else out[key] = local(value) ? insideCode(root, value) : value;
  }
  return out;
}

function run(commandLine, { root, env, timeoutMs = 20_000 }) {
  const [name, ...args] = commandLine.trim().split(/\s+/);
  const command = resolveCommand(name, root, env.PATH);
  if (!command) return Promise.resolve({ code: -1, out: "" });
  // `code` is null for a program that had to be stopped because it said nothing for too long.
  return new Promise((resolve) => {
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.stdout.on("data", (chunk) => (out += chunk));
    child.stderr.on("data", (chunk) => (out += chunk));
    child.once("error", () => resolve({ code: -1, out }));
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out });
    });
  });
}

/** Files a step says it changed. Agent programs report this in different places. */
function changedFiles(update, kind) {
  const out = [];
  for (const item of update.content || []) if (item?.type === "diff" && item.path) out.push(item.path);
  if (!["edit", "delete", "move"].includes(kind)) return out;
  for (const place of update.locations || []) if (place?.path) out.push(place.path);
  const raw = update.rawInput;
  if (raw && typeof raw === "object") {
    if (raw.changes && typeof raw.changes === "object") out.push(...Object.keys(raw.changes));
    for (const key of ["file_path", "path", "filePath"]) if (typeof raw[key] === "string") out.push(raw[key]);
  }
  return out;
}

/**
 * The tools of the door every agent is handed (server/memory-door.mjs): shared memory, Studio, Hive orchestration,
 * and two-way workspace read/draft tools. Spending credits or publishing still requires human confirmation on the page.
 */
const DOOR_TOOLS = [
  "search",
  "read",
  "save",
  "studio_models",
  "studio_model",
  "studio_make",
  "studio_status",
  "studio_library",
  "studio_app_control",
  "studio_video_edit",
  "hive_agents",
  "hive_board_read",
  "hive_board_write",
  "hive_delegate",
  "hive_wait",
  "hive_result",
  "hive_cancel",
  "workspace_status",
  "workspace_overview",
  "socials_ideas",
  "socials_drafts",
  "socials_draft",
  "tools_list",
  "tools_create",
  "tools_run",
  "connections_list",
  "connections_read",
];
/**
 * The door's tools, by the exact name each agent program gives them. Antigravity's is
 * "mcp_shared-memory_search", in a step called "Run mcp_shared-memory_search"; with a second chat open in the same
 * program it puts eight letters and digits of its own in the name ("mcp_shared-memory_6dca9ded_search"). Claude's
 * adapter, since its 0.109, calls the step "shared-memory: search" and keeps the tool's own name
 * ("mcp__shared-memory__search") in _meta.claudeCode.toolName.
 */
const MEMORY_TOOL = new RegExp(`^(?:mcp__shared[-_]memory__|mcp\\.shared-memory\\.|shared-memory__|(?:Run )?mcp_shared-memory_(?:[0-9a-f]{8}_)?)(${DOOR_TOOLS.join("|")})$`);

/** What a step does to a file. One of these is never a call to the door. */
const CHANGES_FILES = new Set(["edit", "delete", "move"]);
// What a Swarm's worker that may only read never gets a yes to: changing a file, and leaving the mode that asks.
const NOT_FOR_READERS = new Set([...CHANGES_FILES, "switch_mode"]);

/**
 * Is this step a call to one of the door's tools (the shared memory, the Studio)? If so: which tool, and with what.
 * The name has to match exactly, and a step that runs a command or changes a file never counts,
 * so a command that only mentions the memory still needs your OK.
 *
 * What was put into a call (rawInput) can be the model's own words. So a name in there counts only where the program
 * itself says, outside of it, that this is such a call: Codex in the title, Grok by calling the step "use_tool"
 * (`wraps`: this is Grok; in any other program that is the name of somebody else's tool).
 */
function memoryCall(call, wraps = false) {
  if (!call || CHANGES_FILES.has(call.kind)) return null;
  const raw = call.rawInput && typeof call.rawInput === "object" ? call.rawInput : null;
  const named = (name) => MEMORY_TOOL.exec(String(name || ""))?.[1];
  // Claude names the tool aside, in _meta, next to a title that can be in the model's words. That name decides alone.
  const aside = call._meta?.claudeCode?.toolName;
  // Codex calls it a command that runs, and names the tool server and the tool in the title and apart from it.
  if (!aside && raw?.server === "shared-memory" && DOOR_TOOLS.includes(raw.tool) && call.title === `mcp.shared-memory.${raw.tool}`) return { tool: raw.tool, args: raw.arguments || {} };
  if (call.kind === "execute") return null;
  // Grok calls the step "use_tool" at first and names the real tool inside.
  const tool = aside ? named(aside) : named(call.title) || (wraps && call.title === "use_tool" && named(raw?.tool_name));
  return tool ? { tool, args: memoryArgs(raw) } : null;
}

/** What a call to the shared memory was given. Each agent program puts it somewhere else. */
function memoryArgs(raw) {
  return raw && typeof raw === "object" ? raw.arguments || raw.tool_input || raw : {};
}

/** How a call to one of the door's tools reads in the steps of an answer. */
function memoryStep({ tool, args }) {
  const words = (value) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
  const a = { picture: "a picture", video: "a video", sound: "a sound" }[args.kind];
  if (tool === "studio_models") return { kind: "search", title: `Looked at the Studio's models${a ? ` for ${a}` : ""}` };
  if (tool === "studio_model") return { kind: "read", title: `Looked at what a Studio model takes: ${words(args.id)}` };
  if (tool === "studio_make") return { kind: "other", title: `Asked the Studio to make ${a || "something"}${words(args.prompt) ? `: "${words(args.prompt)}"` : ""}` };
  if (tool === "studio_status") return { kind: "read", title: "Looked how a request to the Studio stands" };
  if (tool === "studio_library") return { kind: "search", title: `Checked Studio library (${words(args.scope) || "all"})` };
  if (tool === "studio_app_control") return {kind:"other",title:"App control · "+words(args.command)};
  if (tool === "studio_video_edit") return { kind: "other", title: `Edited Studio video (${words(args.aspect) || "original"})` };
  if (tool === "hive_agents") return { kind: "read", title: "Checked Hive agent roster & quotas" };
  if (tool === "hive_board_read") return { kind: "read", title: "Read the shared task blackboard" };
  if (tool === "hive_board_write") return { kind: "other", title: `Updated blackboard: "${words(args.title || args.goal || args.key)}"` };
  if (tool === "hive_delegate") return { kind: "other", title: `Delegated (${words(args.mode) || "read"}) to ${words(args.agent)}${words(args.model) ? ` [${words(args.model)}]` : ""}: "${words(args.task)}"` };
  if (tool === "hive_wait") return { kind: "read", title: "Waited for delegated workers" };
  if (tool === "hive_result") return { kind: "read", title: `Read full output of worker ${words(args.id)}` };
  if (tool === "hive_cancel") return { kind: "other", title: `Stopped delegation ${words(args.id)}` };
  if (tool === "workspace_status") return { kind: "read", title: "Checked Studio, Socials & Feeds status" };
  if (tool === "workspace_overview") return { kind: "read", title: "Reviewed all projects across workspace" };
  if (tool === "socials_draft") return { kind: "other", title: `Saved a draft to Socials: "${words(args.text)}"` };
  if (tool === "tools_list") return { kind: "read", title: "Checked available personal tools" };
  if (tool === "connections_list") return { kind: "read", title: "Checked this project’s connected accounts" };
  if (tool === "connections_read") return { kind: "read", title: `Read from ${words(args.connection)}: ${words(args.path)}` };
  if (tool === "tools_create") return { kind: "other", title: `Built personal tool: "${words(args.name || args.slug)}"` };
  if (tool === "tools_run") return { kind: "other", title: `Ran personal tool: ${words(args.id)}` };
  if (tool === "search") return { kind: "search", title: `Looked in the shared memory: "${words(args.query)}"` };
  if (tool === "read") return { kind: "read", title: `Read a note in the shared memory: ${words(String(args.id ?? "").split("/").pop())}` };
  return { kind: "other", title: `Saved a note to the shared memory: "${words(args.title)}"` };
}

/**
 * What an agent program says about its models when a session opens. There are two ways:
 * a setting in the "model" group (Claude, Codex, Grok) or a list of its own (Hermes).
 */
function modelsOf(created) {
  const option = (created.configOptions || []).find((item) => item.category === "model" && Array.isArray(item.options));
  if (option) {
    const list = option.options.map((item) => ({ id: String(item.value ?? item.id), name: item.name || String(item.value ?? item.id), about: item.description || "" }));
    return { via: "option", optionId: option.id, current: String(option.currentValue ?? ""), list };
  }
  const own = created.models?.availableModels;
  if (Array.isArray(own) && own.length) {
    const list = own.map((item) => ({ id: String(item.modelId), name: item.name || String(item.modelId), about: item.description || "" }));
    return { via: "own", current: String(created.models.currentModelId ?? ""), list };
  }
  return { via: "", current: "", list: [] };
}

/** The groups a program's other switches are in. Claude's adapter moved its Fast switch to "speed" in its 0.109. */
const SWITCH_GROUPS = new Set(["model_config", "speed"]);

/**
 * What an agent program offers for the model a session is on, besides the model itself: its effort levels
 * (a setting in the group "thought_level") and its other switches (the groups in SWITCH_GROUPS: Claude's
 * "ultracode", Codex's "fast-mode", and Claude's "fast", in "speed" since its adapter's 0.109). Each in the
 * program's own order, with its own names and words. "current" is what the program itself starts at.
 */
function settingsOf(options) {
  const shaped = (item) => ({
    id: String(item.id),
    name: item.name || String(item.id),
    about: item.description || "",
    current: String(item.currentValue ?? ""),
    list: item.options.map((value) => ({ id: String(value.value ?? value.id), name: value.name || String(value.value ?? value.id), about: value.description || "" })),
  });
  const choices = (options || []).filter((item) => Array.isArray(item.options) && item.options.length);
  const effort = choices.find((item) => item.category === "thought_level");
  return { effort: effort ? shaped(effort) : null, extras: choices.filter((item) => SWITCH_GROUPS.has(item.category)).map(shaped) };
}

/** The option of a program's question that says yes once. */
function allowOnce(params) {
  const options = params.options || [];
  return (options.find((option) => option.kind === "allow_once") || options.find((option) => option.kind?.startsWith("allow")))?.optionId ?? null;
}

/** The option that says no to it. */
function refuseOnce(params) {
  const options = params.options || [];
  return (options.find((option) => option.kind === "reject_once") || options.find((option) => option.kind?.startsWith("reject")))?.optionId ?? null;
}

/**
 * Reads what an agent program sends while it works: its words, its steps, the files it changed. During an answer,
 * and the same way after it, when the program works on by itself (Claude's helpers, and Claude when it carries on
 * once they are done). The answer is what the agent writes after its last step. A short line written just before a
 * step ("I'll read the file first") is narration: it joins the steps instead.
 * `door(call)`: whether a call goes to the door (the shared memory, the Studio): that needs no OK.
 * `notForReaders(call)`: whether it, or the step it belongs to, is one that a worker who may only read never takes.
 */
function readUpdates({ wraps, folder, onText, onDoing, onStep, onFile, onLimit, onUsage }) {
  const kept = [];
  let reply = "";
  let said = "";
  let sayCount = 0;
  const toolKinds = new Map();
  const memoryCalls = new Map(); // step id -> the call to the shared memory it is
  const barred = new Set(); // ids of the steps that were ever said to be one of NOT_FOR_READERS
  const whole = () => [...kept, reply].filter((part) => part.trim()).join("\n\n");
  const onUpdate = (update) => {
    const kind = update.sessionUpdate;
    // A program like Claude attaches what is left of its plan to what it sends.
    if (update._meta?.["_claude/rateLimit"]) onLimit?.(update._meta["_claude/rateLimit"]);
    if (kind === "agent_message_chunk") {
      const piece = update.content?.type === "text" ? update.content.text : "";
      if (!piece) return;
      reply += piece;
      onText(whole());
    } else if (kind === "agent_thought_chunk") {
      onDoing("thinking");
    } else if (kind === "tool_call" || kind === "tool_call_update") {
      if (kind === "tool_call" && reply.trim()) {
        const line = reply.trim();
        if (line.length <= 240 && !line.includes("\n\n")) {
          said = line;
          onStep({ id: `say-${++sayCount}`, kind: "say", title: line, status: "completed" });
        } else kept.push(line);
        reply = "";
        onText(whole());
      }
      // A look in the shared memory is said in plain words, not by the tool's technical name.
      if (update.toolCallId && NOT_FOR_READERS.has(update.kind)) barred.add(update.toolCallId);
      const told = memoryCall(update, wraps);
      const known = memoryCalls.get(update.toolCallId);
      if (told || known) {
        // What it looks for can come in a later notice than the step itself (Claude does that), so the newest words win.
        const given = told ? told.args : memoryArgs(update.rawInput);
        const memory = { tool: (told || known).tool, args: Object.keys(given).length ? given : known?.args || {} };
        if (update.toolCallId) memoryCalls.set(update.toolCallId, memory);
        onStep({ id: update.toolCallId, ...memoryStep(memory), status: update.status });
        return;
      }
      // One step of visible work: a command, a file read, an edit, a search.
      if (update.kind) toolKinds.set(update.toolCallId, update.kind);
      onStep({ id: update.toolCallId, kind: update.kind, title: update.title, status: update.status, where: update.locations?.[0]?.path });
      for (const file of changedFiles(update, toolKinds.get(update.toolCallId))) onFile(path.resolve(folder, file));
    } else if (kind === "plan") {
      onDoing("planning");
    } else if (kind === "usage_update" && Number.isFinite(update.used) && Number.isFinite(update.size)) {
      onUsage?.({ used: update.used, size: update.size }); // how full its memory is
    }
  };
  return { onUpdate, whole, said: () => said, door: (call) => (memoryCalls.has(call.toolCallId) && !CHANGES_FILES.has(call.kind)) || Boolean(memoryCall(call, wraps)), notForReaders: (call) => NOT_FOR_READERS.has(call.kind) || barred.has(call.toolCallId) };
}

/**
 * The mode a session is in, wherever its program says so: when the session opens, in a notice of its own, or among
 * the session's settings (Codex says it only there). "" when nothing is said of it.
 */
function modeIn(said) {
  const among = (Array.isArray(said?.configOptions) ? said.configOptions : []).find((item) => item?.category === "mode");
  const mode = said?.modes?.currentModeId || (said?.sessionUpdate === "current_mode_update" ? said.currentModeId : "") || among?.currentValue;
  return typeof mode === "string" ? mode : "";
}

// Claude ACP 0.114.0 gives plan choices stable IDs. File and directory names in labels
// are user data. A scoped grant must never turn into a change of permission mode.
const PLAN_CHOICES = new Map([
  ["exit-plan-auto", "auto"], ["exit-plan-clear-auto", "auto"],
  ["exit-plan-bypass", "bypassPermissions"], ["exit-plan-clear-bypass", "bypassPermissions"],
  ["exit-plan-accept-edits", "acceptEdits"], ["exit-plan-clear-accept-edits", "acceptEdits"],
]);

const ALL_EDITS = "Yes, allow all edits during this session"; // the one "always" about edits that is for the whole project

class Member {
  constructor(def, ctx) {
    this.def = def;
    this.ctx = ctx;
    this.id = def.id;
    this.name = def.name || def.id;
    this.color = def.color || "#000000";
    this.kind = def.kind;
    this.status = "checking";
    this.detail = "";
    this.busy = 0;
    // Is its sign-in known? "yes": its program said so. "unknown": the program is here, and has no way to say, or
    // its check failed. It can be asked, and nobody has seen it answer.
    this.checked = "yes";
    // It could not start a chat, and nothing ever told that it can ({@link NotSetUp}). Such an agent counts as ready
    // again only once it has started one: that its program is here says nothing.
    this.unset = false;
    this.program = programOf(def); // which known program it is
    this.get = getting(this.program); // how to get that program, should it not be on this Mac
  }

  /** Did it work here before: since the server started, or in a chat that is still here? */
  get met() {
    return Boolean(this.opened || this.ctx.met?.(this.id));
  }

  view() {
    const { id, name, color, kind, detail } = this;
    // "model" is the one you picked ("" means the agent's own default). "modelLabel" is the name of the one it is on, once known.
    // "met": it opened a chat here before, or answered in one. "notSetUp": it could not open its first one, and
    // "setUp" is then the line that sets it up, when one is known.
    // "program": which known program this agent is ("claude", "codex"...). "icon": set when that program's app is on
    // this Mac, so the agent can wear its icon; it changes when the app does.
    // "get": while its program is not on this Mac, the maker's own line that installs it ({ line, by }), when
    // this app knows one. "installing": that line is running in a Terminal window.
    // In the downloaded app { here: true, by } instead: the app fetches it itself (server/programs.mjs). "got" is then
    // how far it is, in percent, and "getFailed" why the last try did not work.
    return { id, name, color, kind, detail, checked: this.checked, met: this.met, notSetUp: this.unset, program: this.program || "", icon: this.icon || "", status: this.busy ? "working" : this.status, signIn: this.def.signIn || "", setUp: this.unset ? this.def.setUp || "" : "", about: this.def.about || "", signingIn: Boolean(this.signingIn), get: this.status === "missing" ? this.get || null : null, installing: Boolean(this.installing), got: this.got || 0, getFailed: this.getFailed || "", limits: this.kind === "openai" ? "talk" : this.def.modes ? "modes" : "none", effort: this.effortNow, efforts: this.efforts, extras: this.extras, pictures: this.sees, model: this.def.model || "", modelLabel: this.modelLabel, plan: this.plan || null, needsKey: Boolean(this.def.apiKeyItem), hasKey: Boolean(this.hasKey), keyUrl: this.def.keyUrl || "" };
  }

  // How hard an agent thinks is its program's own business: "efforts" are the levels the program offers for the
  // model in use, "effort" is the one in use, "extras" are the program's other switches. An agent whose program
  // (or model) has no such setting has none.
  get efforts() {
    return [];
  }

  get effortNow() {
    return "";
  }

  get extras() {
    return [];
  }

  offersFor() {
    return { efforts: [], startsAt: "" };
  }

  /** Pick how hard this agent thinks, from its program's own levels for the model in use. It is used from the next answer on. */
  async setEffort(id) {
    await this.models(); // the levels are learned together with the models
    const list = this.efforts;
    if (!list.length) throw new Error(`${this.name} has no effort to set.`);
    if (!list.some((item) => item.id === id)) throw new Error(`${this.name} does not offer an effort called "${id}". It offers: ${list.map((item) => item.id).join(", ")}.`);
    this.def.effort = id;
  }

  /** Set one of the program's other switches (Claude's "ultracode", Codex's "fast-mode"). It is used from the next answer on. */
  async setSetting(id, value) {
    await this.models();
    const item = this.extras.find((extra) => extra.id === id);
    if (!item) throw new Error(`${this.name} has no setting called "${id}".`);
    if (!item.list.some((choice) => choice.id === value)) throw new Error(`"${item.name}" of ${this.name} cannot be "${value}". It can be: ${item.list.map((choice) => choice.id).join(", ")}.`);
    this.def.settings = { ...(this.def.settings || {}), [id]: value };
  }

  get modelLabel() {
    return "";
  }

  /** Models already learned for this agent without spawning a fresh probe. */
  get knownModels() {
    return [];
  }

  /** The models this agent can answer with: { current, list: [{ id, name, about }] }. `fresh`: read the list again, not the one that was kept. */
  async models({ fresh = false } = {}) {
    return { current: "", list: [] };
  }

  /** Pick the model this agent answers with, from its own list. It is used from the next answer on. */
  async setModel(id) {
    const { list } = await this.models();
    if (!list.length) throw new Error(`${this.name} has no models to pick from.`);
    if (!list.some((item) => item.id === id)) throw new Error(`${this.name} does not offer a model called "${id}".`);
    this.def.model = id;
  }

  /** Can this agent take pictures? "pictures" in the config says so for a chat model. */
  get sees() {
    return this.def.pictures === true;
  }

  /** Can this agent be handed a connector that is online ("http" or "sse")? Only an agent program can be handed connectors. */
  takes() {
    return false;
  }

  /** What this agent already knows about a chat. */
  contextOf() {
    return { state: "each-time" };
  }

  /** Make the agent start fresh in a chat the next time it is asked. */
  forget() {}

  set(status, detail = "") {
    this.status = status;
    this.detail = detail;
    this.ctx.onChange(this);
  }

  shutdown() {}

  async saveKey() {
    throw failure(400, `${this.name} does not use a saved API key.`);
  }

  async forgetKey() {
    throw failure(400, `${this.name} does not use a saved API key.`);
  }
}

class AcpMember extends Member {
  sessions = new Map(); // room id -> { id, seen, started }
  inMode = new Map(); // session id -> the mode it is in, as its program said last. "": not known. Every session, a worker's too
  guards = new Map(); // session id -> who is told when its program changes the mode (see #watch)
  answered = false; // did it answer since it was last seen signed out?
  proc = null;
  offers = null; // what the program said about its models: { via, optionId, current, list }
  listing = null; // the list is being read right now
  listed = false; // the program was asked for its list, and each model for what it offers (a chat that opened first told only about its own model)
  settingsBy = new Map(); // model id -> what the program offers for that model: { effort, extras } (see settingsOf)
  learning = null; // the other models are being asked for theirs right now
  rejected = new Set(); // Only explicit account rejections, until the next manual model refresh.

  #rejectModel(id) {
    this.rejected.add(id);
    if (this.offers) {
      this.offers.list = this.offers.list.filter(item => item.id !== id);
      if (this.offers.current === id) this.offers.current = this.offers.list[0]?.id || "";
      this.offers.catalog = true;
      this.ctx.onChange(this);
    }
    return new CodexModelUnavailable(id);
  }

  #catalog(opened) {
    const raw = modelsOf(opened);
    if (this.program !== "codex") return raw;
    const offers = codexCatalog(raw, opened);
    if (!this.rejected.size) return offers;
    const list = offers.list.filter(item => !this.rejected.has(item.id));
    const current = list.some(item => item.id === offers.current) ? offers.current : list[0]?.id || "";
    return { ...offers, list, current, selected: raw.current, catalog: true };
  }

  view() {
    const view = super.view();
    if (this.offers?.catalog && view.model) view.model = this.modelNow;
    return view;
  }

  get modelLabel() {
    const id = this.modelNow;
    return this.offers?.list.find((item) => item.id === id)?.name || "";
  }

  get knownModels() {
    return (this.offers?.list || []).map(({ id, name, about }) => ({ id, name, about }));
  }

  /** The model in use: the one you picked when the program lists it, else the program's own. */
  get modelNow() {
    return (this.offers?.list.some((item) => item.id === this.def.model) ? this.def.model : "") || this.offers?.current || "";
  }

  /** What the program offers for the model in use. Null until the program was asked. */
  get offered() {
    return this.settingsBy.get(this.modelNow) || null;
  }

  get efforts() {
    return (this.offered?.effort?.list || []).map(({ id, name, about }) => ({ id, name, about }));
  }

  /** The level in use: the one you picked when this model offers it, else the level the program itself starts at. */
  get effortNow() {
    if (!this.offered) return this.def.effort || ""; // the program was not asked yet: what the config says
    const effort = this.offered.effort;
    if (!effort) return "";
    return effort.list.some((item) => item.id === this.def.effort) ? this.def.effort : effort.current;
  }

  get extras() {
    return (this.offered?.extras || []).map((item) => {
      const set = sameSwitch(this.def.settings?.[item.id], item.list.map((choice) => choice.id));
      return { id: item.id, name: item.name, about: item.about, value: set || item.current, list: item.list };
    });
  }

  /** Picking a model: what that model offers is known before the page is told, so the page never shows another model's levels. */
  async setModel(id) {
    await super.setModel(id);
    if (!this.settingsBy.has(id)) await this.learning?.catch(() => {});
  }

  /**
   * A program tells its models when a session opens, so before the first chat one is opened just to read them. That costs no usage.
   * The list is kept. `fresh` opens a session again to read it anew; the kept one stays in use until the new one is here.
   */
  async models({ fresh = false } = {}) {
    if (!this.listed || fresh) {
      this.listing ||= (async () => {
        await this.#ready();
        const proc = this.proc;
        const opened = await this.#newSession({ cwd: this.ctx.home, mcpServers: [] });
        if (fresh) this.rejected.clear();
        const offers = this.#catalog(opened);
        const selected = offers.selected ?? offers.current;
        const settingsBy = new Map([[selected, settingsOf(opened.configOptions)]]);
        this.offers = offers;
        this.settingsBy = settingsBy;
        this.listed = true;
        this.ctx.onChange(this);
        // Effort levels belong to the model (a smaller model can offer fewer, or none). So each other model is asked
        // for its own, by switching to it in this same throwaway session: nothing is sent to a model, no usage is spent.
        // The list of models does not wait for this.
        const close = () => (proc.info?.agentCapabilities?.sessionCapabilities?.close ? proc.request("session/close", { sessionId: opened.sessionId }, 10_000).catch(() => {}) : null);
        const others = offers.via === "option" ? offers.list.filter((item) => item.id !== selected) : [];
        const learning = (async () => {
          for (const item of others) {
            const changed = await proc.request("session/set_config_option", { sessionId: opened.sessionId, configId: offers.optionId, value: item.id }, 30_000).catch(() => null);
            if (Array.isArray(changed?.configOptions)) settingsBy.set(item.id, settingsOf(changed.configOptions));
          }
        })().finally(() => {
          close();
          if (this.learning === learning) this.learning = null;
          if (others.length && this.settingsBy === settingsBy) this.ctx.onChange(this);
        });
        this.learning = learning;
      })().finally(() => (this.listing = null));
      await this.listing;
    }
    const picked = this.offers.list.some((item) => item.id === this.def.model) ? this.def.model : "";
    return { current: picked || this.offers.current, list: this.offers.list };
  }

  offersFor(id) {
    const known = this.settingsBy.get(id);
    const e = known?.effort;
    return {
      efforts: known ? (e?.list || []).map(({ id, name, about }) => ({ id, name, about })) : null,
      startsAt: e?.current || "",
    };
  }

  // Prepare the rule before any Hermes command, including a sign-in probe.
  // Apply profile overrides first so the rule covers the actual child process.
  #launchEnv(base) {
    const env = { ...base, ...resolveEnv(this.def.env, this.ctx.root, base.PATH) };
    try {
      // (The checks point the app at a stand-in home folder. The program itself is not told of it.)
      const standIn = process.env.ABRACADABRA_USER_HOME || "";
      const userHome = this.def.env?.HOME ? env.HOME : standIn || env.HOME;
      return { ...env, ...ownSignIn(this.program, { home: this.ctx.home, env: { ...env, ...(standIn ? { ABRACADABRA_USER_HOME: standIn } : {}) }, userHome }) };
    } catch (error) {
      this.set("off", error.message);
      return null;
    }
  }

  /** Is the program installed and signed in? Costs no model usage. */
  async check() {
    await this.#look();
    if (this.status !== "ready" || !this.unset) return;
    // It could not start a chat before. Whether it can now, only trying tells: a chat of its own that nothing is said in.
    try {
      await this.#ready();
      const opened = await this.#newSession({ cwd: this.ctx.home, mcpServers: [] });
      if (this.proc.info?.agentCapabilities?.sessionCapabilities?.close) this.proc.request("session/close", { sessionId: opened.sessionId }, 10_000).catch(() => {});
    } catch {
      // what is wrong stands with the agent (#couldNotStart)
    }
  }

  /** The program could not start, or could not open a chat. For an agent nobody has seen working, that is its state. */
  #couldNotStart(err, proc) {
    // Another question found it out first, and its program was ended for that: what it said then is what counts.
    if (this.unset && proc !== this.proc) return new NotSetUp(this.unsetWords);
    if (this.stopping || err instanceof NotSetUp || err instanceof SignInNeeded || this.checked !== "unknown" || this.met) return err;
    // What it was set up with is read when it starts: the next try begins with a new start. (It is let go of at once:
    // a program that was told to end still counts as running for a moment.)
    this.proc?.stop();
    this.proc = null;
    if (err instanceof AcpError && err.needsSignIn) {
      this.checked = "no";
      this.set("sign-in", `${this.name} is not signed in.`);
      return err;
    }
    this.unset = true;
    const why = String(err?.message || err).slice(0, 300);
    const step = this.def.setUp ? "Set it up" : "Set it up in its own program";
    this.set("off", `It could not start a chat. It may not be set up yet. ${step}, then check again. What it said: ${why}`);
    this.unsetWords = `${this.name} is on this Mac, but it could not start a chat. It may not be set up yet. ${step}, then ask it again. What it said: ${why}`;
    return new NotSetUp(this.unsetWords);
  }

  /** A new session. That one could be opened is remembered: from then on a failure is one failure, not an agent that was never set up. */
  async #newSession(params) {
    const proc = this.proc;
    let opened;
    try {
      if (!proc) throw new Error("The agent program is not running");
      opened = await proc.request("session/new", params, 120_000);
    } catch (err) {
      throw this.#couldNotStart(err, proc);
    }
    this.opened = true;
    if (this.unset) {
      this.unset = false;
      this.set("ready");
    }
    return opened;
  }

  async #look() {
    const base = cleanEnv(this.program, this.def.passEnv);
    const env = this.program === "hermes" ? this.#launchEnv(base) : base;
    if (!env) return;
    this.command = resolveCommand(this.def.command, this.ctx.root, env.PATH);
    if (!this.command) return this.set("missing", missingWords(this.def.command));
    const probe = this.def.signInCheck;
    // A program with no check, or one whose check says nothing that can be relied on: only its answers tell.
    this.checked = this.answered ? "yes" : "unknown";
    if (probe) {
      // Its own words decide: "ok" are the words of a program that is signed in, "fail" those of one that is not.
      // Where only "fail" is known, silence is no yes: a check that broke off, or ended badly without those words,
      // leaves it unknown.
      const signedIn = async () => {
        const { code, out } = await run(probe.command, { root: this.ctx.root, env });
        const says = (words) => Boolean(words) && new RegExp(words, "i").test(out);
        if (says(probe.fail)) return false;
        if (probe.ok) {
          this.checked = says(probe.ok) && code === 0 ? "yes" : "unknown";
          // Broken off, or not started at all: nobody knows. Ended by itself without the words: it is not signed in.
          // ("Not logged in" holds the words "logged in": what a program says while it ends badly is no yes.)
          return this.checked === "yes" || code === null || code === -1;
        }
        if (code === 0 && out.trim()) this.checked = "yes";
        return true;
      };
      // A program can say "not signed in" once while its own sign-in is being refreshed: seen with Grok right
      // after the app was restarted, with its sign-in in order. So it is asked once more a moment later before
      // that is believed. An agent already known as not signed in is asked once: there is nothing new to doubt.
      const known = this.status === "sign-in";
      if (!(await signedIn())) {
        if (!known) await new Promise((done) => setTimeout(done, probe.againMs ?? 1500));
        if (known || !(await signedIn())) {
          this.checked = "no";
          this.answered = false;
          return this.set("sign-in", `${this.name} is not signed in.`);
        }
      }
    }
    // (One that could not start a chat is not told as ready before it did: see check and #newSession.)
    if (this.unset) this.status = "ready";
    else this.set("ready");
  }

  async #ready() {
    if (this.status !== "ready") await this.#look();
    if (this.status === "sign-in") throw new SignInNeeded(this.detail);
    if (this.status !== "ready") throw new Error(this.detail || `${this.name} is not available.`);
    if (this.proc?.alive) return;
    this.sessions.clear();
    const env = this.#launchEnv(cleanEnv(this.program, this.def.passEnv));
    if (!env) throw new Error(this.detail);
    this.proc = new AcpAgent({
      command: this.command,
      args: this.def.args || [],
      env,
      cwd: this.ctx.home,
      onLog: (chunk) => this.ctx.log(this.id, chunk),
    });
    // A program says which commands it has a moment after a session opens, outside any answer. Anything else it
    // sends with no answer open is work it does by itself in that session's chat.
    this.proc.onStray = (sessionId, update) => {
      if (update.sessionUpdate === "available_commands_update") this.commands.set(sessionId, new Set((update.availableCommands || []).map((command) => command.name)));
      else this.#byItself(sessionId, update);
    };
    this.proc.onStrayAsk = (sessionId, params) => this.#askedByItself(sessionId, params);
    this.inMode.clear();
    this.guards.clear();
    this.proc.onUpdate = (sessionId, update) => this.#heardMode(sessionId, update);
    this.#own.clear();
    const guessed = this.sees;
    const proc = this.proc;
    try {
      await proc.start();
    } catch (err) {
      throw this.#couldNotStart(err, proc);
    }
    if (this.sees !== guessed) this.ctx.onChange(this); // now the program has said whether it takes pictures
  }

  /** An agent program says whether it takes pictures when it starts. Until then, expect that it does. */
  get sees() {
    if (this.def.pictures !== undefined) return this.def.pictures === true;
    const told = this.proc?.info;
    return told ? told.agentCapabilities?.promptCapabilities?.image === true : true;
  }

  /**
   * An agent program says when it starts whether it takes connectors that are online, and in which way
   * ("http" or "sse"). Gives null until the program has started: then it is not known yet.
   */
  takes(transport) {
    const told = this.proc?.info;
    return told ? told.agentCapabilities?.mcpCapabilities?.[transport] === true : null;
  }

  contextOf(room, stamp) {
    const session = this.proc?.alive ? this.sessions.get(room.id) : null;
    if (session?.started) return { state: "kept", seen: session.seen, briefFresh: session.brief === stamp, usage: session.usage, tools: session.tools || [] };
    // Not in a session right now (the server, or its program, was started again), but its place is kept:
    // it picks the chat back up when it is asked next. A place is only kept for a program that can do that.
    const place = this.ctx.places?.get(this.id, room.id);
    if (place) return { state: "kept", seen: Math.min(place.seen, room.messages.length), briefFresh: place.brief === stamp, usage: null, tools: [] };
    return { state: "new" };
  }

  /**
   * The program's own mode for what the project allows: "ask" (ask first), "edit" (change freely) or "free" (don't
   * ask). "modes" in the config maps each to a mode of the program. "free" falls back to the mode for changing
   * freely: the program may still ask there, and the server then says yes for you.
   */
  #modeFor(hands) {
    const modes = this.def.modes || {};
    return (hands === "free" ? modes.free || modes.edit : modes[hands]) || this.def.mode;
  }

  /** The program said something about a session. If it was its mode, that is the one the session is in. */
  #heardMode(sessionId, said) {
    const mode = modeIn(said);
    if (!mode) return;
    this.inMode.set(sessionId, mode);
    this.guards.get(sessionId)?.(mode);
  }

  /** A session opened, or came back. A notice of its mode can arrive beside that, and which of two was said last nobody knows. */
  #opensIn(sessionId, said) {
    const heard = this.inMode.get(sessionId);
    const mode = modeIn(said);
    this.inMode.set(sessionId, heard && heard !== mode ? "" : mode);
  }

  /**
   * Hold a session to what its project allows, before anything is sent to it: a new one, one that was picked back
   * up, one a worker gets. `hands()` is what the project says at that very moment: you may have changed it while
   * the agent was starting. A program can leave a mode out (a company's rules can, and another version of it can).
   * Then it is never asked in whatever mode it happens to be in: that one may allow more. The one step it may take
   * by itself is to the mode for asking first, which allows less: when the wanted one is not there, is refused, or is
   * not the one the program ends up in. Otherwise it is not asked at all, and says why.
   *
   * Two modes are left as they are. "plan" allows less than any project does: an agent that went over to it in this
   * session, and whose plan you turned down, goes on planning. And one you said "always" to on a card (see #noteYes) is
   * yours for this session, for as long as the project's setting stays what it was then.
   *
   * What the program says about the session's mode counts, not what was asked of it: a program can say yes and
   * move on to another mode by itself. So it is looked at again after each step, and given up after three.
   */
  async #hold(session, hands) {
    let careful = false; // the wanted mode cannot be had: the one for asking first will do
    for (let tries = 0; ; tries += 1) {
      const allowed = hands();
      const said = `${this.name} was not asked. ${session.reads ? "It was only asked to read" : `This project is set to "${HANDS[allowed] || allowed}"`}, and`;
      const first = this.def.modes?.ask;
      const wanted = careful ? first : this.#modeFor(allowed) || first;
      if (!wanted) {
        if (Object.keys(this.def.modes || {}).length) throw new HeldBack(`${said} the config names no mode of ${this.name}'s program for that. Add it under "modes".`);
        return; // an agent whose modes nobody named: its own way of asking is all there is
      }
      // A program that says nothing about a session's modes when it gives it back is asked for the one that is wanted:
      // its answer decides (see #pickUp).
      const mode = session.modes ? [wanted, first].find((name) => name && session.modes.includes(name)) : wanted;
      if (!mode) throw new HeldBack(`${said} ${this.name}'s program does not offer the mode that goes with it ("${wanted}"). Look at its version, or at rules of your company for it.`);
      const now = this.inMode.get(session.id);
      if (now === mode || (now === "plan" && session.started) || (now && session.yours?.mode === now && session.yours.hands === allowed)) return;
      if (tries && now === first) return; // the program was asked for more and stays with less
      if (tries === 3 && first && mode !== first) {
        careful = true;
        tries = -1;
        continue;
      }
      if (tries === 3) throw new HeldBack(`${said} ${this.name}'s program does not stay in the mode that goes with it ("${mode}"): it says it is in "${now}".`);
      this.inMode.set(session.id, ""); // not known until the program has answered
      let answer;
      try {
        answer = await this.proc.request("session/set_mode", { sessionId: session.id, modeId: mode }, 30_000);
      } catch (err) {
        // A plain no to the mode that allows more: the one for asking first is tried in its place.
        if (!(first && mode !== first && err instanceof AcpError && REFUSES.has(err.code))) throw err;
        if (!this.inMode.get(session.id)) this.inMode.set(session.id, now || "");
        careful = true;
        tries = -1;
        continue;
      }
      this.#heardMode(session.id, answer);
      if (!this.inMode.get(session.id)) this.inMode.set(session.id, mode); // it said nothing else: its yes counts
    }
  }

  /**
   * A program can go over to another mode by itself, while it answers and after it (its helpers work on then). One
   * that asks first or only plans allows less, and the project's own is what it may do. Any other can allow more:
   * `onStray` is told, once, unless you let it (#noteYes). An agent whose modes nobody named is held to none, here as
   * in #hold. `session.heldTo`: the mode its answer was started in. `changed`: the program stayed where it was, and
   * the project allows less now.
   */
  #watch(session, onStray) {
    if (!session.heldTo || !(this.def.mode || Object.keys(this.def.modes || {}).length)) return void this.guards.delete(session.id);
    this.guards.set(session.id, (mode, changed = mode === session.heldTo) => {
      const allowed = session.handsNow();
      if (session.astray || [this.def.modes?.ask, this.#modeFor(allowed), "plan"].includes(mode)) return;
      if (session.yours?.hands === allowed && session.yours.mode === mode) return;
      if (session.yes?.hands === allowed && session.yes.mode === mode && Date.now() < session.yes.until) {
        session.yes = null;
        session.yours = { mode, hands: allowed };
        return;
      }
      session.astray = mode;
      onStray(mode, changed);
    });
  }

  /** Only an explicit plan choice or the adapter's unscoped, session-wide edit option can change mode. */
  #noteYes(session, params, id) {
    const option = params.options?.find((one) => one.optionId === id);
    session.yes = null;
    const kind = params.toolCall?.kind;
    if (option?.kind !== "allow_always" || !ABOUT_MODES.has(kind)) return;
    const plan = kind === "switch_mode" && PLAN_CHOICES.get(id);
    const allEdits = kind !== "switch_mode" && id === "allow-with-updates" && option.name === ALL_EDITS;
    const mode = plan || (allEdits && this.#modeFor("edit"));
    if (mode && session.modes?.includes(mode)) session.yes = { mode, hands: session.handsNow(), until: Date.now() + YES_COUNTS_MS };
  }

  /**
   * The buttons of a question that are shown to you. "Yes, allow all edits in notes/ during this session" may also
   * let the program ask about nothing in the whole project, and its card does not say so. Where the project asks
   * first, that change would stop the answer (see #watch), so this button is left out. The plain yes stays.
   * The project can be set to "Ask first" while the question is open: `stillOffered` says which buttons hold now.
   */
  #offered(session, params) {
    const kind = params.toolCall?.kind;
    const options = params.options || [];
    if (kind === "switch_mode" || !ABOUT_MODES.has(kind) || !this.def.modes?.edit) return params;
    if (!options.some((one) => one.kind === "allow_once")) return params;
    const stillOffered = () => options.filter((one) => session.handsNow() !== "ask" || one.optionId !== "allow-with-updates" || one.name === ALL_EDITS);
    return { ...params, options: stillOffered(), stillOffered };
  }

  /**
   * A session whose program went over to a looser mode is put back in the project's at once: what its helpers go on
   * doing in it asks again. Until then nothing it says is taken in, and each question gets a no (`session.astray`).
   * One that cannot be put back, or that goes astray again before it was asked anything new, is closed. Its place is
   * kept, and its next answer is held first, like any other.
   */
  async #putBack(roomId, session) {
    try {
      if (session.wasBack) throw new Error("it went over again after it was put back");
      session.wasBack = true;
      await this.#hold(session, session.handsNow);
      session.astray = "";
    } catch (err) {
      this.ctx.log(this.id, `[abracadabra] chat ${roomId} could not be put back in its mode, so its session is closed: ${err.message}\n`);
      if (this.sessions.get(roomId) === session) this.sessions.delete(roomId);
      this.guards.delete(session.id);
      if (this.proc?.alive) this.proc.request("session/close", { sessionId: session.id }, 10_000).catch(() => {});
    }
  }

  /**
   * After its answer its program is in a looser mode than the project allows: it went there by itself, or the project
   * was changed. What it still does is stopped, and the chat says so. Its answer was over: that is not said to be
   * stopped. Whether it was at work by itself is known to the one who is told (`working`).
   */
  #strayedAlone(roomId, session, mode, changed) {
    this.proc.notify("session/cancel", { sessionId: session.id });
    const set = `this project is set to "${this.#handsWords(session)}"`;
    const rest = "Its answer was not cut off by this.";
    const why = (working) => {
      if (working) return changed ? `What ${this.name} was still doing by itself was stopped: ${set} now. ${rest}` : this.#strayed(session, mode, false, " after its answer");
      return `${changed ? `T${set.slice(1)} now, so ${this.name}'s program was put in that mode.` : `${this.name}'s program went over to another mode ("${mode}") by itself after its answer. T${set.slice(1)}, so that was undone.`} ${rest} Anything it was still doing unseen was stopped.`;
    };
    if (this.sessions.get(roomId) === session) this.ctx.ownHeld?.(this, roomId, why);
    session.repair = this.#putBack(roomId, session);
  }

  #handsWords(session) {
    const hands = session.handsNow();
    return HANDS[hands] || hands;
  }

  #strayed(session, mode, changed, when = "") {
    const set = session.reads ? "it was only asked to read" : `this project is set to "${this.#handsWords(session)}"`;
    if (changed) return `${this.name} was stopped: ${set} now, and its program went on in the mode it had before ("${mode}").`;
    return `${this.name} was stopped: its program went over to another mode ("${mode}") by itself${when}, and ${set}.`;
  }

  /** How this program picks a kept session back up: "session/resume" (nothing is played back), "session/load", or "" when it cannot. */
  get #pickUpWith() {
    const can = this.proc?.info?.agentCapabilities || {};
    return can.sessionCapabilities?.resume ? "session/resume" : can.loadSession ? "session/load" : "";
  }

  /** What the program offers for the model in use, in the shape a session reports its settings, for a session that did not say. */
  #knownOptions() {
    const offered = this.offered;
    if (!offered) return [];
    const shaped = (item, category) => ({ id: item.id, category, options: item.list.map((choice) => ({ value: choice.id })) });
    return [...(offered.effort ? [shaped(offered.effort, "thought_level")] : []), ...offered.extras.map((item) => shaped(item, "model_config"))];
  }

  /**
   * Pick a chat back up after the server, or the agent's own program, was started again. The program is asked for
   * the session it kept, in its own way ("resume", or "load" where it has only that). Gives the session, or null
   * when there is nothing to pick up or the program no longer has it: then the agent starts fresh, as before.
   * A program may give a session back with its settings at its own again, so they are put back like in a new one.
   */
  async #pickUp(room, context, tools, handed) {
    const place = this.ctx.places?.get(this.id, room.id);
    if (!place) return null;
    const how = this.#pickUpWith;
    const letGo = (why) => {
      this.ctx.places.drop(this.id, room.id);
      this.ctx.log(this.id, `[abracadabra] chat ${room.id} is not picked back up (${why}): starting fresh there\n`);
      return null;
    };
    if (!how) return letGo("the program cannot pick a session back up");
    if (place.folder !== context.folder) return letGo("the chat's folder changed");
    let back;
    this.inMode.delete(place.session); // what it was in before says nothing about how it comes back
    try {
      back = (await this.proc.request(how, { sessionId: place.session, cwd: context.folder, mcpServers: tools }, 120_000)) || {};
    } catch (err) {
      if (err instanceof AcpError && err.needsSignIn) throw err;
      if (sessionIsGone(err)) return letGo(`the program no longer has that session: ${err.message}`);
      // Anything else (another program holds the session, its settings changed, the service did not answer) says
      // nothing about the session itself. Its place is kept: starting over is yours to choose.
      this.ctx.log(this.id, `[abracadabra] chat ${room.id} could not be picked back up, its place is kept: ${err.message}\n`);
      throw new NotPickedUp(`${this.name} could not pick this chat back up: ${String(err.message).slice(0, 300)}`);
    }
    // What the program says about its models comes with the session, as with a new one. A program that says nothing
    // there is asked for its list once, when there is a pick of yours (a model, an effort, a switch) to put back.
    const told = this.#catalog(back);
    // A resumed thread's last model isn't the default for every other chat.
    if (told.catalog && told.list.some(item => item.id === this.offers?.current)) told.current = this.offers.current;
    if (told.catalog || told.list.length || !this.offers) this.offers = told;
    const picks = this.def.model || this.def.effort || Object.keys(this.def.settings || {}).length;
    if (picks && !Array.isArray(back.configOptions)) {
      if (!this.listed) await this.models();
      await this.learning?.catch(() => {}); // what the model in use offers, so your effort can be put back
    }
    const model = (back.configOptions || []).find((item) => item.category === "model");
    const session = {
      id: place.session,
      seen: Math.min(place.seen, room.messages.length),
      started: true,
      brief: place.brief,
      role: place.role || "",
      parts: place.parts,
      usage: null,
      tools: handed,
      modes: back.modes ? (back.modes.availableModes || []).map((item) => item.id) : null, // null: it did not say
      options: Array.isArray(back.configOptions) ? back.configOptions : this.#knownOptions(),
      effort: "",
      settings: {},
      model: model ? String(model.currentValue ?? "") : String(back.models?.currentModelId ?? ""),
    };
    this.#opensIn(session.id, back);
    // How much it may do without asking is the project's word. A session that came back in another mode is put in
    // the right one now. If its program offers the mode and says that this session cannot take it, the agent starts
    // fresh, where it can be held to it. (A mode that is not offered would not be there in a fresh one either: see
    // #hold.) Any other trouble says nothing about the session, so its place is kept.
    try {
      await this.#hold(session, context.handsNow);
    } catch (err) {
      if (err instanceof HeldBack || (err instanceof AcpError && err.needsSignIn)) throw err;
      if (err instanceof AcpError && REFUSES.has(err.code)) return letGo(`it could not be held to what the project allows: ${err.message}`);
      this.ctx.log(this.id, `[abracadabra] chat ${room.id} could not be held to what the project allows, its place is kept: ${err.message}\n`);
      throw new NotPickedUp(`${this.name} could not pick this chat back up: ${String(err.message).slice(0, 300)}`);
    }
    this.ctx.log(this.id, `[abracadabra] picked chat ${room.id} back up (${how.split("/")[1]})\n`);
    return session;
  }

  /**
   * Parts of the app were switched: the tools an agent is handed in a chat changed with them. A session keeps the
   * ones it began with, so each is closed and picked back up when its agent is asked next, with the new ones and
   * all it knows. A program that cannot do that goes on with what it has (the server refuses what is off anyway).
   */
  toolsChanged() {
    this.toolsVersion++;
    const can = this.proc?.info?.agentCapabilities?.sessionCapabilities || {};
    if (!this.proc?.alive || !can.close || !this.#pickUpWith) return;
    for (const roomId of this.sessions.keys()) this.stale.add(roomId);
  }

  commands = new Map(); // session id -> the commands the program listed for it
  #own = new Map(); // chat id -> the reader of what the program does there by itself, after its answer

  /** The chat whose session this is. */
  #roomOf(sessionId) {
    for (const [roomId, session] of this.sessions) if (session.id === sessionId) return roomId;
    return "";
  }

  /**
   * What the program does in a chat by itself, after its answer: Claude's helpers that work on (Ultracode), and
   * Claude when it carries on once they are done. It is read the way an answer is read, and handed to the server
   * (`ownWork`), which shows it in the chat and posts what it writes. A session of no chat is let be.
   */
  #byItself(sessionId, update) {
    const roomId = this.#roomOf(sessionId);
    if (!roomId || !this.ctx.ownWork) return;
    const now = this.sessions.get(roomId);
    if (now.astray) return; // it was stopped, and is being put back in its mode
    let reader = this.#own.get(roomId);
    if (!reader) {
      // Its chat can be in another project by now. What it does is done in the project it was opened for.
      const tell = (event) => this.ctx.ownWork(this, roomId, event, { project: now.project, folder: now.folder });
      reader = readUpdates({
        wraps: this.program === "grok",
        folder: now.folder || this.ctx.home,
        onText: (text) => tell({ text }),
        onDoing: (doing) => tell({ doing }),
        onStep: (step) => tell({ step }),
        onFile: (file) => tell({ file }),
        onLimit: (info) => this.#limit(info),
        onUsage: (usage) => {
          const session = this.sessions.get(roomId);
          if (session) session.usage = usage;
        },
      });
      this.#own.set(roomId, reader);
    }
    reader.onUpdate(update);
  }

  /** A question with no answer open. A call to the door needs no OK; anything else is the chat's to answer (`ownAsk`). */
  async #askedByItself(sessionId, params) {
    const roomId = this.#roomOf(sessionId);
    if (!roomId || !this.ctx.ownAsk) return null;
    const session = this.sessions.get(roomId);
    if (session.astray) return null;
    const call = params.toolCall || {};
    if (this.#own.get(roomId)?.door(call) || memoryCall(call, this.program === "grok")) return allowOnce(params);
    const id = await this.ctx.ownAsk(this, roomId, this.#offered(session, params), { project: session.project, folder: session.folder });
    if (session.astray || this.sessions.get(roomId) !== session) return null; // stopped, or let go, while you were asked
    this.#noteYes(session, params, id);
    return id;
  }

  /** What it did by itself in a chat is over (posted, or a new answer starts there): the next time is read afresh. */
  ownOver(roomId) {
    this.#own.delete(roomId);
  }

  /** Stop what it does by itself in a chat, the way an answer is stopped. */
  stopByItself(roomId) {
    const session = this.sessions.get(roomId);
    if (session && this.proc?.alive) this.proc.notify("session/cancel", { sessionId: session.id });
  }
  limits = new Map(); // label -> the newest line for that limit (a program like Claude attaches them to answers)
  noStatusAt = 0; // when the program last listed no "status" command: it is not asked again for a while
  reading = null;
  toolsVersion = 0;
  stale = new Set(); // chats whose session holds the tools of parts as they were before a switch

  /** A limit that came with an answer: the plan is known from then on. */
  #limit(info) {
    const line = limitLine(info);
    if (!line) return;
    this.limits.set(line.label, line);
    this.plan = { lines: [...this.limits.values()], at: new Date().toISOString() };
    this.ctx.onChange(this);
  }

  /**
   * What is left of the plan, asked of the program itself. Only a program that lists a command "status" is asked,
   * in a session of its own: it answers by itself, so nothing reaches its model and no usage is spent.
   * What was read is kept for a while. Gives the plan, or null when the program cannot say.
   */
  async readPlan() {
    // Only a program known to answer "/status" by itself is asked. Any other program might pass those words on
    // to its model, and that would spend usage.
    if (!STATUS_BY_ITSELF.has(this.program)) return this.plan || null;
    if (Date.now() - this.noStatusAt < NO_STATUS_MS || this.status !== "ready") return this.plan || null;
    if (this.plan && Date.now() - new Date(this.plan.at).getTime() < PLAN_FRESH_MS) return this.plan;
    this.reading ||= (async () => {
      await this.#ready();
      const opened = await this.proc.request("session/new", { cwd: this.ctx.home, mcpServers: [] }, 120_000);
      try {
        for (let tries = 0; tries < 30 && !this.commands.has(opened.sessionId); tries++) await wait(50);
        if (!this.commands.get(opened.sessionId)?.has("status")) {
          this.noStatusAt = Date.now(); // a busy program can be late with its list: it is looked at again later
          return this.plan || null;
        }
        let text = "";
        await this.proc.prompt(opened.sessionId, "/status", {
          onUpdate: (update) => {
            if (update.sessionUpdate === "agent_message_chunk" && update.content?.type === "text") text += update.content.text;
          },
        });
        const lines = planLines(text);
        if (lines.length) {
          this.plan = { lines, at: new Date().toISOString() };
          this.ctx.onChange(this);
        }
        return this.plan || null;
      } finally {
        this.commands.delete(opened.sessionId);
        if (this.proc.info?.agentCapabilities?.sessionCapabilities?.close) this.proc.request("session/close", { sessionId: opened.sessionId }, 10_000).catch(() => {});
      }
    })()
      .catch(() => this.plan || null)
      .finally(() => (this.reading = null));
    return this.reading;
  }

  // A helper in a moved chat still works under the original project's policy.
  projectChanged(project) {
    for (const [roomId, session] of this.sessions) if (session.project === project) this.yesIsOver(roomId);
  }

  /** The project's setting was changed: what you said "always" to in this chat before that counts no more (see #hold). */
  yesIsOver(roomId) {
    const session = this.sessions.get(roomId);
    if (!session) return;
    session.yours = session.yes = null;
    // Active turns retain their original policy until the answer ends. Helpers have no such grace period.
    const mode = this.inMode.get(session.id);
    if (!session.answering && mode) this.guards.get(session.id)?.(mode, true);
  }

  forget(roomId) {
    this.sessions.delete(roomId);
    this.ctx.places?.drop(this.id, roomId); // fresh means fresh, also after a restart
  }

  async turn({ room, context, prompts, onText, onStep, onDoing, onModel = () => {}, onFile = () => {}, askPermission, onHeld = () => handle.cancel(), handle, options = {} }) {
    let wentTo = ""; // the mode its program went over to by itself, when that allows more than the project does
    let stayed = false; // it did not go there: it was in that mode before, and the project allows less now
    let kept = null; // the session of this chat, once it is there (a worker's is its own, and is closed after its answer)
    // A Swarm's worker that may only read (`options.reads`) asks first, whatever the project allows.
    const reads = Boolean(options?.reads);
    const handsNow = reads ? () => "ask" : context.handsNow;
    const strayed = () => new HeldBack(this.#strayed({ handsNow, reads }, wentTo, stayed));
    let ephemeralSessionId = "";
    try {
      await this.#ready();
      const ephemeral = Boolean(options?.ephemeral);
      // A chat can be moved to another project (or its project to another folder) while its session was still being
      // opened. That session works for the project from before: it is let go, whatever this project allows.
      if (!ephemeral && this.sessions.get(room.id)?.repair) await this.sessions.get(room.id).repair;
      const old = ephemeral ? null : this.sessions.get(room.id);
      if (!ephemeral && (this.stale.delete(room.id) || (old && (old.folder !== context.folder || old.project !== context.project)))) {
        this.sessions.delete(room.id);
        if (old) await this.proc.request("session/close", { sessionId: old.id }, 10_000).catch(() => {});
      }
      let session = ephemeral ? null : this.sessions.get(room.id);
      // The tools this agent is handed: the door to the shared memory, and your own from "mcpServers" in the config.
      // A worker of a Swarm gets a door of its own: `options.worker` names the hand-off it works on.
      const toolsVersion = this.toolsVersion;
      const tools = session ? [] : [...(this.def.mcpServers || []), ...(this.ctx.tools?.(this, room, options?.worker || "", context) || [])];
      const handed = tools.map((tool) => tool.name); // what this chat's session was handed, by name
      // No session for this chat right now: the server, or the program, was started again. Its place may be kept.
      if (!session && !ephemeral) {
        session = await this.#pickUp(room, context, tools, handed);
        if (session) this.sessions.set(room.id, session);
      }
      if (!session) {
        const created = await this.#newSession({ cwd: context.folder, mcpServers: tools });
        const label = this.modelLabel;
        this.offers = this.#catalog(created);
        const selected = this.offers.selected ?? this.offers.current;
        // A new session is as the program starts it: what it offers for its own model is learned here too, when not known yet.
        const known = this.settingsBy.has(selected);
        if (!known) this.settingsBy.set(selected, settingsOf(created.configOptions));
        if (this.modelLabel !== label || !known) this.ctx.onChange(this); // the page learns which model this agent is on
        session = { id: created.sessionId, seen: 0, started: false, brief: "", role: "", usage: null, tools: handed, modes: (created.modes?.availableModes || []).map((mode) => mode.id), options: created.configOptions || [], effort: "", settings: {}, model: selected };
        this.#opensIn(session.id, created);
        if (ephemeral) ephemeralSessionId = created.sessionId;
        else this.sessions.set(room.id, session);
      }
      if (!ephemeral && toolsVersion !== this.toolsVersion && this.#pickUpWith && this.proc.info?.agentCapabilities?.sessionCapabilities?.close) this.stale.add(room.id);
      session.answering = true;
      session.folder = context.folder; // where what it does by itself after this answer works too
      session.project = context.project; // and whose rule it goes by
      session.handsNow = handsNow;
      session.reads = reads;
      if (!ephemeral) kept = session;
      this.guards.delete(session.id); // it is this answer's from here on: see #hold below, and #watch
      // A chat's own pick first ("auto": the program's own model, even when the agent has a saved one), then the agent's
      // saved one. A chat whose pick was cleared goes back to the saved one, or to the program's own model and level:
      // its session still holds the old pick otherwise.
      const own = options?.model === "auto" ? this.offers.current : options?.model;
      const preferred = this.offers.catalog ? this.modelNow : this.def.model;
      const rawModel = String(own || preferred || (session.chatModel ? this.offers.current : "") || "").trim();
      const matchedModel = rawModel
        ? this.offers.list.find((item) => item.id === rawModel) ||
          this.offers.list.find((item) => item.id.toLowerCase() === rawModel.toLowerCase() || item.name.toLowerCase() === rawModel.toLowerCase()) ||
          (!this.offers.catalog && this.offers.list.find((item) => item.id.toLowerCase().includes(rawModel.toLowerCase()) || item.name.toLowerCase().includes(rawModel.toLowerCase())))
        : null;
      const model = matchedModel?.id || "";
      if (this.offers.catalog && !this.offers.list.length) throw new Error("Codex has no available models. Refresh the model list or check your sign-in.");
      if (this.offers.catalog && !model) throw new CodexModelUnavailable(rawModel || session.model || "the selected model");
      if (model && session.model !== model) {
        if (this.offers.via === "option") {
          const changed = await this.proc.request("session/set_config_option", { sessionId: session.id, configId: this.offers.optionId, value: model }, 30_000);
          if (this.offers.catalog && changed.configOptions?.find(item => item.category === "model")?.currentValue !== model) {
            throw new CodexModelUnavailable(model);
          }
          if (Array.isArray(changed.configOptions)) session.options = changed.configOptions; // another model can have other effort levels
          this.#heardMode(session.id, changed);
        } else {
          this.#heardMode(session.id, await this.proc.request("session/set_model", { sessionId: session.id, modelId: model }, 30_000));
        }
        session.model = model;
        session.effort = ""; // the program starts another model at its own effort, so yours is set again below
        session.settings = {}; // and its other switches too
      }
      // Effort: per-turn Swarm override or chat pick or agent's own, matched against this model's offered levels.
      const startsAt = this.settingsBy.get(session.model)?.effort?.current || "";
      const rawEffort = String(options?.effort || this.def.effort || (session.chatEffort ? startsAt : "") || "").trim().toLowerCase();
      if (rawEffort && session.effort !== rawEffort) {
        const option = session.options.find((item) => item.category === "thought_level");
        const allowed = (option?.options || []).map((item) => String(item.value ?? item.id));
        // Only what was really set is noted as set: a level that is not on offer now can be on offer later. Until then
        // the page shows the level this model starts at. So a pick from before does not stay behind in the session.
        const level = allowed.find((v) => v.toLowerCase() === rawEffort) || (session.effort ? allowed.find((v) => v === startsAt) : "");
        if (option && level && session.effort !== level.toLowerCase()) {
          const changed = await this.proc.request("session/set_config_option", { sessionId: session.id, configId: option.id, value: level }, 30_000);
          if (Array.isArray(changed?.configOptions)) session.options = changed.configOptions;
          this.#heardMode(session.id, changed);
          session.effort = level.toLowerCase();
        }
      }
      if (!ephemeral) {
        session.chatModel = Boolean(options?.model);
        session.chatEffort = Boolean(options?.effort);
      }
      // The program's other switches (Claude's "ultracode" and "fast", Codex's "fast-mode"), through the program's own
      // setting: this chat's pick first, then the agent's own. A chat whose pick was cleared goes back to the agent's own,
      // or to where the program starts the switch: its session still holds the old value otherwise.
      const chatSettings = options?.settings || {};
      const starts = this.settingsBy.get(session.model)?.extras || this.settingsBy.get(this.offers.current)?.extras || [];
      const switches = new Set([...Object.keys(this.def.settings || {}), ...Object.keys(chatSettings), ...(session.chatSettings || [])]);
      for (const id of switches) {
        const value = chatSettings[id] || this.def.settings?.[id] || (session.chatSettings?.includes(id) ? starts.find((item) => item.id === id)?.current : "") || "";
        if (!value || session.settings[id] === value) continue;
        const option = session.options.find((item) => item.id === id && SWITCH_GROUPS.has(item.category));
        const offered = sameSwitch(value, (option?.options || []).map((item) => String(item.value ?? item.id)));
        if (!option || !offered) continue; // not on offer for this model: nothing was set, and nothing is noted as set
        const changed = await this.proc.request("session/set_config_option", { sessionId: session.id, configId: id, value: offered }, 30_000);
        if (Array.isArray(changed?.configOptions)) session.options = changed.configOptions;
        this.#heardMode(session.id, changed);
        session.settings[id] = value;
      }
      if (!ephemeral) session.chatSettings = Object.keys(chatSettings);
      // The page shows which model writes an answer from its first second on, not only when it is done.
      const writer = this.offers.list.find((item) => item.id === session.model)?.name || "";
      onModel(writer);
      // How much may it do without asking? The project decides ("ask" or "edit"), and the agent's own mode carries it
      // out. "modes" in the config maps one to the other. This is the last thing before the words go out: from here on
      // nothing is waited for, so neither you nor the program can have changed it in between.
      await this.#hold(session, handsNow);
      if (handle.cancelled) return { text: "", stopReason: "cancelled" }; // stopped while it was starting
      const upto = room.messages.length;
      const can = { pictures: this.sees };
      // The role this prompt tells, read in the same moment the prompt makers read room.lead; it is what is kept.
      const role = room.lead === this.id ? "lead" : "";
      const { text, pictures } = session.started ? prompts.next(room.messages.slice(session.seen), session.brief !== context.stamp, can, session.role, session.parts) : prompts.first(can);
      const proc = this.proc;
      handle.cancel = () => proc.notify("session/cancel", { sessionId: session.id });
      handle.kill = () => proc.stop();
      Object.assign(session, { heldTo: this.inMode.get(session.id), astray: "", wasBack: false, yes: null });
      this.#watch(session, (mode, changed) => {
        wentTo = mode;
        stayed = changed;
        onHeld(); // the server says no to what it still asks, and ends a program that does not listen
      });
      const answerFor = async (params) => {
        // Others may be at work in the same files. (A command it wants to run goes by the project's own rule.)
        if (reads && reader.notForReaders(params.toolCall || {})) return refuseOnce(params);
        const id = await askPermission(this.#offered(session, params));
        if (wentTo) return null;
        this.#noteYes(session, params, id);
        return id;
      };

      const reader = readUpdates({ wraps: this.program === "grok", folder: context.folder, onText, onDoing, onStep, onFile, onLimit: (info) => this.#limit(info), onUsage: (usage) => (session.usage = usage) });
      const result = await proc.prompt(session.id, text, {
        // Looking in the shared memory needs no OK from you: you chose what is in it. The Studio's tools need none
        // either: through them an agent only looks and asks, and what it asks for waits for your yes on a card
        // of its own. Everything else asks as before.
        // An answer that was stopped for its mode is over: every question gets a no, and no word is added to it. The
        // steps it still took are listed with it, so you see what it did.
        onPermission: (params) => (wentTo ? null : reader.door(params.toolCall || {}) ? allowOnce(params) : answerFor(params)),
        onUpdate: (update) => (wentTo && !/^tool_call/.test(update.sessionUpdate || "") ? undefined : reader.onUpdate(update)),
      }, pictures);
      if (this.program === "codex") {
        const id = rejectedCodexModel(reader.whole());
        if (id && id === session.model) {
          throw this.#rejectModel(id);
        }
      }
      if (reader.whole().trim()) {
        this.answered = true; // that is all there was to know, also at its next check
        if (this.checked !== "yes") {
          this.checked = "yes";
          this.ctx.onChange(this);
        }
      }
      session.seen = upto;
      session.started = true;
      session.brief = context.stamp;
      session.role = role;
      session.parts = context.parts;
      // Its place in this chat is kept, so it can pick the chat back up after a restart. Only for a program that can.
      const sameProject = !context.doorScope || (room.project === context.doorScope[0] && (room.doorVersion || "") === context.doorScope[1]);
      if (!ephemeralSessionId && this.#pickUpWith && this.sessions.get(room.id) === session && sameProject) this.ctx.places?.set(this.id, room.id, { session: session.id, seen: session.seen, brief: session.brief, role: session.role, ...(session.parts ? { parts: session.parts } : {}), folder: context.folder });
      if (wentTo) throw strayed();
      return { text: reader.whole() || reader.said(), stopReason: result.stopReason, model: writer };
    } catch (err) {
      if (wentTo) throw strayed(); // also when its program had to be ended, or gave up
      if (this.program === "codex" && err instanceof AcpError) {
        const id = [err.data, err.data?.details, err.data?.message, err.message].map(rejectedCodexModel).find(Boolean);
        if (id) throw this.#rejectModel(id);
      }
      if (err instanceof AcpError && err.needsSignIn) {
        this.checked = "no";
        this.answered = false;
        this.set("sign-in", `${this.name} is not signed in.`);
        throw new SignInNeeded(this.detail);
      }
      throw err;
    } finally {
      if (wentTo && kept) await this.#putBack(room.id, kept);
      if (kept) kept.answering = false;
      if (kept && !kept.astray && this.sessions.get(room.id) === kept) {
        this.#watch(kept, (mode, changed) => this.#strayedAlone(room.id, kept, mode, changed));
        const mode = this.inMode.get(kept.id);
        if (mode) this.guards.get(kept.id)?.(mode, true);
      }
      if (ephemeralSessionId) for (const known of [this.inMode, this.guards]) known.delete(ephemeralSessionId);
      if (ephemeralSessionId && this.proc?.alive && this.proc.info?.agentCapabilities?.sessionCapabilities?.close) {
        this.proc.request("session/close", { sessionId: ephemeralSessionId }, 10_000).catch(() => {});
      }
    }
  }

  shutdown() {
    this.stopping = true; // its program is ended on purpose: that says nothing about how it was set up
    this.proc?.stop();
  }
}

/** Hide the model's private thinking if it leaks into the reply. */
const visible = (text) => text.replace(/<think>[\s\S]*?(<\/think>|$)/g, "").trimStart();

class ChatMember extends Member {
  kept = { key: "", at: 0 };
  refused = "";
  hasKey = false;
  cachedModels = [];
  fallbackModel = "";

  async #readKey({ fresh = false } = {}) {
    if (this.def.apiKeyEnv && process.env[this.def.apiKeyEnv]) return String(process.env[this.def.apiKeyEnv]).trim();
    if (!this.def.apiKeyItem || keychainOff()) return "";
    if (!fresh && this.kept.key && this.kept.key !== this.refused && Date.now() - this.kept.at < 60_000) return this.kept.key;
    const key = await readKey(this.def.apiKeyItem);
    this.kept = { key, at: Date.now() };
    return key;
  }

  async #headers({ key, fresh = false } = {}) {
    const token = key !== undefined ? key : await this.#readKey({ fresh });
    return { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  }

  #parseModels(payload) {
    return (payload?.data || [])
      .map((item) => {
        const id = String(item?.id || "").trim();
        if (!id) return null;
        const name = typeof item?.name === "string" && item.name.trim() ? item.name.trim() : id;
        const about = typeof item?.description === "string" ? item.description.trim() : "";
        return { id, name, about };
      })
      .filter(Boolean);
  }

  #filterModels(liveList) {
    if (!Array.isArray(this.def.models) || !this.def.models.length) return liveList;
    const byId = new Map(liveList.map((m) => [m.id, m]));
    const wanted = [];
    for (const raw of this.def.models) {
      const id = String(typeof raw === "string" ? raw : raw?.id || "").trim();
      if (!id) continue;
      const live = byId.get(id);
      if (!live) continue;
      const label = typeof raw === "object" && typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim() : "";
      wanted.push({ id, name: label || live.name || id, about: live.about || "" });
    }
    return wanted.length ? wanted : liveList;
  }

  // The model in the config is the one in use, even when its server does not list it: a server's list can leave
  // out a name it still answers to. Only an agent whose config names the models it offers ("models") moves to the
  // first of those when its own is not one of them.
  #activeModelId() {
    const curated = Array.isArray(this.def.models) && this.def.models.length > 0;
    const offered = !curated || !this.cachedModels.length || this.cachedModels.some((m) => m.id === this.def.model);
    return this.def.model && offered ? this.def.model : this.fallbackModel || this.def.model || "";
  }

  #nameFor(id) {
    if (!id) return "";
    const cached = this.cachedModels.find((m) => m.id === id);
    if (cached?.name) return cached.name;
    if (Array.isArray(this.def.models)) {
      const configured = this.def.models.find((raw) => (typeof raw === "object" ? raw?.id === id : raw === id));
      if (configured && typeof configured === "object" && typeof configured.name === "string" && configured.name.trim()) {
        return configured.name.trim();
      }
    }
    return id;
  }

  #applyModels(rawList) {
    const list = this.#filterModels(rawList);
    this.cachedModels = list;
    const ids = list.map((m) => m.id);
    if (ids.length && (!this.def.model || !ids.includes(this.def.model))) {
      this.fallbackModel = ids[0];
    } else {
      this.fallbackModel = "";
    }
  }

  async check() {
    const key = await this.#readKey({ fresh: true });
    this.hasKey = Boolean(key);
    if (this.def.apiKeyItem && !key) {
      this.set("sign-in", `Paste your ${this.name} API key to connect.`);
      return;
    }
    try {
      const res = await fetch(`${this.def.baseUrl}/models`, { headers: await this.#headers({ key }), signal: AbortSignal.timeout(6000) });
      if (this.def.apiKeyItem && res.status === 401) {
        this.refused = key;
        this.set("sign-in", `${this.name} did not accept this key. Check it and paste a fresh one.`);
        return;
      }
      if (!res.ok) return this.set("off", `The model server at ${this.def.baseUrl} answered ${res.status}.`);
      const list = this.#parseModels(await res.json().catch(() => ({})));
      this.#applyModels(list);
      this.refused = "";
      // A server that answers but holds no model cannot answer anyone (Ollama with nothing pulled yet says
      // so with an empty list). One whose model the config names is trusted to have it, list or no list.
      const named = Boolean(this.def.model) || (Array.isArray(this.def.models) && this.def.models.length > 0);
      if (!this.cachedModels.length && !named) {
        return this.set("off", `The model server at ${this.def.baseUrl} is running but has no model yet. Add one there (with Ollama: "ollama pull" and a model's name), then check again.`);
      }
      this.set("ready");
    } catch {
      this.set("off", `No model server is answering at ${this.def.baseUrl}.`);
    }
  }

  get modelLabel() {
    return this.#nameFor(this.#activeModelId());
  }

  get knownModels() {
    if (this.cachedModels.length) return this.cachedModels;
    return this.def.model ? [{ id: this.def.model, name: this.#nameFor(this.def.model), about: "" }] : [];
  }

  /** A chat model server lists the models it has, read from it every time. The one in the config is the one in use. */
  async models() {
    const key = await this.#readKey();
    if (this.def.apiKeyItem && !key) throw failure(400, `Paste your ${this.name} API key first.`);
    const res = await fetch(`${this.def.baseUrl}/models`, { headers: await this.#headers({ key }), signal: AbortSignal.timeout(6000) });
    if (this.def.apiKeyItem && res.status === 401) {
      this.refused = key;
      this.set("sign-in", `${this.name} did not accept this key. Check it and paste a fresh one.`);
      throw failure(401, `${this.name} did not accept this key. Check it and paste a fresh one.`);
    }
    if (!res.ok) throw new Error(`The model server at ${this.def.baseUrl} answered ${res.status}.`);
    const list = this.#parseModels(await res.json());
    this.#applyModels(list);
    return { current: this.#activeModelId() || this.cachedModels[0]?.id || "", list: this.cachedModels };
  }

  async saveKey(given) {
    if (!this.def.apiKeyItem) throw failure(400, `${this.name} does not use a saved API key.`);
    const key = String(given ?? "").trim();
    if (!key) throw failure(400, "Paste your key first.");
    if (!looksLikeKey(key)) throw failure(400, `That does not look like a key for ${this.name}. Copy it again and paste it whole.`);
    if (keychainOff()) throw failure(400, "This Mac's Keychain is switched off for this app, so the key cannot be kept.");
    let checked = false;
    let list = null;
    try {
      const res = await fetch(`${this.def.baseUrl}/models`, { headers: await this.#headers({ key }), signal: AbortSignal.timeout(6000) });
      if (res.status === 401) throw failure(401, `${this.name} did not accept this key. Check it and try again.`);
      if (res.ok) {
        list = this.#parseModels(await res.json().catch(() => ({})));
        checked = true;
      }
    } catch (err) {
      if (err?.status === 401) throw err;
    }
    if (!(await writeKey(this.def.apiKeyItem, key))) throw failure(500, "The Mac's Keychain did not keep the key. Try again.");
    this.kept = { key, at: Date.now() };
    this.refused = "";
    this.hasKey = true;
    if (checked) {
      this.#applyModels(list);
      this.set("ready");
    } else {
      await this.check();
    }
    return { checked, agent: this.view() };
  }

  async forgetKey() {
    if (!this.def.apiKeyItem) throw failure(400, `${this.name} does not use a saved API key.`);
    await removeKey(this.def.apiKeyItem);
    this.kept = { key: "", at: 0 };
    this.refused = "";
    this.cachedModels = [];
    this.fallbackModel = "";
    await this.check();
    return this.view();
  }

  async turn({ prompts, onText, onDoing, onModel = () => {}, handle, options = {} }) {
    if (this.status !== "ready") await this.check();
    if (this.status === "sign-in") throw new SignInNeeded(this.detail);
    if (this.status !== "ready") throw new Error(this.detail);
    const controller = new AbortController();
    handle.cancel = () => controller.abort();
    handle.kill = handle.cancel;
    const key = await this.#readKey();
    const headers = await this.#headers({ key });
    const picked = options?.model === "auto" ? "" : String(options?.model || "").trim();
    const allowedPick = picked && (!this.cachedModels.length || this.cachedModels.some((m) => m.id === picked)) ? picked : "";
    const model = String(allowedPick || this.#activeModelId() || this.cachedModels[0]?.id || "").trim(); // per-turn override (if offered) or configured model
    const writer = this.#nameFor(model);
    onModel(writer);
    onDoing("thinking");
    const res = await fetch(`${this.def.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model, messages: prompts.chat({ pictures: this.sees }), stream: true, ...(this.def.body || {}) }),
      signal: controller.signal,
    });
    if (this.def.apiKeyItem && res.status === 401) {
      this.refused = key;
      this.set("sign-in", `${this.name} did not accept this key. Check it and paste a fresh one.`);
      throw new SignInNeeded(this.detail);
    }
    if (!res.ok) {
      const raw = await res.text().catch(() => "");
      let msg = raw;
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed?.error?.message === "string" && parsed.error.message.trim()) msg = parsed.error.message.trim();
      } catch {
        // plain text error body
      }
      throw new Error(`${this.name} answered ${res.status}: ${String(msg).slice(0, 400)}`);
    }

    let reply = "";
    let buffer = "";
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let json;
        try {
          json = JSON.parse(data);
        } catch {
          continue;
        }
        const delta = json.choices?.[0]?.delta || {};
        if (delta.content) {
          reply += delta.content;
          onDoing("writing");
          onText(visible(reply));
        }
      }
    }
    return { text: visible(reply), stopReason: "end_turn", model: writer };
  }
}

export function createMembers(config, ctx) {
  const members = new Map();
  for (const def of config.agents || []) {
    if (!def?.id || members.has(def.id)) continue;
    members.set(def.id, def.kind === "openai" ? new ChatMember(def, ctx) : new AcpMember(def, ctx));
  }
  return members;
}

/** The folders where agent programs are looked up, for scripts started outside this server. */
export const agentPath = () => cleanEnv().PATH;
