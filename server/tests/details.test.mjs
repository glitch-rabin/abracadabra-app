// The details of a chat: where its agents work, how full each agent's memory is, what is left of each agent's
// plan, which connectors the chat was handed, and the files the agents made.
// What is left of a plan comes from the agent program itself, never from a login:
// - a program like Codex answers "/status" by itself, without its model;
// - a program like Claude attaches its limit to what it sends during an answer.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;
const logs = {};

before(async () => {
  s = await startServer({
    agents: (dir) => {
      for (const id of ["codex", "claude", "grok"]) logs[id] = path.join(dir, `${id}.jsonl`);
      return [
        fakeAgent("codex", logs.codex, { status: true, usage: "50000/200000" }), // says what is left when asked for its status
        fakeAgent("claude", logs.claude, { usage: "30000/1000000", limit: { status: "allowed", rateLimitType: "seven_day", utilization: 0.1, resetsAt: 1795500000 } }),
        fakeAgent("grok", logs.grok), // says nothing about its plan or its memory
        fakeAgent("helper", path.join(dir, "helper.jsonl"), { status: true }), // lists a "status" command, but is not a program known to answer it by itself
      ];
    },
    prepare: ({ userHome }) => {
      // One connector in Claude Code's settings, to be handed to the others.
      fs.writeFileSync(path.join(userHome, ".claude.json"), JSON.stringify({ mcpServers: { weather: { command: "node", args: ["weather.js"] } } }));
    },
  });
});

after(async () => {
  await s?.stop();
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const details = async (room) => (await s.get(`/api/rooms/${room}/details`)).body;
const of = (list, agent) => list.agents.find((item) => item.agent === agent);
const agentNow = async (id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);
async function ask(room, agent, text = "Hello.") {
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return s.answerFrom(room, agent);
}
/** Wait until an agent's plan is known. */
async function planOf(id) {
  for (let tries = 0; tries < 200; tries++) {
    const now = await agentNow(id);
    if (now.plan) return now.plan;
    await sleep(50);
  }
  return (await agentNow(id)).plan;
}

test("a chat says where its agents work and which agents are in it", async () => {
  const room = await s.newRoom();
  await ask(room, "codex");
  const list = await details(room);
  assert.ok(list.folder.length > 0, "the folder of the chat's project");
  assert.deepEqual(list.agents.map((item) => [item.agent, item.inChat]), [["codex", true], ["claude", false], ["grok", false], ["helper", false]]);
});

test("it says how full each agent's memory is in this chat, once the agent has said so", async () => {
  const room = await s.newRoom();
  await ask(room, "codex");
  await ask(room, "grok");
  const list = await details(room);
  assert.deepEqual(of(list, "codex").context, { used: 50000, size: 200000 });
  assert.equal(of(list, "grok").context, null, "this program does not say");
  assert.equal(of(list, "claude").context, null, "not asked in this chat");
});

test("a program like Codex says what is left of its plan when asked for its status, and its model is not asked", async () => {
  const room = await s.newRoom();
  const asked = s.prompts(logs.codex).length; // what its model was asked by the checks before this one
  await details(room); // asking for the details is what makes the server look
  const plan = await planOf("codex");
  assert.deepEqual(plan.lines, [
    { label: "5h limit", left: 82, resets: "resets 15:00" },
    { label: "Weekly limit", left: 60, resets: "resets Nov 27" },
  ]);
  assert.ok(Date.now() - new Date(plan.at).getTime() < 10_000, "read just now");
  assert.equal(s.prompts(logs.codex).length, asked, "reading the status sent no prompt to its model");
  assert.equal(s.lines(logs.codex).filter((line) => line.status).length, 1, "the program answered the status by itself, once");
});

test("the status is not asked for again and again: it is kept for a while", async () => {
  const room = await s.newRoom();
  await details(room);
  await details(room);
  await sleep(300);
  assert.equal(s.lines(logs.codex).filter((line) => line.status).length, 1);
});

test("a program that lists no status command is never sent one: nothing may reach its model", async () => {
  const room = await s.newRoom();
  const asked = s.prompts(logs.grok).length;
  await details(room);
  await sleep(400);
  assert.equal(s.prompts(logs.grok).length, asked, "nothing new reached its model");
  assert.equal(s.lines(logs.grok).filter((line) => line.status).length, 0);
  assert.equal((await agentNow("grok")).plan, null);
});

test("a program like Claude attaches its limit to an answer: after its first answer the plan is known", async () => {
  assert.equal((await agentNow("claude")).plan, null, "not known before it has answered");
  const room = await s.newRoom();
  await ask(room, "claude");
  const plan = await planOf("claude");
  assert.deepEqual(plan.lines, [{ label: "Weekly limit", left: 90, resets: `resets ${new Date(1795500000 * 1000).toISOString()}` }]);
});

test("it names the connectors each agent was handed in this chat", async () => {
  await s.post("/api/connectors", { name: "weather", on: true });
  try {
    const room = await s.newRoom();
    await ask(room, "grok");
    await ask(room, "claude");
    const list = await details(room);
    assert.deepEqual(of(list, "grok").connectors, ["weather"]);
    assert.deepEqual(of(list, "claude").connectors, [], "Claude has it in its own settings: it was not handed over");
    assert.deepEqual(of(list, "codex").connectors, [], "not asked in this chat");
  } finally {
    await s.post("/api/connectors", { name: "weather", on: false });
  }
});

test("it lists the files the agents made in this chat, and none for a chat without any", async () => {
  const room = await s.newRoom();
  await ask(room, "grok");
  assert.deepEqual((await details(room)).files, []);
  assert.equal((await s.get("/api/rooms/no-such-chat/details")).status, 404);
});

test("only a program known to answer its status by itself is asked: another one that lists such a command is left alone", async () => {
  const room = await s.newRoom();
  await details(room);
  await sleep(500);
  const lines = s.lines(path.join(s.dir, "helper.jsonl"));
  assert.equal(lines.filter((line) => line.status || line.prompt).length, 0, "it was sent nothing at all");
  assert.equal((await agentNow("helper")).plan, null);
});

test("a limit that carries the program's own name in front is shown without it", async () => {
  const { planLines } = await import("../agents.mjs");
  // The way the real Codex wrote it on 20 Nov 2026.
  assert.deepEqual(planLines("**Context window:** data not available yet  \n**codex Weekly limit:** 70% left (resets 16:51 on Nov 23)"), [{ label: "Weekly limit", left: 70, resets: "resets 16:51 on Nov 23" }]);
});
