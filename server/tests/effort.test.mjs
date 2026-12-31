// How hard an agent thinks is its own program's business. Each program has its own effort levels (Codex goes up
// to "ultra", Claude has "default" and "max", Grok lists the highest first), the levels can differ per model, and
// some programs have one more switch of their own (Claude's "ultracode", Codex's "fast-mode").
// abracadabra shows what the program offers, never a list of its own, and sets a level through the program's
// own setting. Until you pick, the program's own level is in use.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "./helpers.mjs";

let s;
let chat;
const logs = {};
const FAST = {
  id: "fast-mode",
  name: "Fast mode",
  description: "1.5x speed, increased usage",
  now: "on",
  options: [
    { value: "off", name: "Off", description: "Default speed, normal usage" },
    { value: "on", name: "On", description: "1.5x speed, increased usage" },
  ],
};

// Like Claude's adapter since its 0.109 (seen with 0.114.0, 4 Dec 2026): its Fast switch sits in the group "speed".
const SPEED = {
  id: "fast",
  name: "Fast",
  description: "Faster answers, more usage",
  now: "off",
  category: "speed",
  options: [
    { value: "off", name: "Off", description: "" },
    { value: "on", name: "On", description: "" },
  ],
};

before(async () => {
  chat = await fakeModelServer(["echo"]);
  s = await startServer({
    agents: (dir) => {
      for (const id of ["coder", "thinker", "plain", "lister", "early", "speedy"]) logs[id] = path.join(dir, `${id}.jsonl`);
      return [
        // Like Codex: six levels, the smaller model lacks the top one, a new session starts at "low", and a switch of its own.
        fakeAgent("coder", logs.coder, {
          models: "option",
          levels: "low:Low:Fast responses with lighter reasoning,medium:Medium,high:High,xhigh:Xhigh:Extra high reasoning depth,max:Max,ultra:Ultra:Maximum reasoning with automatic task delegation",
          levelsSmall: "low:Low,medium:Medium,high:High,xhigh:Xhigh,max:Max",
          startsAt: "low",
          extra: FAST,
        }),
        // Like Grok: the highest first, in its own words. And like Claude's smallest model: one model has no effort to set.
        fakeAgent("thinker", logs.thinker, { models: "option", levels: "xhigh:Extra High:Maximum reasoning for the hardest tasks.,high:High,medium:Medium,low:Low", levelsSmall: "none", startsAt: "xhigh" }),
        fakeAgent("plain", logs.plain, { models: "option", effort: "low" }), // three levels without names; the config already says "low"
        fakeAgent("lister", logs.lister, { models: "own" }), // like Hermes: no settings at all
        { id: "chat", name: "Chat", kind: "openai", baseUrl: chat.baseUrl, model: "echo" },
        // Like Claude since its adapter 0.109: the Fast switch is in the group "speed".
        fakeAgent("speedy", logs.speedy, { models: "option", extra: SPEED }),
        // Nobody asks this one for its models: its first contact is an answer.
        fakeAgent("early", logs.early, { models: "option", levels: "low:Low,medium:Medium,high:High,xhigh:Xhigh,max:Max,ultra:Ultra", levelsSmall: "low:Low,medium:Medium,high:High", startsAt: "medium" }),
      ];
    },
  });
  // The page asks for an agent's models when it shows the agent. That is also when the server learns the levels.
  for (const id of ["coder", "thinker", "plain", "lister", "chat", "speedy"]) await s.get(`/api/agents/${id}/models`);
});

after(async () => {
  await s?.stop();
  chat?.stop();
});

const ask = async (agent, text = "Hello.") => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return s.answerFrom(room, agent);
};
const agentNow = async (id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);
const lastPrompt = (id) => s.lines(logs[id]).findLast((line) => line.prompt);
const ids = (list) => list.map((item) => item.id);

test("the levels are the program's own: its list, its order, its names and its words. Until you pick, its own level is in use", async () => {
  const coder = await agentNow("coder");
  assert.deepEqual(coder.efforts, [
    { id: "low", name: "Low", about: "Fast responses with lighter reasoning" },
    { id: "medium", name: "Medium", about: "" },
    { id: "high", name: "High", about: "" },
    { id: "xhigh", name: "Xhigh", about: "Extra high reasoning depth" },
    { id: "max", name: "Max", about: "" },
    { id: "ultra", name: "Ultra", about: "Maximum reasoning with automatic task delegation" },
  ]);
  assert.equal(coder.effort, "low", "nothing is picked: the level the program starts at");

  const thinker = await agentNow("thinker");
  assert.deepEqual(ids(thinker.efforts), ["xhigh", "high", "medium", "low"], "the program's own order");
  assert.deepEqual([thinker.efforts[0].name, thinker.effort], ["Extra High", "xhigh"]);

  // Reading the levels sent nothing to a model, and the one session it took is closed again.
  assert.deepEqual(s.prompts(logs.coder), []);
  assert.equal(s.lines(logs.coder).filter((line) => line.closed).length, 1);
});

test("a level you pick is kept, and the next answer is written at that level", async () => {
  const picked = await s.post("/api/agents/coder/effort", { effort: "ultra" });
  assert.deepEqual([picked.status, picked.body.effort], [200, "ultra"]);
  assert.equal(s.settings().agents.coder.effort, "ultra");
  await ask("coder");
  assert.equal(lastPrompt("coder").effort, "ultra");
});

test("a level the program does not offer is refused, in words that name it", async () => {
  const refused = await s.post("/api/agents/coder/effort", { effort: "turbo" });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /Coder.*"turbo"/);
  assert.equal((await agentNow("coder")).effort, "ultra", "what was picked before stays");
  // Grok's highest is "xhigh": "max" is another program's level.
  assert.equal((await s.post("/api/agents/thinker/effort", { effort: "max" })).status, 400);
});

