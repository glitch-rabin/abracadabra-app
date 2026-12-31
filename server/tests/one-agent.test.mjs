// A chat is with one agent, or with several side by side. Which of the two belongs to the chat and is kept with
// it; a new chat starts the way the page asks for. The server only keeps the choice: the page shows one pill
// or the row of keys.
// Also here: asking what is left of every agent's plan. The picker does that when it opens, so the agents in
// its list can say what they have left.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;

before(async () => {
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl"), { status: true }), // says what is left when asked for its status
      fakeAgent("claude", path.join(dir, "claude.jsonl")), // says nothing about its plan until it answers
    ],
  });
});

after(async () => {
  await s?.stop();
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const inState = async (id) => (await s.get("/api/state")).body.rooms.find((room) => room.id === id);
const project = async (name) => (await s.post("/api/projects", { name })).body.id;

test("a chat is with several agents until you say it is with one, and it stays that way after a restart", async () => {
  const room = await s.newRoom();
  assert.equal((await inState(room)).one, false);

  const set = await s.post(`/api/rooms/${room}`, { one: true });
  assert.deepEqual([set.status, set.body.one], [200, true]);
  assert.equal((await inState(room)).one, true);

  await s.restart();
  assert.equal((await inState(room)).one, true, "the choice is kept with the chat");

  await s.post(`/api/rooms/${room}`, { one: false });
  assert.equal((await inState(room)).one, false);
});

test("a new chat starts the way the page asks for: with one agent, or with several", async () => {
  const solo = await project("Solo");
  const first = (await s.post("/api/rooms", { project: solo, to: ["codex"], one: true })).body;
  assert.deepEqual([first.one, first.to], [true, ["codex"]]);

  // A project keeps one empty chat and uses it again: that chat takes the new choice.
  const again = (await s.post("/api/rooms", { project: solo, to: ["codex", "claude"], one: false })).body;
  assert.deepEqual([again.id, again.one, again.to], [first.id, false, ["codex", "claude"]]);

  // Said nothing: several, as before.
  assert.equal((await s.post("/api/rooms", { project: await project("Plain") })).body.one, false);
});

test("the chat of a to-do starts that way too", async () => {
  const home = await project("Errands");
  assert.equal((await s.post("/api/todos", { project: home, text: "Call the printer", one: true })).body.one, true);
  assert.equal((await s.post("/api/todos", { project: home, text: "Buy stamps" })).body.one, false);
});

test("asking what is left of the plans makes the server look, and says what it knows by then", async () => {
  let plans = {};
  // Each time it is asked the server looks again; an agent that is still starting is read a moment later.
  for (let tries = 0; tries < 100 && !plans.codex; tries++) {
    plans = (await s.get("/api/plans")).body.plans || {};
    if (!plans.codex) await sleep(100);
  }
  assert.deepEqual(plans.codex?.lines.map((line) => [line.label, line.left]), [["5h limit", 82], ["Weekly limit", 60]]);
  assert.equal(plans.claude, null, "an agent that has not said it is not guessed");
  // The same travels with the agent itself, so the page hears it without asking again.
  assert.equal((await s.get("/api/state")).body.agents.find((agent) => agent.id === "codex").plan.lines.length, 2);
});

const pick = (v) => Object.fromEntries(["mode", "oneAgent", "compare", "swarmLead"].filter((k) => v[k] !== undefined).map((k) => [k, v[k]]));

test("a chat keeps its One pick, its Compare set and its Swarm setup; switching back restores them", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}`, { mode: "swarm", swarmLead: "claude", workerConfig: { codex: { count: 2 } } });
  const one = (await s.post(`/api/rooms/${room}`, { mode: "one", oneAgent: "codex" })).body;
  assert.deepEqual([one.mode, one.swarmLead, one.lead || "", one.to, one.one], ["one", "claude", "", ["codex"], true]);
  const back = (await s.post(`/api/rooms/${room}`, { mode: "swarm" })).body;
  assert.deepEqual([back.lead, back.to, back.workerConfig.codex.count], ["claude", ["claude"], 2]);
  await s.restart();
  assert.deepEqual((await inState(room)).swarmLead, "claude");
});

test("an older page that sends only the old fields still moves the mode, and the setup of that mode is kept", async () => {
  const room = await s.newRoom();
  assert.deepEqual(pick((await s.post(`/api/rooms/${room}`, { one: true, to: ["codex"] })).body), { mode: "one", oneAgent: "codex" });
  assert.deepEqual(pick((await s.post(`/api/rooms/${room}`, { one: true, lead: "claude", to: ["claude"] })).body), { mode: "swarm", swarmLead: "claude", oneAgent: "codex" });
  assert.deepEqual(pick((await s.post(`/api/rooms/${room}`, { one: false, lead: "", to: ["codex", "claude"] })).body), { mode: "compare", compare: ["codex", "claude"], swarmLead: "claude", oneAgent: "codex" });
});

test("a new chat takes the crew the page sends, also the project's reused empty chat", async () => {
  const p = await project("Crew");
  const first = (await s.post("/api/rooms", { project: p, mode: "compare", compare: ["codex", "claude"], picks: { codex: { model: "small" } } })).body;
  assert.deepEqual([first.mode, first.compare, first.picks], ["compare", ["codex", "claude"], { codex: { model: "small" } }]);
  const again = (await s.post("/api/rooms", { project: p, mode: "one", oneAgent: "claude" })).body;
  assert.deepEqual([again.id, again.mode, again.to], [first.id, "one", ["claude"]]);
});

test("a note asks nobody, even when its words name an agent with @", async () => {
  const room = await s.newRoom();
  const note = (await s.post(`/api/rooms/${room}/messages`, { text: "@Codex look at this later", to: [], note: true })).body;
  assert.deepEqual(note.to, []);
  await sleep(300);
  assert.equal((await s.get("/api/state")).body.turns.filter((t) => t.room === room).length, 0);
});

test("a chat saved before modes opens in the mode its old fields say, and nothing new is written for it", async () => {
  const old = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl")), fakeAgent("claude", path.join(dir, "claude.jsonl"))],
    prepare: ({ dir }) => {
      fs.mkdirSync(path.join(dir, "home"), { recursive: true });
      fs.writeFileSync(
        path.join(dir, "home/rooms.json"),
        JSON.stringify([
          { id: "cold1", name: "Several", project: "gone", to: ["codex", "claude"], auto: false, archived: false, done: false, doneAt: "", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" },
          { id: "cold2", name: "Solo", project: "gone", to: ["claude"], one: true, auto: false, archived: false, done: false, doneAt: "", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" },
          { id: "cold3", name: "Crew", project: "gone", to: ["claude"], one: true, lead: "claude", workerConfig: { codex: { count: 2 } }, auto: false, archived: false, done: false, doneAt: "", createdAt: "2026-11-01T00:00:00.000Z", updatedAt: "2026-11-01T00:00:00.000Z" },
        ]),
      );
    },
  });
  try {
    const rooms = (await old.get("/api/state")).body.rooms;
    assert.deepEqual(["cold1", "cold2", "cold3"].map((id) => rooms.find((r) => r.id === id).mode), ["compare", "one", "swarm"]);
    const kept = JSON.parse(fs.readFileSync(path.join(old.home, "rooms.json"), "utf8"));
    assert.deepEqual(kept.filter((r) => r.id.startsWith("cold")).map((r) => "mode" in r || "oneAgent" in r || "compare" in r), [false, false, false]);
  } finally {
    await old.stop();
  }
});
