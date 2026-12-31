// A stand-in for an agent program that does what a file next to it says, for the checks of how the app holds a
// program to what it was told (held-agents.test.mjs). It speaks the Agent Client Protocol. The file is read again
// with every request, so a check can change the program while it runs, or between two of its starts.
//
//   { modes: ["read-only", …], mode: "the one a session starts in", resume: { error: { code, message } } | "gone",
//     options: [ …what it offers besides the model… ], commands: ["status"], commandsAfterMs: 0,
//     changesMode: "a mode it moves to by itself while it answers", noModes: true (it says nothing of modes),
//     among: true (it says its mode among its settings, not in a notice of its own), startAfterMs: 0, setModeAfterMs: 0,
//     setMode: { error }, refuses: [modes it offers and says no to], movesOnTo: "a mode it goes to by itself right after it was put in another",
//     asksFirst: { options } (it asks for a yes before it goes on), movesWhileAsking: true (it changes its mode with that
//     question open, not after it), changesAfterMs: 0, steps: [ … ] (what it does in an answer, one after the other), after: [ … ]
//     (what it goes on doing by itself once that answer is over), hangs: true (it never ends an answer, whatever it is told), opensAs: "a mode it says it is in right after a session opened" }
//
// A step is one of { wait: ms }, { say: "words" }, { mode: "the one it goes over to" }, { run: "a command it says it ran" },
// { write: "a file in its folder" }, { call: { …a step it says it takes… } }, { ask: { …its toolCall… }, options, name } (it waits for the answer).
//
// It writes one JSON line per request into the log: { method, params, mode (the session's, when it was asked) }, and one
// per answer it gets to a question of its steps: { answer: name, outcome }.
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";

const [script, log] = process.argv.slice(2);
const now = () => JSON.parse(fs.readFileSync(script, "utf8"));
const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
const sessions = new Map();
let count = 0;
let yes = () => {};
const asked = new Map(); // the questions of its steps that wait: id -> who goes on then
const wait = (ms) => new Promise((done) => setTimeout(done, ms || 0));

readline.createInterface({ input: process.stdin }).on("line", async (line) => {
  const { id, method, params = {}, result } = JSON.parse(line);
  if (!method) return asked.has(id) ? asked.get(id)(result) : yes(); // the answer to its question
  const does = now();
  const session = sessions.get(params.sessionId);
  fs.appendFileSync(log, `${JSON.stringify({ method, params, ...(method === "session/prompt" ? { mode: session?.mode, set: session?.set } : {}) })}\n`);
  const reply = (result) => id !== undefined && send({ id, result });
  const refuse = (error) => send({ id, error });
  const update = (sessionId, said) => send({ method: "session/update", params: { sessionId, update: said } });
  const moved = (sessionId, mode) => {
    sessions.get(sessionId).mode = mode;
    update(sessionId, does.among ? { sessionUpdate: "config_option_update", configOptions: [{ id: "mode", category: "mode", currentValue: mode, options: [] }] } : { sessionUpdate: "current_mode_update", currentModeId: mode });
  };
  const takeSteps = async (sessionId, steps) => {
    const { cwd } = sessions.get(sessionId);
    for (const step of steps || []) {
      if (step.wait) await wait(step.wait);
      if (step.say) update(sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: step.say } });
      if (step.mode) moved(sessionId, step.mode);
      if (step.run) update(sessionId, { sessionUpdate: "tool_call", toolCallId: `run-${++count}`, kind: "execute", title: step.run, status: "completed" });
      if (step.call) update(sessionId, { sessionUpdate: "tool_call", ...step.call });
      if (step.write) fs.writeFileSync(path.join(cwd, step.write), "written");
      if (!step.ask) continue;
      const question = `step-${++count}`;
      send({ id: question, method: "session/request_permission", params: { sessionId, toolCall: step.ask, options: step.options || [{ optionId: "once", name: "Yes", kind: "allow_once" }, { optionId: "no", name: "No", kind: "reject_once" }] } });
      const { outcome } = await new Promise((done) => asked.set(question, done));
      fs.appendFileSync(log, `${JSON.stringify({ answer: step.name || step.ask.title, outcome: outcome.optionId || outcome.outcome, mode: sessions.get(sessionId).mode })}\n`);
    }
  };
  const about = (one) => ({
    ...(does.noModes ? {} : { modes: { currentModeId: one.mode, availableModes: (does.modes || []).map((mode) => ({ id: mode, name: mode })) } }),
    ...(does.options ? { configOptions: does.options } : {}),
  });
  if (method === "initialize") return reply({ protocolVersion: 1, agentCapabilities: { sessionCapabilities: { resume: {}, close: {} } } });
  if (method === "session/new" || method === "session/resume") {
    if (method === "session/resume") {
      if (does.resume === "gone") return refuse({ code: -32603, message: "Internal error", data: { details: `no rollout found for thread id ${params.sessionId}` } });
      if (does.resume?.error) return refuse(does.resume.error);
    }
    if (does.startAfterMs) await wait(does.startAfterMs);
    const sessionId = params.sessionId || `s${process.pid}-${++count}`;
    const one = { mode: does.mode || "", set: {}, cwd: params.cwd };
    sessions.set(sessionId, one);
    reply({ ...(method === "session/new" ? { sessionId } : {}), ...about(one) });
    if (does.opensAs) moved(sessionId, does.opensAs);
    if (does.commands) setTimeout(() => update(sessionId, { sessionUpdate: "available_commands_update", availableCommands: does.commands.map((name) => ({ name })) }), does.commandsAfterMs || 0);
    return;
  }
  if (method === "session/set_mode") {
    if (does.setModeAfterMs) await wait(does.setModeAfterMs);
    if (does.setMode?.error) return refuse(does.setMode.error);
    if (does.refuses?.includes(params.modeId)) return refuse({ code: -32602, message: "That mode is turned off by settings" });
    if (!(does.modes || []).includes(params.modeId)) return refuse({ code: -32602, message: "That mode cannot be set here" });
    session.mode = params.modeId;
    reply({});
    if (does.movesOnTo) moved(params.sessionId, does.movesOnTo);
    return;
  }
  if (method === "session/set_config_option") {
    session.set[params.configId] = params.value;
    if (params.configId === "effort" && does.modeWithEffort) {
      session.mode = does.modeWithEffort;
      return reply({ configOptions: [...does.options, { id: "mode", category: "mode", currentValue: session.mode }] });
    }
    return reply({ configOptions: does.options });
  }
  if (method === "session/prompt") {
    if (params.prompt[0].text === "/status") {
      update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "**Weekly limit:** 70% left (resets Tuesday)" } });
      return reply({ stopReason: "end_turn" });
    }
    if (does.steps) {
      await takeSteps(params.sessionId, does.steps);
      reply({ stopReason: "end_turn" });
      return takeSteps(params.sessionId, does.after);
    }
    if (does.asksFirst) {
      send({ id: "ask-1", method: "session/request_permission", params: { sessionId: params.sessionId, toolCall: { toolCallId: "t1", title: "Go on" }, ...does.asksFirst } });
      if (does.movesWhileAsking) moved(params.sessionId, does.changesMode);
      await new Promise((done) => (yes = done));
    }
    if (does.changesAfterMs) await wait(does.changesAfterMs);
    if (does.changesMode && !does.movesWhileAsking) moved(params.sessionId, does.changesMode);
    if (does.hangs) return;
    update(params.sessionId, { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Done." } });
    return reply({ stopReason: "end_turn" });
  }
  if (id !== undefined) reply({});
});
