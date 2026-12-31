// A free stand-in for an agent program, for the checks. It speaks the Agent Client
// Protocol, writes down what it is sent, and answers with one short line.
//   FAKE_AGENT_LOG     file that gets one JSON line per prompt, and one per setting that is changed
//   FAKE_AGENT_IMAGE   "1": it says it can take pictures
//   FAKE_AGENT_MODELS  "option": it offers models as a setting called "model" (like Claude, Codex, Grok)
//                      "own": it offers models as a list of its own (like Hermes)
//                      anything else: it offers no models
//   FAKE_AGENT_MODEL_LIST    with "option": its own models in place of Big 2 and Small 1, as "id=Name" parts with commas
//                      between them (for a picture, or a check, with the names and the number of a real program's
//                      models). A session starts on the first.
//   FAKE_AGENT_MODELS_LATER  with "own": one more model, offered from the second session on
//                      (the way a real program gets a new model while this app runs)
//   FAKE_AGENT_LEVELS  with "option": the effort levels it offers, in its own order, as "value:Name:What it says about it"
//                      parts with commas between them (the name and the words may be left out). The real programs
//                      differ: Codex goes up to "ultra", Claude has "default" and "max", Grok lists the highest first.
//                      Without it: low, medium, high, with no names.
//   FAKE_AGENT_LEVELS_SMALL  the levels of its model "small", when they differ; "none": that model has no effort to set
//   FAKE_AGENT_STARTS_AT     the effort a new session starts at, and another model too ("high" without it)
//   FAKE_AGENT_SWITCH  one more setting of its own, the way Claude has "ultracode" and Codex has "fast-mode": JSON of
//                      { id, name, description, now, options: [{ value, name, description }], category }. `category`
//                      is the group it is in: "model_config" without it (Claude's Fast is in "speed" since its adapter 0.109)
//   FAKE_AGENT_KEEPS   like the real programs, it keeps its sessions in a file (next to its log) and can pick one back
//                      up after it was started again. "resume": it says it can resume a session (nothing is played back).
//                      "load": it can only load one, and plays the whole conversation back to the other side first.
//                      "resume-bare": it resumes, but says nothing about the session's settings when it gives it back.
//                      A session that is picked up has its settings (model, effort, mode) at the program's own again.
//                      Without it: it can do neither. Delete the file and it has lost its sessions.
//   FAKE_AGENT_MODES   "1": it has two permission modes, "auto" (where a session starts) and "careful"
//   FAKE_AGENT_ONLINE  "1": it says it can take connectors that are online (MCP over http), not only ones that run on this Mac
//   FAKE_AGENT_STATUS  "1": like Codex, it lists a command "status" and answers "/status" by itself, without its
//                      model, with what is left of its plan. That is written down as { status: true }, not as a prompt.
//   FAKE_AGENT_LIMIT   like Claude: JSON of the limit it attaches to what it sends during an answer
//   FAKE_AGENT_USAGE   "USED/SIZE": during an answer it says how full its memory is
//   FAKE_AGENT_WAIT_MS it takes this long to answer, so a check can look at it while it works
//   FAKE_AGENT_TICKS   "N:MS": before it answers it shows a sign of life N times, MS apart (a thought), the way a
//                      program that is busy with a long job keeps reporting
//   FAKE_AGENT_SAYS    what it answers, in place of its one fixed line (for pictures of a chat with real-length answers)
//   FAKE_AGENT_ASKS    "named": it asks for an OK before it uses a tool, and names the tool in the question (like Claude)
//                      "bare": it asks too, but the question only points at the step it announced before (like Codex)
//   FAKE_AGENT_STYLE   how it reports a call to the shared memory, the way one of the real programs does:
//                      "late": the step comes first with its name, what it looks for follows in a second notice (Claude)
//                      "wrapped": the step is called "use_tool" at first, with the real tool and its input inside (Grok)
//                      "silent": one notice, and never a word that the step is finished (Hermes)
//                      "readable": as Claude's adapter does it since its 0.109 (seen with 0.114.0, 4 Dec 2026): the step
//                      is called "shared-memory: search", and the tool's own name ("mcp__shared-memory__search") rides
//                      along in _meta.claudeCode.toolName, in the step and in its question for an OK
//                      "prefixed": as the real Antigravity was seen to do it (agy 1.5.14, 21 Nov 2026). The tool is
//                      "mcp_shared-memory_search" and the step is "Run mcp_shared-memory_search"; from the second chat
//                      that is open in the same program on, eight letters and digits of its own sit in the name
//                      ("mcp_shared-memory_6dca9ded_search"). What the tool was given carries one more line
//                      ("toolSummary"). It asks for an OK before every tool of a tool server and before every
//                      command ("Allow" / "Deny"), and a command comes as "CommandLine".
//                      anything else: one notice with everything, then one that it is finished
//
// It also uses tools it is handed (MCP servers), when the newest message tells it to:
//   look up: WORDS            calls "search" of the shared memory and answers with what comes back
//   read note: ID             calls "read"
//   remember: TITLE | TEXT    calls "save" (a third part, after another |, is the kind of note)
//   studio models: KIND       calls "studio_models" (a second part, after |, are words to find a model by)
//   studio model: SOURCE | ID calls "studio_model"
//   studio make: KIND | WORDS calls "studio_make" (a third part, after another |, is the model's id)
//   studio status: REQUEST    calls "studio_status"
//   run: COMMAND              pretends to run a command (it asks for an OK first when it is set to ask)
//   make files: DIR | N | MS  one command step that names DIR, writes N files into it over MS (never reported as files)
//   run slowly: COMMAND | MS  one command step that takes MS
//   carry on: WORDS           answers "Helpers are on it.", then works on by itself after its answer, the way Claude
//                             does with Ultracode on: a helper's command asks for an OK, then a step and WORDS
//   stop yourself             answers, and then the program ends, the way a program that crashed or was stopped is gone
//   make page: NAME           writes artifacts/NAME.html into the folder it works in (a small page whose script tells
//                             the window around it what it could reach) and reports that as a file it edited
//   make picture: NAME        writes artifacts/NAME.png the same way
//   make video: NAME          writes artifacts/NAME.mp4 the same way (a real, tiny video)
//   make sound: NAME          writes artifacts/NAME.wav the same way (a real, tiny sound)
import readline from "node:readline";
import fs from "node:fs";
import { TINY_VIDEO, TINY_SOUND } from "./media.mjs";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";