test("the levels belong to the model: another model can offer fewer, and a level it lacks is not used there", async () => {
  // "ultra" is picked. The smaller model stops at "max".
  const small = (await s.post("/api/agents/coder/model", { model: "small" })).body;
  assert.deepEqual(ids(small.efforts), ["low", "medium", "high", "xhigh", "max"]);
  assert.equal(small.effort, "low", "the picked level is not offered here: the program's own level is in use, and the page says so");
  await ask("coder");
  assert.deepEqual([lastPrompt("coder").model, lastPrompt("coder").effort], ["small", "low"]);

  // Back on the bigger model, the level you picked is in use again.
  const big = (await s.post("/api/agents/coder/model", { model: "big" })).body;
  assert.deepEqual([ids(big.efforts).at(-1), big.effort], ["ultra", "ultra"]);
  await ask("coder");
  assert.deepEqual([lastPrompt("coder").model, lastPrompt("coder").effort], ["big", "ultra"]);
});

test("a model without an effort to set has no levels", async () => {
  const small = (await s.post("/api/agents/thinker/model", { model: "small" })).body;
  assert.deepEqual([small.efforts, small.effort], [[], ""]);
  assert.equal((await s.post("/api/agents/thinker/effort", { effort: "high" })).status, 400);
  const big = (await s.post("/api/agents/thinker/model", { model: "big" })).body;
  assert.equal(big.efforts.length, 4);
});

test("a program's own switch is shown with the program's words, and can be set: it is kept, and the next answer uses it", async () => {
  const before = (await agentNow("coder")).extras;
  assert.deepEqual(before, [
    {
      id: "fast-mode",
      name: "Fast mode",
      about: "1.5x speed, increased usage",
      value: "on", // nothing is set: the program's own
      list: [
        { id: "off", name: "Off", about: "Default speed, normal usage" },
        { id: "on", name: "On", about: "1.5x speed, increased usage" },
      ],
    },
  ]);
  await ask("coder");
  assert.equal(lastPrompt("coder")["fast-mode"], "on");

  const set = await s.post("/api/agents/coder/setting", { id: "fast-mode", value: "off" });
  assert.deepEqual([set.status, set.body.extras[0].value], [200, "off"]);
  assert.deepEqual(s.settings().agents.coder.settings, { "fast-mode": "off" });
  await ask("coder");
  assert.equal(lastPrompt("coder")["fast-mode"], "off");

  // Only what the program lists can be set.
  assert.equal((await s.post("/api/agents/coder/setting", { id: "fast-mode", value: "warp" })).status, 400);
  assert.equal((await s.post("/api/agents/coder/setting", { id: "model", value: "small" })).status, 400, "the model has its own way");
  assert.equal((await s.post("/api/agents/coder/setting", { id: "nonsense", value: "on" })).status, 400);
  assert.deepEqual((await agentNow("thinker")).extras, [], "a program without such a switch shows none");
});

test("a switch the program puts in its speed group, like Claude's Fast since its adapter 0.109, is shown and set like the others", async () => {
  assert.deepEqual((await agentNow("speedy")).extras.map(({ id, value }) => ({ id, value })), [{ id: "fast", value: "off" }]);
  const set = await s.post("/api/agents/speedy/setting", { id: "fast", value: "on" });
  assert.deepEqual([set.status, set.body.extras?.[0]?.value], [200, "on"]);
  await ask("speedy");
  assert.equal(lastPrompt("speedy").fast, "on", "the next answer uses it");
});

test("what you picked is still there after a restart", async () => {
  await s.restart();
  await s.get("/api/agents/coder/models");
  const coder = await agentNow("coder");
  assert.deepEqual([coder.effort, coder.extras[0].value], ["ultra", "off"]);
});

test("three levels without names still work, and an effort from an older config is in use", async () => {
  // Since the restart nobody asked this program anything: the page still shows the effort the config holds.
  assert.deepEqual([(await agentNow("plain")).efforts, (await agentNow("plain")).effort], [[], "low"]);
  await s.get("/api/agents/plain/models");
  const plain = await agentNow("plain");
  assert.deepEqual(plain.efforts, [
    { id: "low", name: "low", about: "" },
    { id: "medium", name: "medium", about: "" },
    { id: "high", name: "high", about: "" },
  ]);
  assert.equal(plain.effort, "low");
  await ask("plain");
  assert.equal(lastPrompt("plain").effort, "low");
});

test("an agent without levels has no effort to set: a program that lists none, and a chat model", async () => {
  for (const id of ["lister", "chat"]) {
    const agent = await agentNow(id);
    assert.deepEqual([agent.efforts, agent.effort, agent.extras], [[], "", []], id);
    const refused = await s.post(`/api/agents/${id}/effort`, { effort: "low" });
    assert.equal(refused.status, 400, id);
    assert.match(refused.body.error, /no effort/i);
  }
});

test("an agent that answered before anyone asked for its models still knows what each of its models offers", async () => {
  await ask("early"); // its first contact is an answer, not a look at its list
  assert.equal((await agentNow("early")).effort, "medium", "on its own model: the level the program starts at");
  const small = (await s.post("/api/agents/early/model", { model: "small" })).body;
  assert.deepEqual([ids(small.efforts), small.effort], [["low", "medium", "high"], "medium"]);
  const big = (await s.post("/api/agents/early/model", { model: "big" })).body;
  assert.equal(big.efforts.length, 6);
});
