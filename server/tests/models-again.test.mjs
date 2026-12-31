// Reading an agent's list of models again. An agent program tells its models when a session opens, and the
// list is kept from then on. When the program gets a new model while this app runs, the list can be read
// again: that goes back to the program, and costs no usage.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;
let log;

before(async () => {
  s = await startServer({
    agents: (dir) => {
      log = path.join(dir, "lister.jsonl");
      // From its second session on, this program offers one more model: "gamma".
      return [fakeAgent("lister", log, { models: "own", laterModel: "gamma" })];
    },
  });
});

after(async () => {
  await s?.stop();
});

const names = async (query = "") => (await s.get(`/api/agents/lister/models${query}`)).body.models.map((model) => model.id);

test("the list is read from the program once and kept: a model the program gets later is not in it yet", async () => {
  assert.deepEqual(await names(), ["alpha", "beta"]);
  assert.deepEqual(await names(), ["alpha", "beta"], "asking again does not go back to the program");
});

test("reading the list again goes back to the program and finds the new model, without a prompt", async () => {
  assert.deepEqual(await names("?fresh=1"), ["alpha", "beta", "gamma"]);
  assert.deepEqual(await names(), ["alpha", "beta", "gamma"], "and it is kept from then on");
  assert.deepEqual(s.prompts(log), []);
  // Every session that was opened only to read the list is closed again.
  const lines = s.lines(log);
  assert.equal(lines.filter((line) => line.closed).length, lines.filter((line) => line.tools).length);
});

test("the model you picked stays picked when the list is read again", async () => {
  assert.equal((await s.post("/api/agents/lister/model", { model: "gamma" })).status, 200);
  const { body } = await s.get("/api/agents/lister/models?fresh=1");
  assert.equal(body.current, "gamma");
});