const send = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
const note = (line) => process.env.FAKE_AGENT_LOG && fs.appendFileSync(process.env.FAKE_AGENT_LOG, `${JSON.stringify(line)}\n`);
const sees = process.env.FAKE_AGENT_IMAGE === "1";
const offers = process.env.FAKE_AGENT_MODELS || "";
const wait = Number(process.env.FAKE_AGENT_WAIT_MS) || 0;
const asks = process.env.FAKE_AGENT_ASKS || "";
const style = process.env.FAKE_AGENT_STYLE || "";
const sessions = new Map(); // session id -> { model, effort, tools }
let doors = 0; // how many sessions of this program were handed the shared memory so far
/** "prefixed": the letters and digits Antigravity puts in a tool's name from the second chat with the same tool server on. */
const marked = (sessionId, tools) => (tools.some((tool) => tool.name === "shared-memory") && doors++ ? `${createHash("sha1").update(sessionId).digest("hex").slice(0, 8)}_` : "");
const KEEPS = process.env.FAKE_AGENT_KEEPS || "";
const MODES = process.env.FAKE_AGENT_MODES === "1";
// The sessions it keeps across its own restarts: session id -> { said: [what it was sent, in order] }.
const keptFile = process.env.FAKE_AGENT_LOG ? `${process.env.FAKE_AGENT_LOG}.sessions.json` : "";
const keptRead = () => (KEEPS && keptFile && fs.existsSync(keptFile) ? JSON.parse(fs.readFileSync(keptFile, "utf8")) : {});
const keptWrite = (all) => KEEPS && keptFile && fs.writeFileSync(keptFile, JSON.stringify(all));
const modesOf = (session) => ({ currentModeId: session.mode, availableModes: [{ id: "auto", name: "Auto" }, { id: "careful", name: "Careful" }] });
const waiting = new Map(); // id of a question this program asked -> what to do with the answer
let nextQuestion = 1000;

