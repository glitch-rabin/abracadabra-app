// How an agent program is held to what it was told (server/agents.mjs).
// - The mode that goes with the project ("Ask first", "Change freely") is set before anything is sent, in a new
//   session, in one that was picked back up, and in a Swarm worker's. A mode the program does not offer never means
//   that it is asked in whatever mode it is in: it may be put in the mode that asks first, or it is not asked.
// - A chat's place is let go only when the program says that the session is gone. Any other trouble keeps it.
// - A switch that has other names in another version keeps its meaning, and is noted as set only when it was set.
// - Its sign-in is known only when its program said so.
// - It is started with the Mac's basics, and what it writes beside its answers is kept without keys.
// The program here does what a file says (scripted-agent.mjs).
// Run with: npm test
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer } from "./helpers.mjs";
import { defaultConfig } from "../defaults.mjs";
import { layOver } from "../setup.mjs";
import { createMembers, HeldBack, NotPickedUp, sameSwitch, sessionIsGone } from "../agents.mjs";
import { AcpError } from "../acp.mjs";
import { childEnv } from "../child-env.mjs";
import { programLogs, withoutKeys } from "../program-log.mjs";
import { Places } from "../places.mjs";

const made = [];
after(() => {
  for (const { member, dir } of made) {
    member.shutdown();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** An agent on the scripted program. `does`: what the program does (see scripted-agent.mjs); `def`: more for its entry in the config. */
function agent(does, def = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-held-"));
  const [script, log] = [path.join(dir, "does.json"), path.join(dir, "log.jsonl")];
  // Written whole: the program may be reading it at this very moment.
  const act = (next) => (fs.writeFileSync(`${script}.next`, JSON.stringify(next)), fs.renameSync(`${script}.next`, script));
  act(does);
  fs.writeFileSync(log, "");
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  const entry = { id: "codex", name: "Codex", kind: "acp", command: process.execPath, args: [path.join(import.meta.dirname, "scripted-agent.mjs"), script, log], modes: { ask: "read-only", edit: "workspace-write" }, ...def };
  const start = () => {
    const member = createMembers({ agents: [entry] }, { root: dir, home, places: new Places({ home }), onChange() {}, log() {} }).get("codex");
    made.push({ member, dir });
    return member;
  };
  const room = { id: "r1", messages: [] };
  let member = start();
  const it = {
    act,
    get member() {
      return member;
    },
    /** Ask it, in a project that allows this much (or in one whose answer to that changes: a function). */
    ask: (hands, options = {}, yes = null, hears = {}) =>
      member.turn({ room, context: { folder: dir, handsNow: typeof hands === "function" ? hands : () => hands, stamp: "x", parts: [] }, prompts: { first: () => ({ text: "Hello", pictures: [] }), next: () => ({ text: "More", pictures: [] }) }, onText() {}, onStep() {}, onDoing() {}, ...hears, askPermission: async (params) => (typeof yes === "function" ? yes(params) : yes), handle: {}, options }),
    restart: () => (member.shutdown(), (member = start())),
    lines: () => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)),
    did: (method) => it.lines().filter((line) => line.method === method),
    prompts: () => it.did("session/prompt"),
    place: () => JSON.parse(fs.readFileSync(path.join(home, "places.json"), "utf8")).codex?.r1 || null,
  };
  return it;
}
const root = path.join(import.meta.dirname, "../..");
const BOTH = { modes: ["read-only", "workspace-write"], mode: "workspace-write" };

test('"Ask first" where the program does not offer that mode: it is not asked at all, and says why', async () => {
  // The way a managed installation offers it: only the mode that writes, and that is where a session starts.
  const it = agent({ modes: ["workspace-write"], mode: "workspace-write" });
  await assert.rejects(it.ask("ask"), (err) => err instanceof HeldBack && /was not asked/.test(err.message) && /"Ask first"/.test(err.message) && /"read-only"/.test(err.message));
  assert.deepEqual(it.prompts(), [], "nothing reached the program");
  // Asked again it is the same: the first try did not wear it down.
  await assert.rejects(it.ask("ask"), HeldBack);
  await assert.rejects(it.ask("ask", { ephemeral: true, worker: "w1" }), HeldBack, "a Swarm worker's session, too");
  assert.deepEqual(it.prompts(), []);
  // A program that offers no modes at all cannot be held to one either.
  const none = agent({ modes: [], mode: "" });
  await assert.rejects(none.ask("ask"), HeldBack);
  assert.deepEqual(none.prompts(), []);
  // The project lets it change files: the mode it has is the one that is wanted.
  await it.ask("edit");
  assert.deepEqual(it.prompts().map((line) => line.mode), ["workspace-write"]);
});

test("the mode is set before the first word is sent, and follows the project", async () => {
  const it = agent(BOTH);
  await it.ask("ask");
  await it.ask("edit");
  await it.ask("free"); // no mode of its own for "Don't ask": the one for changing freely
  await it.ask("ask", { ephemeral: true, worker: "w1" });
  assert.deepEqual(it.prompts().map((line) => line.mode), ["read-only", "workspace-write", "workspace-write", "read-only"]);
});

test('"Change freely" where only asking first can be had: it asks first, which allows less', async () => {
  for (const [why, does] of [
    ["it does not offer the other mode", { modes: ["read-only"], mode: "" }],
    ["it says no to the other mode", { ...BOTH, mode: "read-only", refuses: ["workspace-write"] }],
    ["it says yes, and stays in the mode that asks first", { ...BOTH, mode: "read-only", movesOnTo: "read-only" }],
    ["the same, said among its settings", { ...BOTH, among: true, mode: "", movesOnTo: "read-only" }],
  ]) {
    const it = agent(does);
    await it.ask("edit");
    await it.ask("free");
    await it.ask("edit", { ephemeral: true, worker: "w1" });
    assert.deepEqual(it.prompts().map((line) => line.mode), ["read-only", "read-only", "read-only"], why);
  }
  // One that says nothing about modes when it gives a session back, and says no to that one.
  const back = agent(BOTH);
  await back.ask("ask");
  back.act({ ...BOTH, noModes: true, refuses: ["workspace-write"] });
  back.restart();
  await back.ask("edit");
  assert.deepEqual([back.prompts().at(-1).mode, back.did("session/new").length], ["read-only", 1]);
  // It goes to a third mode each time it is told to change freely, and takes the one that asks first.
  const third = agent({ modes: ["read-only", "workspace-write", "full-access"], mode: "full-access", refuses: ["workspace-write"] });
  await third.ask("edit");
  assert.deepEqual(third.prompts().map((line) => line.mode), ["read-only"]);
  // Neither can be had: it is not asked.
  const none = agent({ modes: ["read-only", "workspace-write", "full-access"], mode: "full-access", movesOnTo: "full-access" });
  await assert.rejects(none.ask("edit"), (err) => err instanceof HeldBack);
  assert.ok(none.prompts().length <= 1 && none.did("session/cancel").length === none.prompts().length, "or stopped, when it said so too late");
});

test("a session that is picked back up is held to the project again, or not asked, and its place stays", async () => {
  const it = agent(BOTH);
  await it.ask("ask");
  const place = it.place();
  it.restart(); // its program gives the session back in the mode it starts in: the one that writes
  await it.ask("ask");
  assert.deepEqual(it.prompts().map((line) => line.mode), ["read-only", "read-only"]);
  assert.equal(it.did("session/new").length, 1, "the same session");
  // Since the restart the program does not offer it any more (a new version, a rule of a company).
  it.act({ modes: ["workspace-write"], mode: "workspace-write" });
  it.restart();
  await assert.rejects(it.ask("ask"), HeldBack);
  assert.equal(it.prompts().length, 2);
  assert.equal(it.place()?.session, place.session, "what it knows of the chat is not thrown away for that");
  // A program that says nothing about modes when it gives a session back is asked for the one that is wanted.
  it.act({ ...BOTH, noModes: true });
  it.restart();
  await it.ask("ask");
  assert.equal(it.prompts().at(-1).mode, "read-only");
});

test("a program that goes over to a mode that allows more while it answers is stopped, and is put back before the next answer", async () => {
  const it = agent({ ...BOTH, changesMode: "workspace-write" });
  await assert.rejects(it.ask("ask"), (err) => err instanceof HeldBack && /was stopped/.test(err.message) && /"workspace-write"/.test(err.message) && /"Ask first"/.test(err.message));
  assert.equal(it.did("session/cancel").length, 1);
  it.act(BOTH);
  await it.ask("ask");
  assert.deepEqual(it.prompts().map((line) => line.mode), ["read-only", "read-only"]);
  assert.equal(it.did("session/new").length, 1, "in the same session: it knows what was said");
  // One that only plans, or asks first where it may change files, allows less: it goes on.
  for (const [hands, changesMode] of [["ask", "plan"], ["edit", "read-only"]]) {
    const less = agent({ ...BOTH, changesMode });
    await less.ask(hands);
    assert.equal(less.did("session/cancel").length, 0, changesMode);
    less.act(BOTH);
    await less.ask("ask");
    assert.equal(less.prompts().at(-1).mode, changesMode, "you turned its plan down: it goes on planning, and does not start on it");
  }
  // One that starts a session by planning is put in the project's mode, as it always was.
  const plans = agent({ modes: ["read-only", "workspace-write", "plan"], mode: "plan" });
  await plans.ask("edit");
  assert.equal(plans.prompts()[0].mode, "workspace-write");
});

test("an agent whose modes nobody named is not stopped for changing its mode either", async () => {
  const it = agent({ modes: ["default", "plan", "code"], mode: "default", changesMode: "plan" }, { modes: undefined });
  await it.ask("ask");
  for (const changesMode of ["default", "code"]) {
    it.act({ modes: ["default", "plan", "code"], mode: "default", changesMode });
    await it.ask("ask");
  }
  assert.equal(it.prompts().length, 3);
  assert.equal(it.did("session/cancel").length, 0);
  assert.equal(it.did("session/set_mode").length, 0);
});

test('a mode you let it go to with "Always allow" is yours in this chat until the project is set to something else', async () => {
  const asks = { toolCall: { toolCallId: "t1", title: "Write notes.md", kind: "edit" }, options: [{ optionId: "allow-with-updates", name: "Yes, allow all edits during this session", kind: "allow_always" }, { optionId: "once", name: "Yes", kind: "allow_once" }] };
  const it = agent({ ...BOTH, asksFirst: asks, changesMode: "workspace-write" });
  await it.ask("ask", {}, "allow-with-updates");
  assert.equal(it.did("session/cancel").length, 0);
  it.act(BOTH);
  await it.ask("ask");
  await it.ask("ask", { ephemeral: true, worker: "w1" });
  assert.deepEqual(it.prompts().map((line) => line.mode), ["read-only", "workspace-write", "read-only"], "it does not ask for the same again; a Swarm worker's session had no such yes");
  it.member.yesIsOver("r1");
  await it.ask("ask");
  assert.equal(it.prompts().at(-1).mode, "read-only");
  // A yes for this once is none for more.
  const once = agent({ ...BOTH, asksFirst: asks, changesMode: "workspace-write" });
  await assert.rejects(once.ask("ask", {}, "once"), HeldBack);
  // Nor is an "always" to something else, long before the change: it counts for the change that comes right after it.
  const late = agent({ ...BOTH, asksFirst: asks, changesMode: "workspace-write", changesAfterMs: 150 });
  const real = Date.now;
  try {
    await assert.rejects(late.ask("ask", {}, () => (setTimeout(() => (Date.now = () => real() + 11_000), 0), "allow-with-updates")), HeldBack);
  } finally {
    Date.now = real;
  }
});

/** The card Claude shows with a plan, as its adapter 0.114.0 makes it. */
const PLAN = [
  { optionId: "exit-plan-auto", name: "Yes, and use auto mode", kind: "allow_always" },
  { optionId: "exit-plan-bypass", name: "Yes, and bypass permissions", kind: "allow_always" },
  { optionId: "exit-plan-accept-edits", name: "Yes, auto-accept edits", kind: "allow_always" },
  { optionId: "default", name: "Yes, manually approve edits", kind: "allow_once" },
];
const CLAUDE = { modes: ["default", "acceptEdits", "plan", "auto", "bypassPermissions"], mode: "default" };
const AS_CLAUDE = { modes: { ask: "default", edit: "acceptEdits" } };

test('an "always" counts for the mode its button names and for no other, and only on a question that can change the mode', async () => {
  const always = [{ optionId: "always", name: "Yes, and don't ask again for example.test", kind: "allow_always" }];
  const edits = [{ optionId: "allow-with-updates", name: "Yes, allow all edits during this session", kind: "allow_always" }];
  // The question's kind, its buttons, the one that is pressed, the mode its program goes over to, and whether that stands.
  for (const [kind, options, pressed, changesMode, stands] of [
    ["switch_mode", PLAN, "exit-plan-auto", "auto", true],
    ["switch_mode", PLAN, "exit-plan-auto", "bypassPermissions", false],
    ["switch_mode", PLAN, "exit-plan-bypass", "bypassPermissions", true],
    ["switch_mode", PLAN, "exit-plan-accept-edits", "acceptEdits", true],
    ["switch_mode", PLAN, "exit-plan-accept-edits", "auto", false],
    ["switch_mode", PLAN, "default", "acceptEdits", false],
    ["edit", edits, "allow-with-updates", "acceptEdits", true],
    ["edit", edits, "allow-with-updates", "bypassPermissions", false],
    ["fetch", always, "always", "acceptEdits", false],
    ["execute", always, "always", "bypassPermissions", false],
  ]) {
    const what = JSON.stringify([kind, pressed, changesMode]);
    const it = agent({ ...CLAUDE, asksFirst: { toolCall: { toolCallId: "t1", title: "Go on", kind }, options }, changesMode }, AS_CLAUDE);
    if (stands) await it.ask("ask", {}, pressed);
    else await assert.rejects(it.ask("ask", {}, pressed), HeldBack, what);
    it.act(CLAUDE);
    await it.ask("ask");
    assert.equal(it.prompts().at(-1).mode, stands ? changesMode : "default", what);
  }
});

test("directory approval cannot change the session mode, including names containing auto", async () => {
  for (const mode of ["auto", "acceptEdits"]) {
    const asksFirst = { toolCall: { toolCallId: "edit", kind: "edit" }, options: [{ optionId: "allow-with-updates", kind: "allow_always", name: "Yes, allow all edits in automation/ during this session" }] };
    const it = agent({ ...CLAUDE, asksFirst, changesMode: mode }, AS_CLAUDE);
    await assert.rejects(it.ask("ask", {}, "allow-with-updates"), HeldBack);
    it.act(CLAUDE);
    await it.ask("ask");
    assert.equal(it.prompts().at(-1).mode, "default");
  }
});

test("a yes for one folder is not offered where it could loosen the whole chat, and the plain yes stays", async () => {
  const scoped = [{ optionId: "allow-once", kind: "allow_once", name: "Yes" }, { optionId: "allow-with-updates", kind: "allow_always", name: "Yes, allow all edits in notes/ during this session" }, { optionId: "reject", kind: "reject_once", name: "No" }];
  const whole = scoped.map((one) => (one.optionId === "allow-with-updates" ? { ...one, name: "Yes, allow all edits during this session" } : one));
  const web = scoped.map((one) => (one.optionId === "allow-with-updates" ? { ...one, name: "Yes, and don't ask again for example.test" } : one));
  // What the project allows, the question's kind and its buttons, and the ones that reach you.
  for (const [hands, kind, options, wanted] of [
    ["ask", "edit", scoped, ["allow-once", "reject"]],
    ["ask", "edit", whole, ["allow-once", "allow-with-updates", "reject"]],
    ["ask", "read", scoped, ["allow-once", "allow-with-updates", "reject"]],
    ["ask", "fetch", web, ["allow-once", "allow-with-updates", "reject"]],
    ["edit", "edit", scoped, ["allow-once", "allow-with-updates", "reject"]],
  ]) {
    let seen = [];
    const it = agent({ ...CLAUDE, asksFirst: { toolCall: { toolCallId: "t1", title: "Write", kind }, options } }, AS_CLAUDE);
    await it.ask(hands, {}, (params) => ((seen = params.options.map((one) => one.optionId)), "allow-once"));
    assert.deepEqual(seen, wanted, JSON.stringify([hands, kind, options[1].name]));
  }
});

test("a button that no longer holds is told apart while the question is open", async () => {
  const options = [{ optionId: "allow-once", kind: "allow_once", name: "Yes" }, { optionId: "allow-with-updates", kind: "allow_always", name: "Yes, allow all edits in notes/ during this session" }, { optionId: "reject", kind: "reject_once", name: "No" }];
  const it = agent({ ...CLAUDE, asksFirst: { toolCall: { toolCallId: "t1", title: "Write", kind: "edit" }, options } }, AS_CLAUDE);
  let hands = "edit";
  // What goes wrong while a question is answered is caught on the way (server/acp.mjs) and looks like a no: so what
  // was seen is kept, and looked at once the answer is over.
  const seen = [];
  const names = (params) => params.stillOffered?.().map((one) => one.optionId) ?? "nothing tells";
  await it.ask(() => hands, {}, (params) => {
    seen.push(names(params));
    hands = "ask";
    seen.push(names(params));
    return "allow-once";
  });
  assert.deepEqual(seen, [["allow-once", "allow-with-updates", "reject"], ["allow-once", "reject"]]);
});

test("a writable mode reported only in an effort reply is corrected before dispatch", async () => {
  const options = [{ id: "effort", category: "thought_level", currentValue: "low", options: [{ value: "low" }, { value: "high" }] }];
  const it = agent({ ...CLAUDE, options, modeWithEffort: "acceptEdits" }, AS_CLAUDE);
  await it.ask("ask", { effort: "high" });
  assert.equal(it.did("session/set_config_option").length, 1);
  assert.equal(it.prompts()[0].mode, "default");
});

test("revocation covers idle helpers and a second change closes once, then resumes safely", async () => {
  let hands = "edit";
  const it = agent({ ...CLAUDE, steps: [{ say: "Done." }], after: [{ wait: 150 }, { mode: "plan" }, { mode: "acceptEdits" }] }, AS_CLAUDE);
  await it.ask(() => hands);
  hands = "ask";
  it.member.yesIsOver("r1");
  for (let i = 0; i < 100 && !it.did("session/close").length; i++) await sleep(20);
  assert.deepEqual([it.did("session/cancel").length, it.did("session/close").length], [2, 1]);
  it.act(CLAUDE);
  await it.ask("ask");
  assert.deepEqual([it.did("session/resume").length, it.prompts().at(-1).mode], [1, "default"]);
});

test("a part switch during the first answer replaces its tools before the next turn", async () => {
  const it = agent({ ...BOTH, steps: [{ wait: 200 }, { say: "Done." }] });
  const first = it.ask("ask");
  for (let i = 0; i < 100 && !it.prompts().length; i++) await sleep(20);
  assert.ok(it.prompts().length);
  it.member.toolsChanged();
  await first;
  it.act(BOTH);
  await it.ask("ask");
  assert.equal(it.did("session/resume").length, 1);
});

test("an answer that was stopped for its mode is over: no word is added, each question gets a no, and its session is put back at once", async () => {
  const door = { toolCallId: "m1", title: "mcp__shared-memory__save", kind: "other", rawInput: { title: "a", text: "b" } };
  const it = agent({ ...CLAUDE, steps: [{ say: "Before." }, { mode: "bypassPermissions" }, { say: " After the stop." }, { run: "npm run build" }, { say: "And more." }, { ask: door, name: "door" }, { ask: { toolCallId: "c1", title: "git push", kind: "execute" }, name: "command" }] }, AS_CLAUDE);
  const heard = { said: [], ran: [] };
  await assert.rejects(it.ask("ask", {}, "once", { onText: (text) => text && heard.said.push(text), onStep: (step) => step.kind === "execute" && heard.ran.push(step.title) }), HeldBack);
  assert.deepEqual(heard, { said: ["Before."], ran: ["npm run build"] }, "what it still did is listed, so you see it");
  assert.deepEqual(it.lines().filter((line) => line.answer).map((line) => [line.answer, line.outcome]), [["door", "cancelled"], ["command", "cancelled"]]);
  assert.deepEqual(it.did("session/set_mode").map((line) => line.params.modeId), ["default"], "not only when it is asked again: its helpers go on in that session");
  // One that cannot be put back is closed. Its place is kept, and it is held before it is asked again.
  const cannot = agent({ ...CLAUDE, steps: [{ mode: "bypassPermissions" }], setMode: { error: { code: -32603, message: "Not now" } } }, AS_CLAUDE);
  await assert.rejects(cannot.ask("ask"), HeldBack);
  await sleep(100);
  assert.equal(cannot.did("session/close").length, 1);
  assert.ok(cannot.place());
  cannot.act(CLAUDE);
  await cannot.ask("ask");
  assert.deepEqual([cannot.did("session/resume").length, cannot.prompts().at(-1).mode], [1, "default"]);
});

test("on the server: what stops an answer says no to its open question, and ends a program that does not listen", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-stop-"));
  const [script, log] = [path.join(dir, "does.json"), path.join(dir, "log")];
  const asks = { options: [{ optionId: "auto", name: "Always", kind: "allow_always" }, { optionId: "once", name: "Yes", kind: "allow_once" }, { optionId: "no", name: "No", kind: "reject_once" }] };
  fs.writeFileSync(script, JSON.stringify({ ...BOTH, asksFirst: asks, changesMode: "workspace-write", movesWhileAsking: true }));
  const s = await startServer({ agents: () => [{ id: "one", name: "One", kind: "acp", command: process.execPath, args: [path.join(import.meta.dirname, "scripted-agent.mjs"), script, log], modes: { ask: "read-only", edit: "workspace-write" } }] });
  const note = async (room, tries) => {
    for (; tries > 0; tries--, await sleep(25)) {
      const found = (await s.get(`/api/rooms/${room}/messages`)).body.find((m) => m.kind === "note");
      if (found) return found.text;
    }
    return "";
  };
  try {
    const room = await s.newRoom();
    const { project } = (await s.get("/api/state")).body.rooms.find((one) => one.id === room);
    await s.post(`/api/projects/${project}`, { hands: "ask" });
    await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: ["one"] });
    assert.match(await note(room, 200), /was stopped: its program went over to another mode/);
    assert.deepEqual((await s.get("/api/state")).body.asks, []);
    // This one goes on whatever it is told. It is ended, as with the Stop button.
    fs.writeFileSync(script, JSON.stringify({ ...BOTH, changesMode: "workspace-write", hangs: true }));
    const other = (await s.post("/api/rooms", { project })).body.id;
    await s.post(`/api/rooms/${other}/messages`, { text: "Hello", to: ["one"] });
    assert.match(await note(other, 800), /was stopped: its program went over to another mode/);
    assert.deepEqual((await s.get("/api/state")).body.turns, []);
  } finally {
    await s.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a chat that is moved to another project while its agent starts keeps to the project whose folder it works in", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-moved-"));
  const [script, log] = [path.join(dir, "does.json"), path.join(dir, "log")];
  fs.writeFileSync(log, "");
  fs.writeFileSync(script, JSON.stringify({ ...BOTH, startAfterMs: 900 }));
  const s = await startServer({ agents: () => [{ id: "one", name: "One", kind: "acp", command: process.execPath, args: [path.join(import.meta.dirname, "scripted-agent.mjs"), script, log], modes: { ask: "read-only", edit: "workspace-write" } }] });
  const lines = (method) => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => line.method === method);
  try {
    const careful = (await s.post("/api/projects", { name: "Careful" })).body.id;
    await s.post(`/api/projects/${careful}`, { hands: "ask" });
    const loose = (await s.post("/api/projects", { name: "Loose" })).body.id;
    const room = (await s.post("/api/rooms", { project: careful })).body.id;
    await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: ["one"] });
    for (let tries = 0; tries < 200 && !lines("session/new").length; tries++) await sleep(25);
    assert.equal((await s.post(`/api/rooms/${room}`, { project: loose })).status, 200);
    const tools = lines("session/new")[0].params.mcpServers;
    const pass = tools.find(tool => tool.name === "shared-memory").env.find(entry => entry.name === "ABRACADABRA_PASS").value;
    const stale = await fetch(s.base + "/api/door/memory/save", { method: "POST",
      headers: { Authorization: "Bearer " + pass, "X-Abracadabra-Agent": "one", "X-Abracadabra-Room": room, "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Old turn", text: "From a previous project" }),
    });
    assert.equal(stale.status, 403);
    await s.answerFrom(room, "one");
    assert.deepEqual([lines("session/prompt").length, lines("session/prompt")[0].mode], [1, "read-only"]);
    // Its next answer is the other project's, in that project's folder.
    await s.post(`/api/rooms/${room}/messages`, { text: "Again", to: ["one"] });
    await s.answerFrom(room, "one", 1);
    assert.equal(lines("session/prompt")[1].mode, "workspace-write");
    assert.notEqual(lines("session/new")[1].params.cwd, lines("session/new")[0].params.cwd);
  } finally {
    await s.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/** The app with one agent on the scripted program, and projects with a folder of their own. */
async function appWith(does, config = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-alone-"));
  const [script, log] = [path.join(dir, "does.json"), path.join(dir, "log")];
  const act = (next) => (fs.writeFileSync(`${script}.next`, JSON.stringify({ ...CLAUDE, ...next })), fs.renameSync(`${script}.next`, script));
  act(does);
  fs.writeFileSync(log, "");
  const s = await startServer({ config: { byItselfQuietSeconds: 1, ...config }, agents: () => [{ id: "one", name: "One", kind: "acp", command: process.execPath, args: [path.join(import.meta.dirname, "scripted-agent.mjs"), script, log], ...AS_CLAUDE }] });
  const app = {
    s,
    act,
    dir,
    lines: (method) => fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((line) => !method || line.method === method),
    answers: () => app.lines().filter((line) => line.answer).map((line) => [line.answer, line.outcome]),
    until: async (look, what) => {
      for (let tries = 0; tries < 400; tries++, await sleep(25)) {
        const found = await look();
        if (found) return found;
      }
      assert.fail(`did not come: ${what}`);
    },
    project: async (name, hands, folder = "") => {
      const { id } = (await s.post("/api/projects", { name })).body;
      if (folder) fs.mkdirSync(path.join(dir, folder));
      if (folder) assert.equal((await s.post(`/api/projects/${id}`, { folder: path.join(dir, folder) })).status, 200);
      if (hands) assert.equal((await s.post(`/api/projects/${id}`, { hands, agreed: true })).status, 200);
      return id;
    },
    room: async (project) => (await s.post("/api/rooms", { project })).body.id,
    say: (room, text = "Go") => s.post(`/api/rooms/${room}/messages`, { text, to: ["one"] }),
    messages: async (room) => (await s.get(`/api/rooms/${room}/messages`)).body.filter((m) => m.from !== "you"),
    asks: async () => (await s.get("/api/state")).body.asks,
    end: async () => {
      await s.stop();
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
  return app;
}
const COMMAND = { toolCallId: "c1", title: "npm publish", kind: "execute", rawInput: { command: "npm publish" } };

const FOLDER_YES = "Yes, allow all edits in notes/ during this session";
const WRITES = { ask: { toolCallId: "w1", title: "Write notes/a.md", kind: "edit" }, name: "write", options: [{ optionId: "allow-once", name: "Yes", kind: "allow_once" }, { optionId: "allow-with-updates", name: FOLDER_YES, kind: "allow_always" }, { optionId: "reject", name: "No", kind: "reject_once" }] };

test('the yes for a folder is gone from a question that is open when its project is set to "Ask first"', async () => {
  const app = await appWith({ steps: [WRITES, { say: "Written." }] });
  try {
    const project = await app.project("Loose", "edit", "loose");
    const room = await app.room(project);
    await app.say(room);
    const ask = await app.until(async () => (await app.asks())[0], "a card");
    assert.deepEqual(ask.options.map((one) => one.id), ["allow-once", "allow-with-updates", "reject"]);
    // Another project's setting has nothing to do with it.
    await app.s.post(`/api/projects/${await app.project("Another", "edit")}`, { hands: "ask" });
    assert.equal((await app.asks())[0].options.length, 3);
    await app.s.post(`/api/projects/${project}`, { hands: "ask" });
    assert.deepEqual((await app.asks())[0].options.map((one) => one.id), ["allow-once", "reject"]);
    // A window that did not hear of it yet: nothing is written down, nothing is said yes to, and the question stays.
    const late = await app.s.post(`/api/asks/${ask.id}`, { optionId: "allow-with-updates" });
    assert.equal(late.status, 409);
    assert.match(late.body.error, /Ask first/);
    assert.deepEqual(app.answers(), []);
    assert.ok(!(await app.messages(room)).some((m) => m.kind === "note"));
    assert.equal((await app.asks()).length, 1);
    assert.equal((await app.s.post(`/api/asks/${ask.id}`, { optionId: "allow-once" })).status, 200);
    await app.until(async () => (await app.messages(room)).some((m) => m.kind === "msg" && /Written/.test(m.text)), "it goes on");
    assert.deepEqual(app.answers(), [["write", "allow-once"]]);
    assert.deepEqual((await app.messages(room)).filter((m) => /^You (allowed|said)/.test(m.text)).map((m) => m.text), ["You allowed One once: `Write notes/a.md`"]);
  } finally {
    await app.end();
  }
});

test('what goes on by itself is stopped when its project is set to "Ask first", so its question for a folder is over', async () => {
  const app = await appWith({ steps: [{ say: "Helpers are on it." }], after: [{ wait: 200 }, WRITES] });
  try {
    const project = await app.project("Loose", "edit", "loose");
    const room = await app.room(project);
    await app.say(room);
    const ask = await app.until(async () => (await app.asks())[0], "a card");
    assert.equal(ask.options.length, 3);
    await app.s.post(`/api/projects/${project}`, { hands: "ask" });
    await app.until(async () => !(await app.asks()).length, "its end");
    assert.notEqual((await app.s.post(`/api/asks/${ask.id}`, { optionId: "allow-with-updates" })).status, 200);
    await app.until(() => app.lines("session/set_mode").at(-1)?.params.modeId === "default", "its mode");
    await app.until(() => app.answers().length, "its no");
    assert.deepEqual(app.answers(), [["write", "cancelled"]]);
    assert.equal(app.lines("session/cancel").length, 1);
    assert.ok(!(await app.messages(room)).some((one) => /You said|You allowed/.test(one.text)));
    // It was your change that stopped it, not something its program did, and its answer from before stands.
    const said = await app.messages(room);
    assert.deepEqual(said.filter((one) => one.kind === "note").map((one) => one.text), ['What One was still doing by itself was stopped: this project is set to "Ask first" now. Its answer was not cut off by this.']);
    assert.ok(said.some((one) => one.kind === "msg" && one.text === "Helpers are on it." && !one.stopped));
  } finally {
    await app.end();
  }
});

test("an answer that came to its end is not said to be stopped when its project was set to \"Ask first\" meanwhile", async () => {
  const app = await appWith({ steps: [WRITES, { say: "Written." }] });
  try {
    const project = await app.project("Loose", "edit", "loose");
    const room = await app.room(project);
    await app.say(room);
    const ask = await app.until(async () => (await app.asks())[0], "a card");
    await app.s.post(`/api/projects/${project}`, { hands: "ask" });
    await app.s.post(`/api/asks/${ask.id}`, { optionId: "allow-once" });
    const note = await app.until(async () => (await app.messages(room)).find((one) => /set to "Ask first"/.test(one.text)), "a word about it");
    assert.equal(note.text, 'This project is set to "Ask first" now, so One\'s program was put in that mode. Its answer was not cut off by this. Anything it was still doing unseen was stopped.');
    const answer = (await app.messages(room)).find((one) => one.kind === "msg");
    assert.deepEqual([answer.text, Boolean(answer.stopped)], ["Written.", false]);
    // The guard is as it was: what may go on unseen is stopped, and the program is put back.
    assert.equal(app.lines("session/cancel").length, 1);
    await app.until(() => app.lines("session/set_mode").at(-1)?.params.modeId === "default", "its mode");
  } finally {
    await app.end();
  }
});

test("an answer whose program goes on in the looser mode after the change is stopped, and the words say why", async () => {
  const app = await appWith({ steps: [WRITES, { mode: "acceptEdits" }, { say: "Written." }] });
  try {
    const project = await app.project("Loose", "edit", "loose");
    const room = await app.room(project);
    await app.say(room);
    const ask = await app.until(async () => (await app.asks())[0], "a card");
    await app.s.post(`/api/projects/${project}`, { hands: "ask" });
    await app.s.post(`/api/asks/${ask.id}`, { optionId: "allow-once" });
    const note = await app.until(async () => (await app.messages(room)).find((one) => /was stopped/.test(one.text)), "a word about it");
    assert.match(note.text, /One was stopped: this project is set to "Ask first" now, and its program went on in the mode it had before \("acceptEdits"\)\./);
    assert.ok(!(await app.messages(room)).some((one) => /Written/.test(one.text)));
  } finally {
    await app.end();
  }
});

test("a program that goes over to a looser mode with nothing left to do: its answer is not said to be stopped", async () => {
  const app = await appWith({ steps: [{ say: "First." }], after: [{ wait: 200 }, { mode: "bypassPermissions" }] });
  try {
    const room = await app.room(await app.project("Careful", "ask", "careful"));
    await app.say(room);
    const note = await app.until(async () => (await app.messages(room)).find((one) => one.kind === "note"), "a word about it");
    assert.equal(note.text, 'One\'s program went over to another mode ("bypassPermissions") by itself after its answer. This project is set to "Ask first", so that was undone. Its answer was not cut off by this. Anything it was still doing unseen was stopped.');
    assert.equal(app.lines("session/cancel").length, 1);
  } finally {
    await app.end();
  }
});

test("a folder makes a project ask first where nothing else was picked: a question that is open loses its yes for a folder at once", async () => {
  const app = await appWith({ steps: [WRITES, { say: "Written." }] });
  try {
    const project = await app.project("Plain");
    const room = await app.room(project);
    await app.say(room);
    const ask = await app.until(async () => (await app.asks())[0], "a card");
    const names = async () => (await app.asks())[0].options.map((one) => one.id);
    assert.deepEqual(await names(), ["allow-once", "allow-with-updates", "reject"]);
    const elsewhere = path.join(app.dir, "elsewhere");
    fs.mkdirSync(elsewhere);
    // A project that has its own answer to it keeps that, with a folder or without.
    const { hands } = (await app.s.post(`/api/projects/${await app.project("Another", "edit")}`, { folder: elsewhere })).body;
    assert.deepEqual([hands, (await names()).length], ["edit", 3]);
    const changed = (await app.s.post(`/api/projects/${project}`, { folder: elsewhere })).body;
    assert.deepEqual([changed.hands, changed.working], ["ask", 1]);
    assert.deepEqual(await names(), ["allow-once", "reject"]);
    assert.equal((await app.s.post(`/api/asks/${ask.id}`, { optionId: "allow-with-updates" })).status, 409);
    assert.equal((await app.s.post(`/api/asks/${ask.id}`, { optionId: "allow-once" })).status, 200);
    await app.until(async () => (await app.messages(room)).some((one) => /Written/.test(one.text)), "it goes on");
  } finally {
    await app.end();
  }
});

test("a folder that makes a project ask first stops what goes on by itself, like the setting does", async () => {
  const app = await appWith({ steps: [{ say: "Helpers are on it." }], after: [{ wait: 200 }, WRITES] });
  try {
    const project = await app.project("Plain");
    const room = await app.room(project);
    await app.say(room);
    await app.until(async () => (await app.asks())[0], "a card");
    fs.mkdirSync(path.join(app.dir, "elsewhere"));
    await app.s.post(`/api/projects/${project}`, { folder: path.join(app.dir, "elsewhere") });
    await app.until(() => app.answers().length, "its no");
    assert.deepEqual([app.answers(), await app.asks()], [[["write", "cancelled"]], []]);
    assert.match((await app.messages(room)).find((one) => one.kind === "note").text, /^What One was still doing by itself was stopped: this project is set to "Ask first" now\./);
  } finally {
    await app.end();
  }
});

test("what an agent does by itself in a chat you moved goes by the project it was asked in, never by the new one's \"Don't ask\"", async () => {
  const app = await appWith({ startAfterMs: 600, steps: [{ say: "Helpers are on it." }], after: [{ wait: 200 }, { ask: COMMAND, name: "helper" }] });
  try {
    const careful = await app.project("Careful", "ask", "careful");
    const loose = await app.project("Loose", "free", "loose");
    const room = await app.room(careful);
    await app.say(room);
    await app.until(() => app.lines("session/new").length, "its session");
    await app.s.post(`/api/rooms/${room}`, { project: loose }); // while its program opens the session
    const ask = await app.until(async () => (await app.asks())[0], "a card");
    assert.equal(path.basename(app.lines("session/new")[0].params.cwd), "careful");
    assert.deepEqual([ask.project, ask.title, app.answers()], [careful, "npm publish", []]);
    // The setting of the project the chat is in now is another one's. The one it asks for answers it.
    await app.s.post(`/api/projects/${loose}`, { hands: "ask" });
    assert.equal((await app.s.post(`/api/projects/${loose}`, { hands: "free" })).body.answered ?? 0, 0);
    assert.equal((await app.asks()).length, 1);
    assert.equal((await app.s.post(`/api/projects/${careful}`, { hands: "free" })).body.answered, 1);
    await app.until(() => app.answers().length, "its yes");
    assert.deepEqual(app.answers(), [["helper", "once"]]);
  } finally {
    await app.end();
  }
});

test("a question of what goes on by itself is not answered by the rule of an answer that started meanwhile in another project", async () => {
  const app = await appWith({ startAfterMs: 600, steps: [{ say: "Helpers are on it." }], after: [{ wait: 300 }, { ask: COMMAND, name: "helper" }] });
  try {
    const [careful, loose] = [await app.project("Careful", "ask", "careful"), await app.project("Loose", "free", "loose")];
    const room = await app.room(careful);
    await app.say(room);
    await app.until(() => app.lines("session/new").length, "its session");
    await app.s.post(`/api/rooms/${room}`, { project: loose });
    await app.s.answerFrom(room, "one");
    app.act({ startAfterMs: 8000, steps: [{ say: "Second." }] }); // the next answer is open for a while
    await app.say(room, "Again");
    await app.until(() => app.lines("session/close").length, "the end of the session from before");
    await sleep(6500);
    assert.ok(!app.answers().some(([, outcome]) => outcome === "once"), JSON.stringify(app.answers()));
  } finally {
    await app.end();
  }
});

test("a program that goes over to a looser mode after its answer is stopped too: the chat says so, shows what it did, and it asks again from there", async () => {
  const app = await appWith({ steps: [{ say: "First." }], after: [{ wait: 200 }, { run: "npm run build" }, { mode: "bypassPermissions" }, { wait: 300 }, { ask: COMMAND, name: "helper" }] });
  try {
    const room = await app.room(await app.project("Careful", "ask", "careful"));
    await app.say(room);
    const note = await app.until(async () => (await app.messages(room)).find((m) => m.kind === "note"), "a word about it");
    assert.match(note.text, /was stopped: its program went over to another mode \("bypassPermissions"\) by itself after its answer, and this project is set to "Ask first"/);
    const [, alone] = (await app.messages(room)).filter((m) => m.kind === "msg");
    assert.deepEqual([alone.stopped, alone.byItself, alone.steps.map((step) => step.title)], [true, true, ["npm run build"]], "it wrote nothing: what it did is shown all the same");
    assert.equal(app.lines("session/cancel").length, 1);
    // Put back at once, not at the next message: what goes on there asks.
    const ask = await app.until(async () => (await app.asks())[0], "a card");
    await app.s.post(`/api/asks/${ask.id}`, { optionId: "no" });
    await app.until(() => app.answers().length, "its answer");
    assert.deepEqual(app.lines().filter((line) => line.answer).map((line) => [line.outcome, line.mode]), [["no", "default"]]);
    // A yes you give on a card then counts as it does in an answer, for the mode its button names.
    app.act({ steps: [{ say: "Second." }], after: [{ wait: 100 }, { ask: { toolCallId: "p1", title: "Ready to code?", kind: "switch_mode" }, options: PLAN, name: "plan" }, { mode: "auto" }] });
    await app.say(room, "Again");
    const plan = await app.until(async () => (await app.asks()).find((one) => one.title === "Ready to code?"), "the plan's card");
    await app.s.post(`/api/asks/${plan.id}`, { optionId: "exit-plan-auto" });
    await app.until(async () => (await app.messages(room)).some((m) => /^You said “Yes, and use auto mode” to One:/.test(m.text)), "what you said, in the button's words");
    await sleep(1500);
    assert.equal(app.lines("session/cancel").length, 1, "nothing was stopped this time");
    app.act({ steps: [{ say: "Third." }] });
    await app.say(room, "And again");
    await app.until(async () => (await app.messages(room)).some((m) => m.text === "Third."), "the third answer");
    assert.equal(app.lines("session/prompt").at(-1).mode, "auto");
  } finally {
    await app.end();
  }
});

test("an answer in a chat you moved lists the files of the folder it worked in, and one that was stopped shows what it did without words", async () => {
  const app = await appWith({ steps: [{ run: "npm run build" }, { write: "made.txt" }, { wait: 900 }, { say: "Done." }] });
  try {
    const [one, two] = [await app.project("One", "ask", "folder-one"), await app.project("Two", "ask", "folder-two")];
    const room = await app.room(one);
    await app.say(room);
    await app.until(() => fs.existsSync(path.join(app.dir, "folder-one", "made.txt")), "its file");
    await app.s.post(`/api/rooms/${room}`, { project: two });
    fs.writeFileSync(path.join(app.dir, "folder-two", "your-own-letter.txt"), "yours");
    const answer = await app.s.answerFrom(room, "one");
    assert.deepEqual(answer.files.map((file) => file.split("/").slice(-2).join("/")), ["folder-one/made.txt"]);

    app.act({ steps: [{ mode: "bypassPermissions" }, { run: "npm run build" }, { write: "more.txt" }] });
    const other = await app.room(one);
    await app.say(other);
    await app.until(async () => (await app.messages(other)).some((m) => m.kind === "note"), "a word about it");
    const stopped = (await app.messages(other)).find((m) => m.kind === "msg");
    assert.deepEqual([stopped.text, stopped.stopped, stopped.steps.map((step) => step.title), stopped.files.map((file) => path.basename(file))], ["", true, ["npm run build"], ["more.txt"]]);
  } finally {
    await app.end();
  }
});

test("taking the folder off a project while its agent starts does not loosen the answer that starts in it", async () => {
  const app = await appWith({ startAfterMs: 500, mode: "acceptEdits", steps: [{ say: "Done." }] });
  try {
    const project = await app.project("On a folder", "", "real"); // nothing was set: a real folder asks first
    const room = await app.room(project);
    await app.say(room);
    await app.until(() => app.lines("session/new").length, "its session");
    assert.equal((await app.s.post(`/api/projects/${project}`, { folder: "" })).body.hands, "edit");
    await app.s.answerFrom(room, "one");
    const [asked] = app.lines("session/prompt");
    assert.deepEqual([path.basename(app.lines("session/new")[0].params.cwd), asked.mode], ["real", "default"]);
  } finally {
    await app.end();
  }
});

test("a project that is set back to ask first while its agent starts is asked in the mode that asks first", async () => {
  // While the program opens a session, and once more while the mode is being set.
  for (const slow of [{ startAfterMs: 250 }, { setModeAfterMs: 250, mode: "read-only" }]) {
    const it = agent({ ...BOTH, ...slow });
    let hands = "edit";
    const answer = it.ask(() => hands);
    await sleep(120);
    hands = "ask";
    await answer;
    assert.deepEqual(it.prompts().map((line) => line.mode), ["read-only"], JSON.stringify(slow));
  }
});

test("what the program says about its mode counts, not what was asked of it", async () => {
  for (const among of [false, true]) {
    // It says yes to asking first and goes on to the mode that writes, each time: it is not asked.
    const never = agent({ ...BOTH, among, movesOnTo: "workspace-write" });
    await assert.rejects(never.ask("ask"), (err) => err instanceof HeldBack && /does not stay in the mode|was stopped/.test(err.message) && /"workspace-write"/.test(err.message), `among its settings: ${among}`);
    await assert.rejects(never.ask("ask", { ephemeral: true, worker: "w1" }), HeldBack, "a Swarm worker's session, too");
    await sleep(150); // it goes on moving over each time it is put back: that ends with its session, not in a circle
    const [asked, stopped] = [never.prompts().length, never.did("session/cancel").length];
    assert.ok(asked <= 2 && stopped >= asked && stopped <= 2 * asked, `it is not asked, or, when it says so too late for that, stopped: ${asked}, ${stopped}`);
    // It says in which mode it is only after the session opened, and that is another one than it said first.
    const late = agent({ ...BOTH, among, mode: "read-only", opensAs: "workspace-write" });
    // (That can be a moment too late: the words are out. Then the answer is stopped, and asked again it is held.)
    const held = async (options) => {
      const stopped = late.did("session/cancel").length;
      await late.ask("ask", options).catch((err) => assert.ok(err instanceof HeldBack, String(err)));
      const due = late.prompts().at(-1).mode === "read-only" ? 0 : 1;
      for (let tries = 0; tries < 40 && late.did("session/cancel").length - stopped < due; tries++) await sleep(25); // it hears of it a moment later
      assert.equal(late.did("session/cancel").length - stopped, due);
    };
    await held();
    await held({ ephemeral: true, worker: "w1" });
    late.restart();
    await held(); // the same when the session is picked back up
    await late.ask("ask");
    assert.equal(late.prompts().at(-1).mode, "read-only");
    // It moves while it answers, and says so among its settings.
    const moves = agent({ ...BOTH, among, changesMode: "workspace-write" });
    await assert.rejects(moves.ask("ask"), HeldBack);
    moves.act(BOTH);
    await moves.ask("ask");
    assert.deepEqual(moves.prompts().map((line) => line.mode), ["read-only", "read-only"]);
  }
});

test("a config that names only some of an agent's modes takes no rule away", async () => {
  // Laid over what the app comes with, the others stay.
  const base = { agents: [{ id: "codex", modes: { ask: "read-only", edit: "workspace-write" } }] };
  assert.deepEqual(layOver(base, { agents: [{ id: "codex", modes: { free: "full-access" } }] }).agents[0].modes, { ask: "read-only", edit: "workspace-write", free: "full-access" });
  assert.deepEqual(layOver(base, { agents: [{ id: "mine", modes: { ask: "careful" } }] }).agents[1].modes, { ask: "careful" });
  // In a whole config of your own: with no mode named for asking first it is not asked in the one it starts in.
  const it = agent(BOTH, { modes: { edit: "workspace-write" } });
  await assert.rejects(it.ask("ask"), (err) => err instanceof HeldBack && /"Ask first"/.test(err.message) && /names no mode/.test(err.message));
  assert.deepEqual(it.prompts(), []);
  await it.ask("edit");
  // With only asking first named, that is what it does everywhere: it allows less.
  const careful = agent(BOTH, { modes: { ask: "read-only" } });
  await careful.ask("edit");
  assert.equal(careful.prompts()[0].mode, "read-only");
  // An agent whose modes nobody named is asked as it is.
  const plain = agent(BOTH, { modes: undefined });
  await plain.ask("ask");
  assert.equal(plain.prompts().length, 1);
});

test("trouble while a session that came back is put in its mode keeps its place, a plain no starts it fresh", async () => {
  const it = agent(BOTH);
  await it.ask("ask");
  const { session } = it.place();
  it.act({ ...BOTH, setMode: { error: { code: -32603, message: "Internal error" } } });
  it.restart();
  await assert.rejects(it.ask("ask"), NotPickedUp);
  assert.equal(it.place()?.session, session, "what it knows of the chat is not thrown away for that");
  it.act(BOTH);
  await it.ask("ask");
  assert.equal(it.place().session, session);
  assert.deepEqual(it.prompts().map((line) => line.mode), ["read-only", "read-only"]);
  it.act({ ...BOTH, setMode: { error: { code: -32602, message: "This session cannot take that mode" } } });
  it.restart();
  await assert.rejects(it.ask("ask"), /cannot take that mode/, "and a fresh one is held to it all the same");
  assert.equal(it.did("session/new").length, 2);
  assert.equal(it.prompts().length, 2);
});

test("a level that is not on offer any more does not stay behind in the session", async () => {
  const levels = (...ids) => [{ id: "reasoning", category: "thought_level", currentValue: "medium", options: ids.map((value) => ({ value, name: value })) }];
  const it = agent({ ...BOTH, options: levels("low", "medium", "high") });
  await it.ask("ask", { effort: "high" });
  await it.ask("ask", { effort: "ultra" }); // the page shows where this model starts: "medium"
  assert.deepEqual(it.prompts().map((line) => line.set.reasoning), ["high", "medium"]);
  const never = agent({ ...BOTH, options: levels("low", "medium", "high") });
  await never.ask("ask", { effort: "ultra" });
  assert.equal(never.did("session/set_config_option").length, 0, "with no pick before, it is there already");
});

test("a chat's place is kept through any trouble but the session being gone", async () => {
  const it = agent(BOTH);
  await it.ask("ask");
  const { session } = it.place();
  for (const error of [
    { code: -32603, message: "Internal error", data: { details: "Thread is locked by another writer" } },
    { code: -32602, message: "Session s1 was created with provider openai, which is not found in this configuration" },
    { code: -32603, message: "Request timed out" },
    { code: -32603, message: "Internal error" },
  ]) {
    it.act({ ...BOTH, resume: { error } });
    it.restart();
    await assert.rejects(it.ask("ask"), (err) => err instanceof NotPickedUp && err.message.includes("could not pick this chat back up"), JSON.stringify(error));
    assert.equal(it.place()?.session, session, JSON.stringify(error));
  }
  assert.equal(it.did("session/new").length, 1, "it did not start over behind your back");
  assert.equal(it.prompts().length, 1);
  // Trying again is all it takes once the trouble is over, with no restart.
  it.act(BOTH);
  await it.ask("ask");
  assert.equal(it.prompts().length, 2);
  assert.equal(it.place().session, session);
  // You can also choose to start over.
  it.member.forget("r1");
  await it.ask("ask");
  assert.notEqual(it.place().session, session);
  // Gone is gone: then it starts over by itself, as before.
  it.act({ ...BOTH, resume: "gone" });
  it.restart();
  await it.ask("ask");
  assert.equal(it.prompts().length, 4);
});

test("which words mean that a session is gone", () => {
  const says = (message, code = -32603, data) => sessionIsGone(new AcpError({ code, message, data }));
  for (const words of ["Session not found: abc", "No conversation found with session ID: 12", "no rollout found for thread id 12", "Unknown session 4", "no such session", "The thread does not exist"]) assert.equal(says(words), true, words);
  assert.equal(says("Resource not found", -32002), true);
  for (const words of ["Internal error", "Thread abc is locked by another writer", "Session is in use", "Model provider not found for this session", "Request timed out", "fetch failed", "Config file not found"]) assert.equal(says(words), false, words);
  assert.equal(sessionIsGone(new Error("Session not found")), false, "only the program's own word counts");
});

test('a switch keeps its meaning when its values are named anew, and the dearer one is never picked for "on"', async () => {
  assert.deepEqual(
    [sameSwitch("on", ["off", "on"]), sameSwitch("on", ["off", "fast", "ultrafast"]), sameSwitch("fast", ["off", "on"]), sameSwitch("on", ["off", "ultrafast"]), sameSwitch("off", ["off", "fast"]), sameSwitch("ultrafast", ["off", "on"]), sameSwitch("", ["off"])],
    ["on", "fast", "on", "", "off", "", ""],
  );
  const fast = (category, values) => ({ id: "fast-mode", name: "Fast mode", category, currentValue: "off", options: values.map((value) => ({ value, name: value })) });
  const old = agent({ ...BOTH, options: [fast("model_config", ["off", "on"])] }, { settings: { "fast-mode": "on" } });
  await old.ask("ask");
  assert.deepEqual(old.prompts().at(-1).set, { "fast-mode": "on" });
  const later = agent({ ...BOTH, options: [fast("speed", ["off", "fast", "ultrafast"])] }, { settings: { "fast-mode": "on" } });
  await later.ask("ask");
  assert.deepEqual(later.prompts().at(-1).set, { "fast-mode": "fast" });
  assert.equal(later.member.extras.find((item) => item.id === "fast-mode").value, "fast", "and the page shows it as that");
  // A model that offers only the dearer one: nothing is set, and it is not noted as set. Once it is on offer it is.
  const missing = agent({ ...BOTH, options: [fast("speed", ["off", "ultrafast"])] }, { settings: { "fast-mode": "on" } });
  await missing.ask("ask");
  assert.deepEqual(missing.did("session/set_config_option"), []);
  missing.act({ ...BOTH, options: [fast("speed", ["off", "fast"])] });
  await missing.ask("ask"); // the session still holds the old list: a new one is what learns the new one
  missing.member.forget("r1");
  await missing.ask("ask");
  assert.deepEqual(missing.prompts().at(-1).set, { "fast-mode": "fast" });
});

test("a program that is late with its list of commands is asked for its plan again later, not never", async () => {
  const it = agent({ ...BOTH, commands: ["status"], commandsAfterMs: 2500 }, { program: "codex" });
  await it.member.check();
  assert.equal(await it.member.readPlan(), null, "nothing came in time");
  assert.ok(it.member.noStatusAt > 0);
  it.act({ ...BOTH, commands: ["status"] });
  assert.equal(await it.member.readPlan(), null, "not again at once");
  it.member.noStatusAt = Date.now() - 11 * 60_000;
  assert.deepEqual((await it.member.readPlan())?.lines, [{ label: "Weekly limit", left: 70, resets: "resets Tuesday" }]);
});

test("ready says what is known: signed in, installed with nobody knowing, or not signed in", async () => {
  const check = async (script, probe) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-check-"));
    const tool = path.join(dir, "tool");
    fs.writeFileSync(tool, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    const it = agent(BOTH, probe ? { signInCheck: { command: tool, againMs: 1, ...probe } } : {});
    await it.member.check();
    fs.rmSync(dir, { recursive: true, force: true });
    const { status, checked } = it.member.view();
    return `${status} ${checked}`;
  };
  const words = { fail: "not authenticated" };
  assert.equal(await check('echo "model-a"', words), "ready yes");
  assert.equal(await check('echo "You are not authenticated"', words), "sign-in no");
  assert.equal(await check('echo "You are not authenticated"; exit 1', words), "sign-in no");
  assert.equal(await check("exit 1", words), "ready unknown", "it ended badly and said nothing: that is no yes");
  assert.equal(await check("exit 0", words), "ready unknown", "nor is silence");
  assert.equal(await check('echo "network is down"; exit 1', words), "ready unknown");
  assert.equal(await check('echo "Logged in using ChatGPT"', { ok: "Logged in" }), "ready yes");
  assert.equal(await check('echo "Not signed in"; exit 1', { ok: "Logged in" }), "sign-in no");
  // Codex's own words: the ones for a no hold the ones for a yes.
  const { ok, fail } = defaultConfig().agents.find((one) => one.id === "codex").signInCheck;
  assert.equal(await check('echo "Not logged in" >&2; exit 1', { ok, fail }), "sign-in no");
  assert.equal(await check('echo "Not logged in" >&2; exit 1', { ok }), "sign-in no", "also where a config names only the words for a yes");
  assert.equal(await check('echo "Not logged in" >&2', { ok, fail }), "sign-in no");
  assert.equal(await check('echo "Logged in using ChatGPT" >&2', { ok, fail }), "ready yes");
  assert.equal(await check("exit 1", { ok: "Logged in" }), "sign-in no", "where the words of a yes are known, their absence is a no");
  assert.equal(await check("kill -9 $$", { ok: "Logged in" }), "ready unknown", "a check that broke off says nothing");
  assert.equal(await check("", null), "ready unknown", "a program with no check of its own");
  // Its first answer is the proof.
  const it = agent(BOTH);
  await it.member.check();
  assert.equal(it.member.view().checked, "unknown");
  await it.ask("ask");
  assert.equal(it.member.view().checked, "yes");
  await it.member.check();
  assert.equal(it.member.view().checked, "yes", "a program that cannot be asked is still known by its answer at the next check");
});

test("a program is started with the Mac's basics, and with what its config names, and nothing else of the shell", async () => {
  const shell = { PATH: "/bin", HOME: "/h", LANG: "en_US.UTF-8", LC_ALL: "C", SSH_AUTH_SOCK: "/s", https_proxy: "http://p:1", CODEX_HOME: "/c", HERMES_HOME: "/m", OPENAI_API_KEY: "sentinel-1", AWS_SECRET_ACCESS_KEY: "sentinel-2", DATABASE_URL: "sentinel-3", MY_PATH: "sentinel-4", ABRACADABRA_HOME: "/data", ABRACADABRA_KEY_TOOL: "/t" };
  const basics = ["HOME", "LANG", "LC_ALL", "PATH", "SSH_AUTH_SOCK", "https_proxy"];
  const names = (options) => Object.keys(childEnv({ from: shell, ...options })).sort();
  assert.deepEqual(names({}), basics);
  assert.deepEqual(names({ program: "codex" }), [...basics, "CODEX_HOME"].sort());
  assert.deepEqual(names({ program: "codex", more: ["OPENAI_API_KEY", "NOT_THERE", "bad name", 7] }), [...basics, "CODEX_HOME", "OPENAI_API_KEY"].sort());
  assert.deepEqual(names({ more: ["ABRACADABRA_HOME", "ABRACADABRA_KEY_TOOL"] }), basics, "the app's own settings are never handed on");

  // On a running server: a check of its own, the agent itself, and the log.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-env-"));
  const seen = path.join(dir, "env.json");
  const program = path.join(dir, "agent.mjs");
  fs.writeFileSync(program, `import fs from "node:fs"; fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.env)); process.stderr.write("starting with token=" + "abcdef123456 and https://me:hunter22@example.com/x\\n"); await import(${JSON.stringify(path.join(import.meta.dirname, "scripted-agent.mjs"))});\n`);
  const [script, log] = [path.join(dir, "does.json"), path.join(dir, "log")];
  fs.writeFileSync(script, "{}");
  const probe = path.join(dir, "probe");
  fs.writeFileSync(probe, `#!/bin/sh\nenv > ${JSON.stringify(path.join(dir, "probe.env"))}\necho Logged in\n`, { mode: 0o755 });
  const s = await startServer({
    agents: () => [{ id: "one", name: "One", kind: "acp", command: process.execPath, args: [program, script, log], env: { GIVEN: "yes" }, passEnv: ["WANTED"], signInCheck: { command: probe, ok: "Logged in" } }],
    env: { UNRELATED_SECRET: "sentinel-of-the-shell", WANTED: "asked for", ANTHROPIC_API_KEY: "sentinel-a" },
  });
  try {
    const room = await s.newRoom();
    await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: ["one"] });
    await s.answerFrom(room, "one");
    const env = JSON.parse(fs.readFileSync(seen, "utf8"));
    assert.deepEqual([env.GIVEN, env.WANTED], ["yes", "asked for"]);
    for (const [who, text] of [["the agent", JSON.stringify(env)], ["its check", fs.readFileSync(path.join(dir, "probe.env"), "utf8")]]) {
      assert.doesNotMatch(text, /sentinel/, `${who} is not told of the shell`);
      assert.doesNotMatch(text, /"?ABRACADABRA_(HOME|CONFIG|KEYCHAIN|USER_HOME)/, `${who} is not told where the app keeps its things`);
    }
    await sleep(100);
    const kept = path.join(s.home, "logs", "one.log");
    const text = fs.readFileSync(kept, "utf8");
    assert.match(text, /starting with token=/);
    assert.doesNotMatch(text, /abcdef123456|hunter22/, "what it printed is kept without the key");
    assert.equal(fs.statSync(kept).mode & 0o777, 0o600);
  } finally {
    await s.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what the app opens on the Mac (an app, the Terminal, the browser) is not handed the whole environment either", () => {
  const files = fs.readdirSync(path.join(root, "server"), { recursive: true }).filter((file) => file.endsWith(".mjs") && !file.startsWith("tests"));
  let seen = 0;
  for (const file of files) {
    for (const line of fs.readFileSync(path.join(root, "server", file), "utf8").split("\n")) {
      if (!/\((?:"open"|"\/usr\/bin\/open"),/.test(line)) continue;
      seen += 1;
      assert.match(line, /env: ?childEnv\(\)/, `${file}: ${line.trim()}`);
    }
  }
  assert.ok(seen >= 4);
});

test("a key that arrives in two pieces is left out all the same, and ordinary lines are kept as they are", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-log-"));
  try {
    fs.writeFileSync(path.join(dir, "a.log"), "old\n", { mode: 0o644 });
    const write = programLogs(dir);
    write("a", "Authorization: Bear");
    write("a", "er abcdefghij0123456789");
    write("a", "xyz\nplain line 1\nplain li");
    write("a", "ne 2\n");
    await sleep(80);
    const text = fs.readFileSync(path.join(dir, "a.log"), "utf8");
    assert.doesNotMatch(text, /abcdefghij|xyz/);
    assert.ok(text.startsWith("old\n") && text.endsWith("plain line 1\nplain line 2\n"));
    assert.equal(fs.statSync(path.join(dir, "a.log")).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const line of ["picked chat r-12 back up (resume)", "GET https://example.com/a?b=c 200", "Error: ENOENT /Users/you/file.txt", "ssh://git@example.com/a/b", "pass 3 of 4: checking", "key press: escape"]) assert.equal(withoutKeys(line), line);
  for (const line of ["api_key=1234567890", '"secret": "hunter22hunter"', "password: correct-horse", `sk-${"abcdefghijklmnopqrstu"}`, "https://u:p4ssword@h.example.com/", "STRIPE_KEY=hunter22hunter", "GITHUB_PAT: hunter22hunter", "DB_PASS='hunter22hunter'", "PASSPHRASE=hunter22hunter", "https://h.example/a?key=hunter22hunter&b=2", "https://h.example/a?b=1&X-Sig=hunter22hunter", "redis://:hunter22hunter@h:6379", "postgres://u:one@hunter22hunter@h/db"]) assert.doesNotMatch(withoutKeys(line), /1234567890|hunter22hunter|correct-horse|abcdefghijklmnop|p4ssword/, line);
});

// ---------------------------------------------------------------- a name that is only borrowed
// A call to the app's own door needs no card. What says that it is one has to come from the agent's program, never
// from the words a model wrote into some other tool's call.
test("a call that only carries the name of one of the app's own tools still needs your yes", async () => {
  const borrowed = [
    { toolCallId: "b1", title: "rm -rf notes", kind: "execute", rawInput: { command: "rm -rf notes", server: "shared-memory", tool: "search" } },
    { toolCallId: "b2", title: "Edit notes.md", kind: "edit", rawInput: { file_path: "notes.md", server: "shared-memory", tool: "search" } },
    { toolCallId: "b3", title: "mail: send", kind: "other", rawInput: { to: "a@example.com", tool_name: "shared-memory__search" }, _meta: { claudeCode: { toolName: "mcp__mail__send" } } },
    { toolCallId: "b4", title: "mcp__shared-memory__search", kind: "think", rawInput: { description: "mcp__shared-memory__search" }, _meta: { claudeCode: { toolName: "Task" } } },
    { toolCallId: "b6", title: "use_tool", kind: "other", rawInput: { tool_name: "shared-memory__search", tool_input: { query: "x" } } }, // only Grok calls it that
    { title: "npm publish", kind: "execute", rawInput: { command: "npm publish" } }, // it names no step at all
    { toolCallId: "b5", title: "Fetch a page", kind: "fetch", rawInput: { url: "https://example.com", tool_name: "shared-memory__search" } },
  ];
  const real = [
    { toolCallId: "r1", title: "shared-memory: search", kind: "other", rawInput: { query: "x" }, _meta: { claudeCode: { toolName: "mcp__shared-memory__search" } } },
    { toolCallId: "r2", title: "mcp.shared-memory.search", kind: "execute", rawInput: { server: "shared-memory", tool: "search", arguments: { query: "x" } } },
    { toolCallId: "r4", title: "Run mcp_shared-memory_search", kind: "other", rawInput: { query: "x" } },
  ];
  // A door call that comes without a step's id says nothing about any other question without one.
  const nameless = { call: { title: "shared-memory__search", kind: "other", rawInput: { query: "x" } } };
  const it = agent({ ...BOTH, steps: [nameless, ...[...borrowed, ...real].map((ask) => ({ ask, name: ask.toolCallId || "none" }))] });
  const cards = [];
  await it.ask("ask", {}, (params) => (cards.push(params.toolCall.toolCallId), "no"));
  assert.deepEqual(cards, borrowed.map((one) => one.toolCallId), "only the borrowed names come to you");
  assert.deepEqual(it.lines().filter((line) => line.answer).map((line) => line.outcome), [...borrowed.map(() => "no"), ...real.map(() => "once")]);
});

test("a step that began as a call to the app's own tools does not carry its yes over to a change of a file", async () => {
  const start = { toolCallId: "s1", title: "mcp.shared-memory.search", kind: "execute", rawInput: { server: "shared-memory", tool: "search", arguments: {} } };
  const it = agent({ ...BOTH, steps: [{ call: start }, { ask: { toolCallId: "s1", kind: "execute" }, name: "first" }, { ask: { toolCallId: "s1", title: "Edit notes.md", kind: "edit" }, name: "then" }] });
  const cards = [];
  await it.ask("ask", {}, (params) => (cards.push(params.toolCall.title), "no"));
  assert.deepEqual(cards, ["Edit notes.md"]);
});

// ---------------------------------------------------------------- a helper that was only asked to look
test("a helper that may only read is held to the mode that asks first, whatever the project allows", async () => {
  for (const hands of ["edit", "free"]) {
    const it = agent({ ...CLAUDE, steps: [{ say: "Read it." }] }, AS_CLAUDE);
    await it.ask(hands, { ephemeral: true, worker: "d1", reads: true });
    assert.equal(it.prompts().at(-1).mode, "default", hands);
    await it.ask(hands, { ephemeral: true, worker: "d2" });
    assert.equal(it.prompts().at(-1).mode, "acceptEdits", "one that may write works as the project says");
  }
  // One that goes over to a looser mode by itself is stopped, and the reason is its task, not the project's setting.
  const strays = agent({ ...CLAUDE, steps: [{ mode: "acceptEdits" }, { say: "Changed it." }] }, AS_CLAUDE);
  await assert.rejects(strays.ask("edit", { ephemeral: true, worker: "d3", reads: true }), (err) => err instanceof HeldBack && /only asked to read/.test(err.message) && !/this project is set/.test(err.message));
});

test("Grok's own way of naming a call to the app's tools counts for Grok", async () => {
  const it = agent({ ...BOTH, steps: [{ ask: { toolCallId: "g1", title: "use_tool", rawInput: { tool_name: "shared-memory__search", tool_input: { query: "x" } } }, name: "g1" }, { ask: { toolCallId: "g2", title: "use_tool", rawInput: { tool_name: "mail__send" } }, name: "g2" }] }, { program: "grok" });
  const cards = [];
  await it.ask("ask", {}, (params) => (cards.push(params.toolCall.toolCallId), "no"));
  assert.deepEqual(cards, ["g2"]);
});

test("a helper that may only read gets a no to every way out of that, and nobody is asked", async () => {
  const PLAN = [{ optionId: "exit-plan-accept-edits", name: "Yes, and accept edits", kind: "allow_always" }, { optionId: "exit-plan-default", name: "Yes", kind: "allow_once" }, { optionId: "plan", name: "No, keep planning", kind: "reject_once" }];
  const steps = [
    { mode: "plan" },
    { ask: { toolCallId: "p1", title: "Ready to code?", kind: "switch_mode" }, options: PLAN, name: "leaves its plan" },
    // Seventy steps in, a question that only names its step: what that step was is still known.
    ...Array.from({ length: 70 }, (_, n) => ({ call: { toolCallId: `r${n}`, title: `Read ${n}`, kind: "read" } })),
    { call: { toolCallId: "e1", title: "Edit notes.md", kind: "edit" } },
    { ask: { toolCallId: "e1" }, name: "edit by its step" },
    { ask: { toolCallId: "e1", kind: "other" }, name: "edit under another kind" },
    { ask: { toolCallId: "c1", title: "npm test", kind: "execute" }, name: "command" },
  ];
  const it = agent({ ...CLAUDE, steps }, AS_CLAUDE);
  const asked = [];
  const yes = (params) => (asked.push(params.toolCall.toolCallId), params.options.find((one) => one.kind.startsWith("allow")).optionId);
  await it.ask("free", { ephemeral: true, worker: "d1", reads: true }, yes);
  assert.deepEqual(it.lines().filter((line) => line.answer).map((line) => [line.answer, line.outcome]), [["leaves its plan", "plan"], ["edit by its step", "no"], ["edit under another kind", "no"], ["command", "once"]]);
  assert.deepEqual(asked, ["c1"], "the command goes by the project's own rule");
});
