// Picking which model an agent answers with. Agent programs offer their models in two ways,
// and a chat model server has a list of its own; the page gets one list either way.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "./helpers.mjs";

let s;
let server;
const logs = {};

before(async () => {
  server = await fakeModelServer(["echo", "tiny", "wide"]);
  s = await startServer({
    agents: (dir) => {
      for (const id of ["chooser", "lister", "fixed"]) logs[id] = path.join(dir, `${id}.jsonl`);
      return [
        fakeAgent("chooser", logs.chooser, { models: "option", effort: "low" }), // models as a setting, like Claude, Codex, Grok
        fakeAgent("lister", logs.lister, { models: "own" }), // models as its own list, like Hermes
        fakeAgent("fixed", logs.fixed), // offers no models
        { id: "chat", name: "Chat", kind: "openai", baseUrl: server.baseUrl, model: "echo" },
        { id: "unlisted", name: "Unlisted", kind: "openai", baseUrl: server.baseUrl, model: "secret" }, // its server does not list this model
        { id: "picky", name: "Picky", kind: "openai", baseUrl: server.baseUrl, model: "gone", models: [{ id: "tiny", name: "Tiny" }, "wide"] }, // offers only these two, and its own is not one
      ];
    },
  });
});

after(async () => {
  await s?.stop();
  server?.stop();
});

const ask = async (agent, text = "Hello.") => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return s.answerFrom(room, agent);
};
const agentNow = async (id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);
const lastPrompt = (id) => s.lines(logs[id]).findLast((line) => line.prompt);

test("an agent's models can be listed before anything is asked, and that costs no prompt", async () => {
  const { status, body } = await s.get("/api/agents/chooser/models");
  assert.equal(status, 200);
  assert.deepEqual(
    { models: body.models.map(({ id, name, about }) => ({ id, name, about })), current: body.current, own: body.own },
    {
      models: [
        { id: "big", name: "Big 2", about: "The careful one" },
        { id: "small", name: "Small 1", about: "The quick one" },
      ],
      current: "big",
      own: "big",
    },
  );
  assert.deepEqual(s.prompts(logs.chooser), []);
  // The session that was opened only to read the list is closed again.
  assert.equal(s.lines(logs.chooser).filter((line) => line.closed).length, 1);
});

test("the page is told which model each agent is on, once that is known", async () => {
  const chooser = await agentNow("chooser");
  assert.deepEqual({ model: chooser.model, label: chooser.modelLabel }, { model: "", label: "Big 2" }); // nothing picked: its own default
  const chat = await agentNow("chat");
  assert.deepEqual({ model: chat.model, label: chat.modelLabel }, { model: "echo", label: "echo" });
});

test("picking a model makes the next answer use it, and the answer says which model wrote it", async () => {
  const picked = await s.post("/api/agents/chooser/model", { model: "small" });
  assert.equal(picked.status, 200);
  assert.deepEqual({ model: picked.body.model, label: picked.body.modelLabel }, { model: "small", label: "Small 1" });
  const answer = await ask("chooser");
  assert.equal(lastPrompt("chooser").model, "small");
  assert.equal(answer.model, "Small 1");
  assert.equal((await s.get("/api/agents/chooser/models")).body.current, "small");
});

test("after a model change the effort you set is put back", async () => {
  // The stand-in, like the real ones, starts another model at its own effort ("high"). The config says "low".
  assert.equal(lastPrompt("chooser").effort, "low");
});

test("the choice is kept with your data, so it is still there after a restart, and the project's file is left as it was", async () => {
  assert.equal(s.settings().agents.chooser.model, "small");
  assert.equal(s.config().agents.find((agent) => agent.id === "chooser").model, undefined);
  await s.restart();
  assert.equal((await agentNow("chooser")).model, "small");
  await ask("chooser");
  assert.equal(lastPrompt("chooser").model, "small");
});

test("a chat that was already open gets the new model too", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "First.", to: ["chooser"] });
  await s.answerFrom(room, "chooser");
  assert.equal(lastPrompt("chooser").model, "small");
  await s.post("/api/agents/chooser/model", { model: "big" });
  await s.post(`/api/rooms/${room}/messages`, { text: "Second.", to: ["chooser"] });
  const answer = await s.answerFrom(room, "chooser", 1);
  assert.equal(lastPrompt("chooser").model, "big");
  assert.equal(answer.model, "Big 2");
});

test("an agent that lists its models in its own way works the same", async () => {
  const { body } = await s.get("/api/agents/lister/models");
  assert.deepEqual(
    { models: body.models.map(({ id, name, about }) => ({ id, name, about })), current: body.current, own: body.own },
    {
      models: [
        { id: "alpha", name: "Maker · org/alpha", about: "" },
        { id: "beta", name: "Maker · org/beta", about: "Provider: Maker" },
      ],
      current: "alpha",
      own: "alpha",
    },
  );
  assert.equal((await s.post("/api/agents/lister/model", { model: "beta" })).status, 200);
  const answer = await ask("lister");
  assert.equal(lastPrompt("lister").model, "beta");
  assert.equal(answer.model, "Maker · org/beta");
});

test("an agent that offers no models says so, and cannot be given one", async () => {
  const { body } = await s.get("/api/agents/fixed/models");
  assert.deepEqual({ models: body.models.map(({ id, name, about }) => ({ id, name, about })), current: body.current, own: body.own }, { models: [], current: "", own: "" });
  const picked = await s.post("/api/agents/fixed/model", { model: "anything" });
  assert.equal(picked.status, 400);
  assert.match(picked.body.error, /no models to pick from/);
  assert.equal((await ask("fixed")).model, undefined);
});

test("a model the agent does not offer is refused", async () => {
  const before = (await agentNow("chooser")).model;
  const picked = await s.post("/api/agents/chooser/model", { model: "huge" });
  assert.equal(picked.status, 400);
  assert.match(picked.body.error, /does not offer/);
  assert.equal((await agentNow("chooser")).model, before);
  assert.equal((await s.post("/api/agents/nobody/model", { model: "big" })).status, 404);
});

test("a chat model lists what its server has, and the next request uses the one you pick", async () => {
  const { body } = await s.get("/api/agents/chat/models");
  assert.deepEqual(
    { models: body.models.map(({ id, name, about }) => ({ id, name, about })), current: body.current, own: body.own },
    { models: ["echo", "tiny", "wide"].map((id) => ({ id, name: id, about: "" })), current: "echo", own: "echo" },
  );
  assert.equal((await s.post("/api/agents/chat/model", { model: "tiny" })).status, 200);
  const answer = await ask("chat");
  assert.equal(server.requests.at(-1).model, "tiny");
  assert.equal(answer.model, "tiny");
  assert.equal(s.settings().agents.chat.model, "tiny");
  assert.equal(s.config().agents.find((agent) => agent.id === "chat").model, "echo", "what the app starts from stays in the project's file");
});

test("a chat model answers with the model in its config, even one its server does not list", async () => {
  // A server's list can leave out a name it still answers to. When it does not know the name, its answer says so.
  const answer = await ask("unlisted");
  assert.equal(server.requests.at(-1).model, "secret");
  assert.equal(answer.model, "secret");
  assert.equal((await agentNow("unlisted")).modelLabel, "secret");
});

test("a chat model that names the models it offers uses the first of them when its own is not one", async () => {
  const answer = await ask("picky");
  assert.equal(server.requests.at(-1).model, "tiny");
  assert.equal(answer.model, "Tiny");
});