/** Ask the other side something (an OK for a tool) and wait for its answer. */
const ask = (method, params) =>
  new Promise((resolve) => {
    const id = nextQuestion++;
    waiting.set(id, resolve);
    send({ jsonrpc: "2.0", id, method, params });
  });

/** A tool server this program was handed (MCP, over the server's stdin and stdout). Started on first use. */
function toolServer(spec) {
  const env = { ...process.env };
  for (const { name, value } of spec.env || []) env[name] = value;
  const child = spawn(spec.command, spec.args || [], { env, stdio: ["pipe", "pipe", "inherit"] });
  const pending = new Map();
  let nextId = 1;
  readline.createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  });
  const call = (method, params) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  const ready = call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "fake-agent", version: "1" } }).then(() => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`));
  return { use: async (name, args) => (await ready, call("tools/call", { name, arguments: args })), stop: () => child.kill() };
}
process.on("exit", () => {
  for (const session of sessions.values()) session.memory?.stop();
});

/** What the newest message tells this stand-in to do with a tool, if anything. */
function errand(text) {
  const last = (pattern) => [...text.matchAll(pattern)].at(-1);
  const lookUp = last(/look up: ([^\n"]+)/g);
  const readNote = last(/read note: ([^\n"]+)/g);
  const remember = last(/remember: ([^\n"]+)/g);
  const run = last(/run: ([^\n"]+)/g);
  const parts = (found) => found[1].split("|").map((part) => part.trim());
  const studioModels = last(/studio models: ([^\n"]+)/g);
  const studioModel = last(/studio model: ([^\n"]+)/g);
  const studioMake = last(/studio make: ([^\n"]+)/g);
  const studioStatus = last(/studio status: ([^\n"]+)/g);
  const studio = [
    studioModels && { at: studioModels.index, tool: "studio_models", args: { kind: parts(studioModels)[0], ...(parts(studioModels)[1] ? { find: parts(studioModels)[1] } : {}) } },
    studioModel && { at: studioModel.index, tool: "studio_model", args: { source: parts(studioModel)[0], id: parts(studioModel)[1] } },
    studioMake && { at: studioMake.index, tool: "studio_make", args: { kind: parts(studioMake)[0], prompt: parts(studioMake)[1] || "", ...(parts(studioMake)[2] ? { model: parts(studioMake)[2] } : {}) } },
    studioStatus && { at: studioStatus.index, tool: "studio_status", args: { request: parts(studioStatus)[0] } },
  ];
  const page = last(/make page: ([^\n"]+)/g);
  const picture = last(/make picture: ([^\n"]+)/g);
  const video = last(/make video: ([^\n"]+)/g);
  const sound = last(/make sound: ([^\n"]+)/g);
  const made = [page && { at: page.index, make: "page", name: page[1].trim() }, picture && { at: picture.index, make: "picture", name: picture[1].trim() }, video && { at: video.index, make: "video", name: video[1].trim() }, sound && { at: sound.index, make: "sound", name: sound[1].trim() }].filter(Boolean).sort((a, b) => b.at - a.at)[0];
  const all = [lookUp && { at: lookUp.index, tool: "search", args: { query: lookUp[1].trim() } }, readNote && { at: readNote.index, tool: "read", args: { id: readNote[1].trim() } }, remember && { at: remember.index, tool: "save", args: Object.fromEntries(remember[1].split("|").map((part, i) => [["title", "text", "kind"][i], part.trim()])) }, run && { at: run.index, command: run[1].trim() }, ...studio].filter(Boolean);
  const tool = all.sort((a, b) => b.at - a.at)[0] || null;
  return made && (!tool || made.at > tool.at) ? made : tool;
}

/** A small page. Its script tells the window around it what it could reach: the app's own address, and the window itself. */
const PAGE = (name) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${name}</title><style>body{font:16px system-ui;margin:2rem}h1{color:#c2410c}</style></head><body><h1 id="t">${name}</h1><p>Made by a stand-in agent.</p><script>(async () => { let api = "blocked"; try { const got = await fetch("/api/state"); api = "reached " + got.status; } catch (err) {} let top = "blocked"; try { void parent.document.title; top = "reached"; } catch (err) {} parent.postMessage({ made: document.title, api, top }, "*"); })();</script></body></html>`;
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** Effort levels from "value:Name:Words, value:Name:Words". */
const levelsFrom = (text) =>
  text.split(",").map((part) => {
    const [value, name, description] = part.split(":").map((word) => word.trim());
    return { value, ...(name ? { name } : {}), ...(description ? { description } : {}) };
  });
const LEVELS = process.env.FAKE_AGENT_LEVELS ? levelsFrom(process.env.FAKE_AGENT_LEVELS) : [{ value: "low" }, { value: "medium" }, { value: "high" }];
const LEVELS_SMALL = process.env.FAKE_AGENT_LEVELS_SMALL || "";
const STARTS_AT = process.env.FAKE_AGENT_STARTS_AT || "high";
/** The models it offers as a setting: its own list when it was given one, else Big 2 and Small 1. */
const OWN_MODELS = (process.env.FAKE_AGENT_MODEL_LIST || "")
  .split(",")
  .map((part) => part.trim())
  .filter(Boolean)
  .map((part) => ({ value: part.split("=")[0].trim(), name: (part.split("=")[1] || part.split("=")[0]).trim() }));
const MODEL_OPTIONS = OWN_MODELS.length ? OWN_MODELS : [{ value: "big", name: "Big 2", description: "The careful one" }, { value: "small", name: "Small 1", description: "The quick one" }];
// Like codex-acp, expose a separate model/effort catalog which can omit the current option.
const catalog = process.env.FAKE_AGENT_CATALOG ? { models: { availableModels: process.env.FAKE_AGENT_CATALOG.split(",").map(modelId => ({ modelId })) } } : {};
const SWITCH = process.env.FAKE_AGENT_SWITCH ? JSON.parse(process.env.FAKE_AGENT_SWITCH) : null;
/** The effort levels of the model a session is on. An empty list: that model has no effort to set. */
const levelsOf = (session) => (session.model === "small" && LEVELS_SMALL ? (LEVELS_SMALL === "none" ? [] : levelsFrom(LEVELS_SMALL)) : LEVELS);

/** The settings a session shows, the way agent programs that use settings report them. */
const settings = (session) => [
  { id: "model", name: "Model", category: "model", type: "select", currentValue: session.model, options: MODEL_OPTIONS },
  ...(levelsOf(session).length ? [{ id: "effort", name: "Effort", category: "thought_level", type: "select", currentValue: session.effort, options: levelsOf(session) }] : []),
  ...(SWITCH ? [{ id: SWITCH.id, name: SWITCH.name, description: SWITCH.description, category: SWITCH.category || "model_config", type: "select", currentValue: session[SWITCH.id] ?? SWITCH.now, options: SWITCH.options }] : []),
];

/** Pictures are written down as their size and fingerprint, not their bytes. */
function summary(block) {
  if (block.type !== "image") return block;
  const bytes = Buffer.from(block.data || "", "base64");
  return { type: "image", mimeType: block.mimeType, bytes: bytes.length, sha1: createHash("sha1").update(bytes).digest("hex") };
}

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const msg = JSON.parse(line);
  if (!msg.method && waiting.has(msg.id)) {
    waiting.get(msg.id)(msg.result);
    return void waiting.delete(msg.id);
  }
  const reply = (result) => send({ jsonrpc: "2.0", id: msg.id, result });
  const session = sessions.get(msg.params?.sessionId);

  if (msg.method === "initialize") {
    const online = process.env.FAKE_AGENT_ONLINE === "1";
    return reply({ protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: sees }, ...(KEEPS ? { loadSession: true } : {}), sessionCapabilities: { close: {}, ...(KEEPS.startsWith("resume") ? { resume: {} } : {}) }, ...(online ? { mcpCapabilities: { http: true, sse: true } } : {}) } });
  }
  if (msg.method === "session/new") {
    // A program that keeps its sessions gives each one an id that is never used twice.
    const sessionId = KEEPS ? `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` : `s${sessions.size + 1}`;
    const fresh = { model: offers === "option" ? MODEL_OPTIONS[0].value : offers === "own" ? "alpha" : "", effort: STARTS_AT, mode: "auto", tools: msg.params.mcpServers || [], cwd: msg.params.cwd };
    fresh.marked = marked(sessionId, fresh.tools);
    sessions.set(sessionId, fresh);
    keptWrite({ ...keptRead(), [sessionId]: { said: [] } });
    const modes = MODES ? { modes: modesOf(fresh) } : {};
    // "handed": the tools exactly as they were handed over, so a check can see what reached the agent.
    note({ session: sessionId, tools: fresh.tools.map((tool) => tool.name), handed: fresh.tools, cwd: msg.params.cwd });
    // Like Codex: a moment after the session opens it says which commands it has.
    if (process.env.FAKE_AGENT_STATUS === "1") setTimeout(() => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "available_commands_update", availableCommands: [{ name: "status", description: "Show the session and what is left" }] } } }), 20);
    if (offers === "option") return reply({ sessionId, configOptions: settings(fresh), ...catalog, ...modes });
    if (offers === "own") {
      const more = process.env.FAKE_AGENT_MODELS_LATER && sessions.size > 1 ? [process.env.FAKE_AGENT_MODELS_LATER] : [];
      const availableModels = [{ modelId: "alpha", name: "Maker · org/alpha" }, { modelId: "beta", name: "Maker · org/beta", description: "Provider: Maker" }, ...more.map((id) => ({ modelId: id, name: `Maker · org/${id}` }))];
      return reply({ sessionId, models: { currentModelId: "alpha", availableModels }, ...modes });
    }
    return reply({ sessionId, ...modes });
  }
  // Picking a kept session back up. "resume" plays nothing back; "load" plays the whole conversation back first.
  if (msg.method === "session/resume" || msg.method === "session/load") {
    const sessionId = msg.params.sessionId;
    const kept = keptRead()[sessionId];
    const can = msg.method === "session/resume" ? KEEPS.startsWith("resume") : Boolean(KEEPS);
    if (!can || !kept) return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32002, message: `Session not found: ${sessionId}` } });
    // The conversation is back; its settings are at the program's own again, as in a new session.
    const back = { model: offers === "option" ? MODEL_OPTIONS[0].value : offers === "own" ? "alpha" : "", effort: STARTS_AT, mode: "auto", tools: msg.params.mcpServers || [], cwd: msg.params.cwd };
    back.marked = marked(sessionId, back.tools);
    sessions.set(sessionId, back);
    note({ session: sessionId, pickedUp: msg.method.split("/")[1], tools: back.tools.map((tool) => tool.name), again: back.tools, cwd: msg.params.cwd });
    if (msg.method === "session/load") {
      for (const text of kept.said) {
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "user_message_chunk", content: { type: "text", text } } } });
        send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "PLAYED BACK: an old answer." } } } });
      }
    }
    if (KEEPS === "resume-bare") return reply({}); // a program that says nothing about the settings of what it gives back
    return reply({ ...(offers === "option" ? { configOptions: settings(back), ...catalog } : {}), ...(MODES ? { modes: modesOf(back) } : {}) });
  }
  if (msg.method === "session/set_mode") {
    session.mode = msg.params.modeId;
    note({ session: msg.params.sessionId, set: "mode", value: msg.params.modeId });
    return reply({});
  }
  if (msg.method === "session/set_config_option") {
    const { configId, value } = msg.params;
    session[configId] = value;
    if (configId === "model") session.effort = STARTS_AT; // like the real ones: another model starts at its own effort
    note({ session: msg.params.sessionId, set: configId, value });
    return reply({ configOptions: settings(session) });
  }
  if (msg.method === "session/set_model") {
    session.model = msg.params.modelId;
    note({ session: msg.params.sessionId, set: "model", value: msg.params.modelId });
    return reply({});
  }
  if (msg.method === "session/close") {
    note({ session: msg.params.sessionId, closed: true });
    return reply({});
  }
  if (msg.method === "session/cancel") {
    session?.cancel?.();
    return;
  }
  if (msg.method === "session/prompt") {
    const blocks = (msg.params.prompt || []).map(summary);
    // "/status" is answered by the program itself: the model is not asked, so it is not written down as a prompt.
    if (process.env.FAKE_AGENT_STATUS === "1" && blocks.length === 1 && blocks[0].text?.trim() === "/status") {
      note({ session: msg.params.sessionId, status: true });
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "**Model:** big  \n**Account:** you@example.com (Plus)  \n**Context window:** data not available yet  \n**5h limit:** 82% left (resets 15:00)  \n**Weekly limit:** 60% left (resets Nov 27)" } } } });
      return reply({ stopReason: "end_turn" });
    }
    note({ session: msg.params.sessionId, prompt: blocks, model: session.model, effort: session.effort, ...(MODES ? { mode: session.mode } : {}), ...(SWITCH ? { [SWITCH.id]: session[SWITCH.id] ?? SWITCH.now } : {}) });
    if (KEEPS) {
      const all = keptRead();
      (all[msg.params.sessionId] ||= { said: [] }).said.push(blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n"));
      keptWrite(all);
    }
    // "stop yourself": the answer goes out, then the program is gone, like one that crashed or was stopped.
    if (blocks.some((block) => block.type === "text" && /^stop yourself$/m.test(block.text || ""))) setTimeout(() => process.exit(0), 150);
    // What a real program adds while it answers: how full its memory is, and (like Claude) its limit.
    if (process.env.FAKE_AGENT_USAGE) {
      const [used, size] = process.env.FAKE_AGENT_USAGE.split("/").map(Number);
      send({ jsonrpc: "2.0", method: "session/update", params: { sessionId: msg.params.sessionId, update: { sessionUpdate: "usage_update", used, size, ...(process.env.FAKE_AGENT_LIMIT ? { _meta: { "_claude/rateLimit": JSON.parse(process.env.FAKE_AGENT_LIMIT) } } : {}) } } });
    }
    const pictures = blocks.filter((block) => block.type === "image").length;
    const sessionId = msg.params.sessionId;
    const update = (fields) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: fields } });
    const say = (text) => {
      update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
      reply({ stopReason: "end_turn" });
    };
    // "fail after writing: WORDS": the answer gets WORDS, then the prompt fails, the way Claude's program fails an
    // answer at its end when its helper agents' tool calls never came back. "fail before writing": nothing written.
    const failing = /^fail (?:after writing: (.+)|before writing)$/m.exec(blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n"));
    if (failing) {
      if (failing[1]) update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: failing[1] } });
      return send({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: "Internal error: Claude ended the turn without returning results for tool calls: toolu_A, toolu_B", data: { kind: "incomplete_tool_call" } } });
    }
    // "carry on: WORDS": like Claude with Ultracode on. It answers at once that its helpers are on it. Then, with no
    // answer open, a helper's command asks for an OK (what came back is written down as { afterAsk }), and when that
    // is over Claude carries on by itself: a step of its own, then WORDS. FAKE_AGENT_CARRY_MS: how long after the
    // answer that starts (300 ms without it).
    const carrying = /^carry on: (.+)$/m.exec(blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n"));
    if (carrying) {
      say("Helpers are on it.");
      setTimeout(async () => {
        const toolCallId = `helper-${nextQuestion++}`;
        const step = { toolCallId, kind: "execute", title: "ls artifacts", rawInput: { command: "ls artifacts" } };
        update({ sessionUpdate: "tool_call", status: "pending", ...step });
        const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }];
        const answer = await ask("session/request_permission", { sessionId, toolCall: step, options });
        const got = answer?.outcome?.optionId || answer?.outcome?.outcome || "none";
        note({ session: sessionId, afterAsk: got });
        update({ sessionUpdate: "tool_call_update", toolCallId, status: got === "yes" ? "completed" : "failed" });
        update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "the helpers are done" } });
        update({ sessionUpdate: "tool_call", toolCallId: `own-${nextQuestion++}`, kind: "read", title: "Read the helpers' notes", status: "completed" });
        update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: carrying[1] } });
      }, Number(process.env.FAKE_AGENT_CARRY_MS) || 300);
      return;
    }
    // "make files: DIR | N | MS": like an agent that renders slides with a script of its own. One command step that
    // names the folder it works in ("cd /…/DIR && python3 build.py"), N files written into DIR one after another
    // over MS, never reported as files, then the answer. "run slowly: COMMAND | MS": a command that takes MS.
    const said = blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n");
    const making = /^make files: ([^|\n]+)\|\s*(\d+)\s*\|\s*(\d+)\s*$/m.exec(said);
    const slow = /^run slowly: ([^|\n]+)\|\s*(\d+)\s*$/m.exec(said);
    if (making || slow) {
      const toolCallId = `slow-${nextQuestion++}`;
      const dir = making ? path.join(session.cwd, making[1].trim()) : "";
      const title = making ? `cd ${dir} && python3 build.py` : slow[1].trim();
      update({ sessionUpdate: "tool_call", toolCallId, kind: "execute", title, status: "in_progress", rawInput: { command: title } });
      const many = making ? Number(making[2]) : 0;
      const ms = Number(making ? making[3] : slow[2]);
      if (making) fs.mkdirSync(dir, { recursive: true });
      for (let n = 1; n <= Math.max(1, many); n++) {
        await new Promise((done) => setTimeout(done, ms / Math.max(1, many)));
        if (making) fs.writeFileSync(path.join(dir, `${String(n).padStart(2, "0")}.jpg`), Buffer.from(PIXEL, "base64"));
      }
      update({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
      return say(making ? `Made ${many} files.` : "Ran it slowly.");
    }
    const todo = errand(said);
    if (todo?.make) {
      // Make something to look at: a file in the folder it works in, reported the way a program reports an edit.
      const file = path.join(session.cwd, "artifacts", `${todo.name}.${{ page: "html", picture: "png", video: "mp4", sound: "wav" }[todo.make]}`);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, todo.make === "page" ? PAGE(todo.name) : todo.make === "video" ? TINY_VIDEO : todo.make === "sound" ? TINY_SOUND : Buffer.from(PIXEL, "base64"));
      update({ sessionUpdate: "tool_call", toolCallId: `make-${nextQuestion++}`, kind: "edit", title: `Write ${path.basename(file)}`, status: "completed", locations: [{ path: file }] });
      return say(`Made artifacts/${path.basename(file)}.`);
    }
    if (todo) {
      // Announce the step, ask for an OK if this stand-in is set to ask, then do it.
      const spec = session.tools.find((tool) => tool.name === "shared-memory");
      const toolCallId = `step-${nextQuestion}`;
      const step = todo.command
        ? { toolCallId, kind: "execute", title: todo.command, rawInput: { command: todo.command } }
        : asks === "bare"
          ? { toolCallId, kind: "execute", title: `mcp.shared-memory.${todo.tool}`, rawInput: { server: "shared-memory", tool: todo.tool, arguments: todo.args } }
          : style === "readable"
            ? { toolCallId, kind: "other", title: `shared-memory: ${todo.tool}`, rawInput: todo.args, _meta: { claudeCode: { toolName: `mcp__shared-memory__${todo.tool}` } } }
            : { toolCallId, kind: "other", title: `mcp__shared-memory__${todo.tool}`, rawInput: todo.args };
      // What "prefixed" shows for the same step, and the name it gives the tool.
      const name = todo.command ? "run_command" : `mcp_shared-memory_${session.marked}${todo.tool}`;
      const shown = todo.command
        ? { toolCallId, kind: "execute", title: todo.command, rawInput: { CommandLine: todo.command, WaitMsBeforeAsync: 5000, toolSummary: `Run ${todo.command}` } }
        : { toolCallId, kind: "other", title: `Run ${name}`, rawInput: { ...todo.args, toolSummary: "Use the memory" } };
      if (style === "prefixed") {
        note({ session: sessionId, named: name }); // so a check can see which name this chat's tool had
        update({ sessionUpdate: "tool_call", ...shown, status: "in_progress" });
        update({ sessionUpdate: "tool_call_update", ...shown, status: "pending" });
        const options = [{ optionId: "allow", name: "Allow", kind: "allow_once" }, { optionId: "deny", name: "Deny", kind: "reject_once" }];
        const answer = await ask("session/request_permission", { sessionId, toolCall: { sessionUpdate: "tool_call", name, args: shown.rawInput, ...shown, status: "pending" }, options });
        if (answer?.outcome?.optionId !== "allow") return say("Not allowed.");
        update({ sessionUpdate: "tool_call_update", ...shown, status: "in_progress" });
        if (todo.command) update({ sessionUpdate: "tool_call_update", ...shown, status: "completed" });
      } else if (style === "late" && !todo.command) {
        update({ sessionUpdate: "tool_call", toolCallId, kind: "other", title: step.title, status: "pending", rawInput: {} });
        update({ sessionUpdate: "tool_call_update", toolCallId, rawInput: todo.args });
      } else if (style === "wrapped" && !todo.command) {
        const inside = { tool_name: `shared-memory__${todo.tool}`, tool_input: todo.args };
        update({ sessionUpdate: "tool_call", toolCallId, title: "use_tool", rawInput: inside });
        update({ sessionUpdate: "tool_call_update", toolCallId, kind: "other", title: `shared-memory__${todo.tool}`, rawInput: { variant: "UseTool", ...inside } });
      } else if (style === "silent" && !todo.command) {
        update({ sessionUpdate: "tool_call", toolCallId, kind: "other", title: `mcp__shared_memory__${todo.tool}`, rawInput: todo.args });
      } else update({ sessionUpdate: "tool_call", status: "pending", ...step });
      if (asks && style !== "prefixed") {
        const options = [{ optionId: "yes", name: "Allow", kind: "allow_once" }, { optionId: "no", name: "Reject", kind: "reject_once" }];
        const answer = await ask("session/request_permission", { sessionId, toolCall: asks === "bare" && !todo.command ? { toolCallId } : step, options });
        if (answer?.outcome?.optionId !== "yes") return say("Not allowed.");
      }
      if (todo.command) return say("Ran it.");
      if (!spec) return say("I was handed no shared memory.");
      session.memory ||= toolServer(spec);
      const result = await session.memory.use(todo.tool, todo.args);
      if (style === "prefixed") update({ sessionUpdate: "tool_call_update", ...shown, status: "completed" });
      else if (style !== "silent") update({ sessionUpdate: "tool_call_update", toolCallId, status: "completed" });
      return say(result.error ? `The tool failed: ${result.error.message}` : result.result.content.map((item) => item.text).join("\n"));
    }
    const answer = () => say(process.env.FAKE_AGENT_SAYS || `Got it. Pictures: ${pictures}.`);
    const [ticks, apart] = (process.env.FAKE_AGENT_TICKS || "").split(":").map(Number);
    if (ticks && apart) {
      let done = 0;
      const tick = setInterval(() => {
        update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "still at it" } });
        if (++done >= ticks) {
          clearInterval(tick);
          session.cancel = null;
          answer();
        }
      }, apart);
      session.cancel = () => {
        clearInterval(tick);
        session.cancel = null;
        reply({ stopReason: "cancelled" });
      };
      return;
    }
    if (wait) {
      const timer = setTimeout(() => {
        session.cancel = null;
        answer();
      }, wait);
      session.cancel = () => {
        clearTimeout(timer);
        session.cancel = null;
        reply({ stopReason: "cancelled" });
      };
      return;
    }
    return answer();
  }
  if (msg.id !== undefined && msg.method) reply({});
});
