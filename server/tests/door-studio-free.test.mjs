// The Studio, for agents, without a card: agents may just make things in the Studio
// with Kie and Higgsfield, without asking each time.
// - Each source has an allowance a day: the credits agents may spend there without asking (the config,
//   "studio" > "withoutAskingPerDay"). Within it an agent's order is made at once: no card, and a line in the chat
//   says who makes what, at what price.
// - The card comes back, with a line that says why, when the allowance is used up, or when the price is not known
//   before it is made. A source without an allowance asks every time (door-studio.test.mjs checks that card).
// - What was made without asking today is counted from the Studio's own jobs, so a restart does not reset it.
// These checks run on stand-ins for Kie and Higgsfield. Nothing is spent. They run in this order: the allowance
// of each source is shared by every chat.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeKie, fakeHiggsfield, NO_PRICES } from "./helpers.mjs";

const KEY = "stand-in-key-0002";
const WAIT = 1500; // how long the door waits for the job before it answers the agent anyway
let kie;
let higgs;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"))],
    // Small allowances: three Kie pictures of 4 credits, one Higgsfield picture of 4 credits.
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15, doorWaitMs: WAIT, withoutAskingPerDay: { kie: 12, higgsfield: 6 } } },
    env: { KIE_API_KEY: KEY },
    prepare: ({ bin }) => higgs.install(bin),
  });
});

after(async () => {
  await s?.stop();
  kie?.stop();
  higgs?.stop();
});

