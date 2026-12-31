// Your own picks are kept with your data, not with the code:
//   <data folder>/settings.json   which model an agent answers with, how hard it thinks, its other switches,
//                                 and any agent you added yourself, whole.
// The config holds what the app starts from. The server reads it and
// never writes it: the code can be updated without touching your picks, and a pick never shows up as a change
// to the code.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";
import { picksOf } from "../../scripts/move-picks.mjs";

let s;
const logs = {};
const ask = async (server, agent, text = "Hello.") => {
  const room = await server.newRoom();
  await server.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return server.answerFrom(room, agent);
};
const agentNow = async (server, id) => (await server.get("/api/state")).body.agents.find((agent) => agent.id === id);

before(async () => {
  s = await startServer({
    agents: (dir) => {
      for (const id of ["chooser", "other"]) logs[id] = path.join(dir, `${id}.jsonl`);
      return [fakeAgent("chooser", logs.chooser, { models: "option", effort: "low" }), fakeAgent("other", logs.other, { models: "option" })];
    },
  });
});

after(async () => {
  await s?.stop();
});

test("before you pick anything there is nothing to keep, and nothing is written", async () => {
  await s.get("/api/agents/chooser/models");
  assert.equal(s.settings(), null);
});

test("a pick is written to settings.json in your data folder, only what you picked, and the project's file stays letter for letter", async () => {
  const was = s.configText();
  assert.equal((await s.post("/api/agents/chooser/model", { model: "small" })).status, 200);
  assert.deepEqual(s.settings(), { agents: { chooser: { model: "small" } }, added: [] });
  assert.equal((await s.post("/api/agents/other/effort", { effort: "high" })).status, 200);
  assert.deepEqual(s.settings(), { agents: { chooser: { model: "small" }, other: { effort: "high" } }, added: [] });
  assert.equal(s.configText(), was);
  assert.ok(!fs.readdirSync(s.home).some((name) => name.includes(".next")), "no half-written file is left next to it");
});

test("a pick that is what the app starts from anyway is not kept", async () => {
  // The project's file says "low" for this one.
  assert.equal((await s.post("/api/agents/chooser/effort", { effort: "high" })).status, 200);
  assert.deepEqual(s.settings().agents.chooser, { model: "small", effort: "high" });
  assert.equal((await s.post("/api/agents/chooser/effort", { effort: "low" })).status, 200);
  assert.deepEqual(s.settings().agents.chooser, { model: "small" });
});

test("after a restart your picks are in use again", async () => {
  await s.restart();
  assert.equal((await agentNow(s, "chooser")).model, "small");
  await ask(s, "other");
  assert.equal(s.lines(logs.other).findLast((line) => line.prompt).effort, "high");
});

test("an agent you added yourself is kept whole in your data, answers like the others, and keeps its own picks there", async () => {
  let log;
  const own = await startServer({
    agents: (dir) => [fakeAgent("chooser", path.join(dir, "chooser.jsonl"), { models: "option" })],
    settings: (dir) => ({ agents: {}, added: [{ ...fakeAgent("guest", (log = path.join(dir, "guest.jsonl")), { models: "option" }), name: "Guest" }] }),
  });
  try {
    const was = own.configText();
    assert.deepEqual((await own.get("/api/state")).body.agents.map((agent) => agent.id), ["chooser", "guest"]);
    assert.equal((await ask(own, "guest")).from, "guest");
    assert.equal((await own.post("/api/agents/guest/model", { model: "small" })).status, 200);
    const kept = own.settings();
    assert.deepEqual([kept.agents, kept.added.length, kept.added[0].id, kept.added[0].name, kept.added[0].model], [{}, 1, "guest", "Guest", "small"]);
    assert.equal(own.configText(), was, "it is not written into the project's file");
    await own.restart();
    assert.equal((await agentNow(own, "guest")).model, "small");
  } finally {
    await own.stop();
  }
});

test("an added agent cannot take the place of one the app comes with, and its picks are not taken for that one's", async () => {
  const own = await startServer({
    agents: (dir) => [fakeAgent("chooser", path.join(dir, "chooser.jsonl"), { models: "option" })],
    settings: { agents: {}, added: [{ id: "chooser", name: "Someone else", kind: "acp", command: "false", model: "big", effort: "high" }] },
  });
  try {
    const agents = (await own.get("/api/state")).body.agents;
    assert.deepEqual(agents.map((agent) => [agent.id, agent.name]), [["chooser", "Chooser"]]);
    assert.equal((await ask(own, "chooser")).from, "chooser");
    // The next time picks are written down, the one that could never be used is gone, and nothing of it is kept.
    assert.equal((await own.post("/api/agents/chooser/model", { model: "small" })).status, 200);
    assert.deepEqual(own.settings(), { agents: { chooser: { model: "small" } }, added: [] });
  } finally {
    await own.stop();
  }
});

test("a settings file that cannot be read is put aside, not written over, and the app starts with what it comes with", async () => {
  const own = await startServer({ agents: (dir) => [fakeAgent("chooser", path.join(dir, "chooser.jsonl"), { models: "option", effort: "low" })], settings: '{ "agents": { "chooser": { "model": "small" ' });
  try {
    assert.equal((await agentNow(own, "chooser")).effort, "low");
    assert.equal(fs.readFileSync(path.join(own.home, "settings.json.unreadable"), "utf8"), '{ "agents": { "chooser": { "model": "small" ');
    assert.ok(!fs.existsSync(path.join(own.home, "settings.json")), "nothing is written in its place until you pick something");
    assert.equal((await own.post("/api/agents/chooser/effort", { effort: "high" })).status, 200);
    assert.deepEqual(own.settings(), { agents: { chooser: { effort: "high" } }, added: [] });
  } finally {
    await own.stop();
  }
});

test("the one-time move: what an old config file held on top of the app's own becomes your picks, and an agent you added comes along whole", () => {
  const comesWith = { agents: [{ id: "codex", command: "codex-acp", effort: "low" }, { id: "claude", effort: "medium" }, { id: "grok" }, { id: "local", kind: "openai", model: "small-one" }] };
  const yours = {
    agents: [
      { id: "codex", command: "codex-acp", effort: "ultra", model: "gpt" },
      { id: "claude", effort: "medium", settings: { "fast-mode": "on" } },
      { id: "grok" },
      { id: "local", kind: "openai", model: "small-one" },
      { id: "agy", name: "Antigravity", command: "agy", effort: "high" },
    ],
  };
  assert.deepEqual(picksOf(yours, comesWith), {
    agents: { codex: { model: "gpt", effort: "ultra" }, claude: { settings: { "fast-mode": "on" } } },
    added: [{ id: "agy", name: "Antigravity", command: "agy", effort: "high" }],
  });
  // Done a second time, or after you picked something in the app: what is kept already stays, the rest is added.
  assert.deepEqual(picksOf(yours, comesWith, { agents: { codex: { model: "newer" } }, added: [{ id: "agy", name: "Kept" }] }), {
    agents: { codex: { model: "newer", effort: "ultra" }, claude: { settings: { "fast-mode": "on" } } },
    added: [{ id: "agy", name: "Kept" }],
  });
  assert.deepEqual(picksOf(comesWith, comesWith), { agents: {}, added: [] }, "a config file that is the app's own has nothing to move");
});
