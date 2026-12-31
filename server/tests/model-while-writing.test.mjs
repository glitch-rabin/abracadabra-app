// The model's name is not in the prompt box, so an answer has to say which model writes it
// from its first second on, not only once it is finished.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "./helpers.mjs";

let s;
let server;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

before(async () => {
  server = await fakeModelServer(["echo", "tiny"], { waitMs: 500 });
  s = await startServer({
    agents: (dir) => [
      fakeAgent("chooser", path.join(dir, "chooser.jsonl"), { models: "option", waitMs: 500 }), // offers models, like Claude, Codex, Grok
      fakeAgent("fixed", path.join(dir, "fixed.jsonl"), { waitMs: 500 }), // offers no models
      { id: "chat", name: "Chat", kind: "openai", baseUrl: server.baseUrl, model: "tiny" },
    ],
  });
});

after(async () => {
  await s?.stop();
  server?.stop();
});

/** Ask an agent, then watch its answer while it is being written. Gives back every look at it, in order. */
async function watch(agent) {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: [agent] });
  const looks = [];
  for (let tries = 0; tries < 400; tries++) {
    const turn = (await s.get("/api/state")).body.turns.find((item) => item.room === room && item.agent === agent);
    if (turn) looks.push(turn);
    else if (looks.length) break; // it has finished
    await sleep(20);
  }
  return { room, looks };
}

test("an answer that is still being written already says which model writes it", async () => {
  await s.post("/api/agents/chooser/model", { model: "small" });
  const { room, looks } = await watch("chooser");
  assert.ok(looks.length > 3, "the stand-in is slow enough to be seen at work");
  assert.equal(looks.at(-1).model, "Small 1");
  // The finished answer names the same model.
  assert.equal((await s.answerFrom(room, "chooser")).model, "Small 1");
});

test("an answer from an agent's own default model says so too, while it is written", async () => {
  await s.post("/api/agents/chooser/model", { model: "big" });
  const { looks } = await watch("chooser");
  assert.equal(looks.at(-1).model, "Big 2");
});

test("a chat model's answer says which model writes it, while it is written", async () => {
  const { room, looks } = await watch("chat");
  assert.ok(looks.length > 3, "the stand-in server is slow enough to be seen at work");
  assert.equal(looks.at(-1).model, "tiny");
  assert.equal((await s.answerFrom(room, "chat")).model, "tiny");
});

test("an answer names the model that wrote it, also when you pick another one while it is written", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["chat"] });
  await sleep(150); // the request is on its way to "tiny"
  assert.equal((await s.post("/api/agents/chat/model", { model: "echo" })).status, 200);
  assert.equal(server.requests.at(-1).model, "tiny");
  assert.equal((await s.answerFrom(room, "chat")).model, "tiny");
  await s.post("/api/agents/chat/model", { model: "tiny" });
});

test("an agent that offers no models names none, while it writes and after", async () => {
  const { room, looks } = await watch("fixed");
  assert.ok(looks.length > 3, "the stand-in is slow enough to be seen at work");
  assert.equal(looks.at(-1).model, "");
  assert.equal((await s.answerFrom(room, "fixed")).model, undefined);
});