/** A chat in a project of its own, with the door codex was handed for it. `ask(method, address, body)` asks as that door. */
async function chat(name) {
  const project = (await s.post("/api/projects", { name })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["codex"] });
  await s.answerFrom(room, "codex");
  const door = s.lines(path.join(s.dir, "codex.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": "codex", "X-Abracadabra-Room": room, "Content-Type": "application/json" };
  const ask = (method, address, body) => fetch(`${s.base}/api/door/studio/${address}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  return { project, room, ask };
}
const cards = async () => (await s.get("/api/state")).body.asks;
const orders = () => kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").length;
const answer = (id, optionId) => s.post(`/api/asks/${id}`, { optionId });
const notes = async (room) => (await s.get(`/api/rooms/${room}/messages`)).body.filter((line) => line.kind === "note").map((line) => line.text);
const higgsOrders = () => higgs.asked().filter((words) => words[0] === "generate" && words[1] === "create").length;
/** Look again until the request is over. */
async function over(at, request) {
  for (let tries = 0; tries < 80; tries++) {
    const got = (await at.ask("GET", `status?request=${request}`)).body;
    if (!["asked", "making"].includes(got.state)) return got;
  }
  throw new Error("the request did not end in time");
}

test("within the day's allowance an agent's order is made at once: no card, a line with the price, and the agent gets the file", async () => {
  const at = await chat("Made at once");
  const sent = orders();
  const made = await at.ask("POST", "make", { kind: "picture", prompt: "A red kite over a harbour" });
  assert.equal(made.status, 200);
  assert.ok(["making", "done"].includes(made.body.state), made.body.state);
  assert.doesNotMatch(made.body.words, /was asked|said yes/);
  // No card: nothing waits for you, and it was ordered once.
  assert.deepEqual((await cards()).filter((one) => one.room === at.room), []);
  const done = await over(at, made.body.request);
  assert.deepEqual([done.state, done.files.length, orders() - sent], ["done", 1, 1]);
  assert.ok(done.files[0].startsWith(at.project.folder + "/") && fs.existsSync(done.files[0]), "the file itself, where the agent can read it");
  // A job like any other, under the agent that ordered it.
  const job = (await s.get("/api/studio")).body.jobs.find((one) => one.id === done.job);
  assert.deepEqual([job.project, job.state, job.by], [at.project.id, "done", "codex"]);
  // The chat says who makes what, at what price, and that it is ready.
  assert.deepEqual((await notes(at.room)).slice(-2), ["Codex makes a picture with Nano Banana 2.1. About 4 credits ($0.02)", "The picture Codex asked for is ready. It is on the Studio's wall of this project."]);
});

test("past the day's allowance the card comes back, with a line that says why, and a restart does not reset it", async () => {
  const at = await chat("Past the allowance");
  // 4 credits were made without asking before. Two more pictures of 4 reach the 12 of the day.
  for (const words of ["A green kite", "A blue kite"]) {
    const made = (await at.ask("POST", "make", { kind: "picture", prompt: words })).body;
    assert.equal((await over(at, made.request)).state, "done", words);
  }
  assert.deepEqual(await cards(), []);
  const sent = orders();
  const asked = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite too many" })).body;
  assert.equal(asked.state, "asked");
  assert.match(asked.words, /^Sam was asked/);
  assert.deepEqual((await cards()).map((one) => [one.id, one.room, one.studio.words]), [[asked.request, at.room, "A kite too many"]]);
  assert.equal(orders(), sent, "nothing is ordered before your yes");
  assert.equal((await notes(at.room)).at(-1), "Codex asks first: today's allowance of 12 Kie credits ($0.06) is used up.");
  await answer(asked.request, "no");
  // The Studio's jobs say what was made without asking today: a restart does not give the allowance back.
  await s.restart();
  const again = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite after the restart" })).body;
  assert.equal(again.state, "asked");
  await answer(again.request, "no");
  assert.equal(orders(), sent);
});

test("Higgsfield: what its program estimates counts against its own allowance, and a price that is not known asks first", async () => {
  const at = await chat("Higgsfield without a card");
  const from = higgsOrders();
  // The program cannot name a price: the card, with a line that says why.
  higgs.set({ costSays: "no" });
  try {
    const dark = (await at.ask("POST", "make", { kind: "picture", source: "higgsfield", model: "nano_banana_2", prompt: "A kite of no known price" })).body;
    assert.equal(dark.state, "asked");
    assert.equal((await notes(at.room)).at(-1), "Codex asks first: its price is not known before it is made.");
    await answer(dark.request, "no");
  } finally {
    higgs.set({ costSays: "" });
  }
  // About 4 credits, within the 6 of the day: made at once.
  const made = (await at.ask("POST", "make", { kind: "picture", source: "higgsfield", model: "nano_banana_2", prompt: "A red kite", settings: { resolution: "4k" } })).body;
  assert.equal((await over(at, made.request)).state, "done");
  assert.equal(higgsOrders() - from, 1);
  assert.ok((await notes(at.room)).includes("Codex makes a picture with Nano Banana Pro. About 4 credits"));
  // Another 4 would come to 8: the card.
  const more = (await at.ask("POST", "make", { kind: "picture", source: "higgsfield", model: "nano_banana_2", prompt: "A second red kite", settings: { resolution: "4k" } })).body;
  assert.equal(more.state, "asked");
  assert.equal((await notes(at.room)).at(-1), "Codex asks first: today's allowance of 6 Higgsfield credits is used up.");
  await answer(more.request, "no");
  assert.equal(higgsOrders() - from, 1);
});

test("without a price list an agent's order at Kie waits for your answer, whatever the allowance, and the card says where the prices are", async () => {
  await s.stop();
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"))],
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15, doorWaitMs: WAIT, withoutAskingPerDay: { kie: 500 } } },
    env: { KIE_API_KEY: KEY, ABRACADABRA_KIE_PRICES: NO_PRICES },
  });
  const at = await chat("No price, so it asks");
  const sent = orders();
  const made = await at.ask("POST", "make", { kind: "picture", prompt: "A red kite over a harbour", source: "kie" });
  assert.deepEqual([made.status, made.body.state], [200, "asked"]);
  assert.equal(orders(), sent, "nothing was ordered");
  const mine = (await cards()).filter((card) => card.studio && card.room === at.room);
  assert.deepEqual(mine.map((card) => [card.studio.price, card.studio.money]), [["Prices: kie.ai/pricing", ""]]);
  assert.ok((await notes(at.room)).some((line) => line.includes("asks first: its price is not known before it is made.")));
  // Your yes orders it, as with a price.
  await answer(mine[0].id, "make");
  assert.equal((await over(at, made.body.request)).state, "done");
  assert.equal(orders(), sent + 1);
});
