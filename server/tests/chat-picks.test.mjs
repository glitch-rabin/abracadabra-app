// A model and effort picked in one chat stay in that chat; another chat uses the agent's own. The same goes for a
// program's own switch (Claude's Ultracode and Fast, Codex's Fast mode).
// Clearing a chat's pick puts it back on the agent's own. Auto is the program's own model,
// even when the agent has a saved one.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "./helpers.mjs";

let s;
let modelServer;
let log;
// A program's own switch, as Codex's "Fast mode" (and Claude's "Ultracode") are.
const FAST = { id: "fast-mode", name: "Fast mode", description: "1.5x speed, increased usage", now: "off", options: [{ value: "off", name: "Off" }, { value: "on", name: "On" }] };

before(async () => {
  modelServer = await fakeModelServer(["qwen"]);
  s = await startServer({
    agents: (dir) => {
      log = path.join(dir, "codex.jsonl");
      return [
        fakeAgent("codex", log, { models: "option", levelsSmall: "low:Low,medium:Medium", extra: FAST }),
        { id: "local", name: "Local", kind: "openai", baseUrl: modelServer.baseUrl, model: "qwen" },
      ];
    },
  });
  await s.post("/api/agents/codex/model", { model: "small" });
  await s.post("/api/agents/codex/effort", { effort: "low" });
});

after(async () => {
  await s?.stop();
  modelServer?.stop();
});

const chat = async (fields) => {
  const project = (await s.post("/api/projects", { name: `Chat ${Math.random().toString(36).slice(2, 6)}` })).body.id;
  return (await s.post("/api/rooms", { project, ...fields })).body.id;
};

const ask = async (room, text) => {
  const beforeCount = (await s.get(`/api/rooms/${room}/messages`)).body.filter((m) => m.from === "codex").length;
  await s.post(`/api/rooms/${room}/messages`, { text, to: ["codex"] });
  return s.answerFrom(room, "codex", beforeCount);
};

const agentNow = async (id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);

const until = async (fn) => {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const got = await fn();
    if (got) return got;
    await new Promise((done) => setTimeout(done, 50));
  }
  return fn();
};

const said = (words) => s.lines(log).findLast((line) => line.prompt && line.prompt.some((b) => (b.text || "").includes(words)));

test("a model and effort picked in a chat answer there; another chat answers on the agent's own", async () => {
  const a = await chat({ mode: "one", oneAgent: "codex", picks: { codex: { model: "big", effort: "high" } } });
  const b = await chat({ mode: "one", oneAgent: "codex" });
  await ask(a, "In A");
  await ask(b, "In B");
  assert.deepEqual([said("In A").model, said("In A").effort], ["big", "high"]);
  assert.deepEqual([said("In B").model, said("In B").effort], ["small", "low"]);
  assert.equal((await agentNow("codex")).model, "small", "the agent's own pick is untouched");
});

test("clearing a chat's pick puts that chat back on the agent's own model and effort", async () => {
  const a = await chat({ mode: "one", oneAgent: "codex", picks: { codex: { model: "big", effort: "high" } } });
  await ask(a, "Before");
  await s.post(`/api/rooms/${a}`, { picks: {} });
  await ask(a, "After");
  assert.deepEqual([said("After").model, said("After").effort], ["small", "low"]);
});

test("Auto in a chat is the program's own model, also when the agent has a saved one", async () => {
  const a = await chat({ mode: "one", oneAgent: "codex", picks: { codex: { model: "auto" } } });
  await ask(a, "On auto");
  assert.deepEqual([said("On auto").model, said("On auto").effort], ["big", "low"]);
});

test("the list of models carries each model's own effort levels, and names the program's own", async () => {
  const body = await until(async () => {
    const b = (await s.get("/api/agents/codex/models")).body;
    return b.models.find((x) => x.id === "big")?.efforts?.length ? b : null;
  });
  assert.deepEqual(body.models.find((x) => x.id === "small").efforts.map((l) => l.id), ["low", "medium"]);
  assert.deepEqual(body.models.find((x) => x.id === "big").efforts.map((l) => l.id), ["low", "medium", "high"]);
  assert.deepEqual([body.current, body.own], ["small", "big"]);
  assert.equal((await s.get("/api/agents/local/models")).status, 200, "a chat model has no levels, and its list still reads");
});

const fastIn = (words) => said(words)["fast-mode"];

test("a switch flipped in a chat is used there; another chat follows the agent's own", async () => {
  const a = await chat({ mode: "one", oneAgent: "codex", picks: { codex: { settings: { "fast-mode": "on" } } } });
  const b = await chat({ mode: "one", oneAgent: "codex" });
  await ask(a, "Switch in A");
  await ask(b, "Switch in B");
  assert.deepEqual([fastIn("Switch in A"), fastIn("Switch in B")], ["on", "off"]);
  assert.equal((await agentNow("codex")).extras.find((x) => x.id === "fast-mode").value, "off", "the agent's own is untouched");
});

test("a chat's switch, cleared, goes back to where the program starts it when the agent has none of its own", async () => {
  const a = await chat({ mode: "one", oneAgent: "codex", picks: { codex: { settings: { "fast-mode": "on" } } } });
  await ask(a, "Chat says on");
  await s.post(`/api/rooms/${a}`, { picks: {} });
  await ask(a, "Back to the program's own");
  assert.deepEqual([fastIn("Chat says on"), fastIn("Back to the program's own")], ["on", "off"]);
});

test("a chat keeps only switches with short plain names and values", async () => {
  const a = await chat({ mode: "one", oneAgent: "codex" });
  const junk = { "fast-mode": "on", "": "x", deep: { on: 1 }, ["x".repeat(41)]: "on", long: "y".repeat(41), "with space": "on" };
  const saved = (await s.post(`/api/rooms/${a}`, { picks: { codex: { model: "big", settings: junk } } })).body;
  assert.deepEqual(saved.picks, { codex: { model: "big", settings: { "fast-mode": "on" } } });
  const none = (await s.post(`/api/rooms/${a}`, { picks: { codex: { settings: { "": "" } } } })).body;
  assert.equal(none.picks, undefined, "a pick with nothing left in it is not kept");
});

test("a chat's switch wins over the agent's own; cleared, the chat follows the agent's own again", async () => {
  await s.post("/api/agents/codex/setting", { id: "fast-mode", value: "on" });
  try {
    const a = await chat({ mode: "one", oneAgent: "codex", picks: { codex: { settings: { "fast-mode": "off" } } } });
    await ask(a, "The chat says off");
    await s.post(`/api/rooms/${a}`, { picks: {} });
    await ask(a, "The agent's own again");
    assert.deepEqual([fastIn("The chat says off"), fastIn("The agent's own again")], ["off", "on"]);
  } finally {
    await s.post("/api/agents/codex/setting", { id: "fast-mode", value: "off" });
  }
});
