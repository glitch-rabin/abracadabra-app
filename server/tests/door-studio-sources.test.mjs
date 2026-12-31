// The Studio, for agents: every service in view. An agent picks the service itself, and switches without a
// switch being flipped for it first.
// Until then an agent saw 40 models at most, Kie's first: Kie alone has more than 40 for a picture or a video, so
// Higgsfield's never showed, and words like "higgsfield" found only models with that word in their own name. In two
// days Claude ordered 48 things, all on Kie, after looking for Higgsfield's models five times.
// - The list shares its room between the services that are ready, so each one shows, and it names every service
//   with how many models it has for this.
// - "source" lists one service's models. A service's name finds its models.
// - An order that names a model and no service goes to the service that has that model.
// - The tools say that any service may be used, and that nobody has to switch anything first.
// These checks ask the server the way a door does (with a door's pass), on stand-ins for Kie and Higgsfield, and
// through a stand-in agent. Nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeKie, fakeHiggsfield } from "./helpers.mjs";

const KEY = "stand-in-key-0004";
let kie;
let higgs;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl"))],
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15, doorWaitMs: 300 } },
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
const sourcesOf = (models) => [...new Set(models.map((model) => model.source))];

/** The tools the door offers, as an agent program lists them (the door is started the way a program starts it). */
async function toolsOfDoor(room) {
  const { spawn } = await import("node:child_process");
  const readline = await import("node:readline");
  const { root } = await import("./helpers.mjs");
  const door = spawn(process.execPath, [path.join(root, "server/memory-door.mjs")], { env: { ...process.env, ABRACADABRA_URL: s.base, ABRACADABRA_AGENT: "codex", ABRACADABRA_ROOM: room }, stdio: ["pipe", "pipe", "inherit"] });
  const answers = [];
  readline.createInterface({ input: door.stdout }).on("line", (line) => answers.push(JSON.parse(line)));
  try {
    door.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} })}\n`);
    for (let tries = 0; tries < 200; tries++) {
      const found = answers.find((item) => item.id === 1);
      if (found) return found.result.tools;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error("the door did not list its tools");
  } finally {
    door.kill();
  }
}

test("the first list already shows every service that is ready, and names each one with how many models it has", async () => {
  const at = await chat("Every service");
  for (const kind of ["picture", "video"]) {
    const got = (await at.ask("GET", `models?kind=${kind}`)).body;
    assert.deepEqual(sourcesOf(got.models).sort(), ["higgsfield", "kie"], `${kind}: both services in the first answer`);
    assert.ok(got.models.length <= 40, "the answer stays short");
    assert.ok(got.more > 0, "and says that there are more");
    const named = Object.fromEntries((got.sources || []).map((one) => [one.id, one]));
    assert.equal(named.higgsfield?.name, "Higgsfield");
    assert.equal(named.kie?.name, "Kie");
    assert.equal(named.higgsfield.models, kind === "picture" ? 3 : 3, "how many models Higgsfield has for this");
    assert.ok(named.kie.models > 40, "Kie has more than one answer shows");
  }
  // Each service keeps its own order: its first model comes first.
  const pictures = (await at.ask("GET", "models?kind=picture")).body.models;
  assert.equal(pictures.find((model) => model.source === "higgsfield").name, "Nano Banana Pro");
  assert.equal(pictures[0].name, "Nano Banana 2.1", "Kie's first model is still the first one shown");
});

test("one service's models on their own, by its id; a service's name finds its models too", async () => {
  const at = await chat("One service");
  const higgsOnly = (await at.ask("GET", "models?kind=video&source=higgsfield")).body;
  assert.deepEqual(higgsOnly.models.map((model) => model.name), ["Kling v3.0", "Google Veo 3.1", "Seedance 2.0"]);
  assert.equal(higgsOnly.more, 0);
  const kieOnly = (await at.ask("GET", "models?kind=video&source=kie")).body;
  assert.deepEqual(sourcesOf(kieOnly.models), ["kie"]);
  const byName = (await at.ask("GET", "models?kind=picture&find=higgsfield")).body;
  assert.deepEqual(byName.models.map((model) => model.name), ["Nano Banana Pro", "Words Only", "Background Remover"]);
  // Words for a model still find it at every service that has it.
  const banana = (await at.ask("GET", "models?kind=picture&find=nano banana pro")).body;
  assert.deepEqual(sourcesOf(banana.models).sort(), ["higgsfield", "kie"]);
  assert.equal((await at.ask("GET", "models?kind=picture&source=nowhere")).status, 404);
});

test("an order that names a model and no service goes to the service that has the model", async () => {
  const at = await chat("Model only");
  const asked = (await at.ask("POST", "make", { kind: "video", prompt: "A kite over the sea", model: "veo3_1" })).body;
  const card = (await s.get("/api/state")).body.asks.find((one) => one.id === asked.request);
  assert.deepEqual([card?.studio.source, card?.studio.modelName], ["higgsfield", "Google Veo 3.1"]);
  await s.post(`/api/asks/${card.id}`, { optionId: "no" });
  // A Kie model the same way, and a model no service has is said plainly.
  const kieAsked = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite", model: "nano-banana-pro" })).body;
  const kieCard = (await s.get("/api/state")).body.asks.find((one) => one.id === kieAsked.request);
  assert.equal(kieCard?.studio.source, "kie");
  await s.post(`/api/asks/${kieCard.id}`, { optionId: "no" });
  const nowhere = await at.ask("POST", "make", { kind: "picture", prompt: "A kite", model: "no-such-model" });
  assert.equal(nowhere.status, 400);
  assert.match(nowhere.body.error, /^No service in the Studio has the model "no-such-model"/);
});

test("through the tools an agent sees every service, and is told it may pick and switch freely", async () => {
  const project = (await s.post("/api/projects", { name: "Through the tools" })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "studio models: picture", to: ["codex"] });
  const said = await s.answerFrom(room, "codex");
  assert.match(said.text, /Kie \(\d+\)/);
  assert.match(said.text, /Higgsfield \(3\)/);
  assert.match(said.text, /Nano Banana Pro \(Higgsfield\)[^\n]*source: higgsfield, id: nano_banana_2/);
  const tools = await toolsOfDoor(room);
  const models = tools.find((tool) => tool.name === "studio_models");
  const make = tools.find((tool) => tool.name === "studio_make");
  assert.match(models.description, /any of them/i);
  assert.match(models.description, /switch/i);
  assert.ok(models.inputSchema.properties.source, "a service can be named");
  assert.match(make.inputSchema.properties.source.description, /service that has (?:the|that) model/i);
});
