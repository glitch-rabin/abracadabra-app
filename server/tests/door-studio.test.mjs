// The Studio, for agents. Through its door an agent can look at the Studio's models and ask for a picture, a
// video or a sound to be made in its chat's project. Within a source's allowance a day it is made at once
// (door-studio-free.test.mjs). These checks set no allowance, so every order gets the card:
// - Asking puts a card into the chat with the model and the price. Nothing is sent, and nothing is spent, until
//   you say yes on the app's own page. The card has no "always allow".
// - The card stays when the agent's answer is over, and counts as something that needs you.
// - After your yes it is a job like any other: on the project's wall, saved in its folder. The chat gets a line,
//   and the agent finds the file when it looks again. After your no, nothing is ordered and the agent is told.
// - The agent is not kept waiting for you: asking answers at once that it asked, and looking again waits a
//   moment at most.
// These checks ask the server the way a door does (with a door's pass), on a stand-in for Kie. Nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeKie, fakeHiggsfield, png } from "./helpers.mjs";

const KEY = "stand-in-key-0001";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const WAIT = 1500; // how long the door waits for you, and for the job, before it answers the agent anyway
let kie;
let higgs;
let s;

before(async () => {
  kie = await fakeKie({ key: KEY });
  higgs = await fakeHiggsfield({ signedIn: true });
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl")),
      fakeAgent("claude", path.join(dir, "claude.jsonl")),
      // These two ask for an OK before they use a tool, each in the way a real program does it: by the tool's
      // name, and the way the real Antigravity was seen to (a name of its own, an OK before every tool).
      fakeAgent("careful", path.join(dir, "careful.jsonl"), { permissions: "ask", asks: "named" }),
      fakeAgent("prefixed", path.join(dir, "prefixed.jsonl"), { permissions: "ask", style: "prefixed" }),
    ],
    // The door waits a moment for your answer before it tells the agent to look again later: short here.
    config: { studio: { base: kie.base, uploads: kie.base, pollMs: 15, doorWaitMs: WAIT } },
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
async function chat(name, agent = "codex") {
  const project = (await s.post("/api/projects", { name })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  await s.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: [agent] });
  await s.answerFrom(room, agent);
  const door = s.lines(path.join(s.dir, `${agent}.jsonl`)).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": agent, "X-Abracadabra-Room": room, "Content-Type": "application/json" };
  const ask = (method, address, body) => fetch(`${s.base}/api/door/studio/${address}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) }).then(async (res) => ({ status: res.status, body: await res.json().catch(() => null) }));
  return { project, room, ask, headers };
}
const jobs = async () => (await s.get("/api/studio")).body.jobs;
const asks = async () => (await s.get("/api/state")).body.asks;
const orders = () => kie.calls.filter((call) => call.path === "/api/v1/jobs/createTask").length;
const answer = (id, optionId) => s.post(`/api/asks/${id}`, { optionId });
/** Look again until the request is over. */
async function over(at, request) {
  for (let tries = 0; tries < 80; tries++) {
    const got = (await at.ask("GET", `status?request=${request}`)).body;
    if (!["asked", "making"].includes(got.state)) return got;
  }
  throw new Error("the request did not end in time");
}

test("through its door an agent sees the Studio's models, and what one of them takes", async () => {
  const at = await chat("Models");
  const pictures = (await at.ask("GET", "models?kind=picture")).body;
  assert.ok(pictures.models.length >= 10, "the pictures' models of every source that is ready");
  assert.deepEqual(Object.keys(pictures.models[0]).sort(), ["from", "id", "kind", "name", "source", "sourceName"]);
  assert.deepEqual([pictures.models[0].source, pictures.models[0].sourceName, pictures.models[0].kind, pictures.models[0].name], ["kie", "Kie", "picture", "Nano Banana 2.1"]);
  assert.ok(pictures.models.every((model) => model.kind === "picture"));
  // A few words find a model by its name, and the list says how many more there are than it shows.
  const found = (await at.ask("GET", "models?kind=video&find=seedance")).body;
  assert.ok(found.models.length >= 1 && found.models.every((model) => /seedance/i.test(model.name)), JSON.stringify(found.models.map((model) => model.name)));
  const all = (await at.ask("GET", "models?kind=video")).body;
  assert.deepEqual([all.models.length, all.more > 0], [40, true], "a long list is cut, and says so");
  assert.equal((await at.ask("GET", "models?kind=poems")).status, 400);
  // What one model takes: its shapes, lengths, settings and places, and what it costs as it starts.
  const one = (await at.ask("GET", "model?source=kie&id=nano-banana-2-1")).body;
  assert.deepEqual([one.name, one.kind, one.from], ["Nano Banana 2.1", "picture", "both"]);
  assert.ok(one.modes.words.shapes.includes("16:9") && Array.isArray(one.modes.words.settings));
  assert.equal(one.price, "About 4 credits ($0.02)", "as it starts: at 1K");
  assert.equal((await at.ask("GET", "model?source=kie&id=no-such-model")).status, 404);
});

test("an agent's order is not made: a card asks you first, with the model and the price", async () => {
  const at = await chat("Asking");
  const [before, sent] = [(await jobs()).length, orders()];
  const started = Date.now();
  const asked = await at.ask("POST", "make", { kind: "picture", prompt: "A red kite over a harbour", shape: "16:9" });
  assert.equal(asked.status, 200);
  assert.ok(Date.now() - started < WAIT + 1500, "the agent is not kept waiting for you: the door answers after its own short wait");
  assert.deepEqual([asked.body.state, typeof asked.body.request], ["asked", "string"]);
  assert.match(asked.body.words, /^Sam was asked/);
  // Nothing was ordered and nothing was spent.
  assert.deepEqual([(await jobs()).length, orders()], [before, sent]);
  // The card: who asks, what for, with which model and at what price, and two answers. No "always".
  const [card] = (await asks()).filter((one) => one.id === asked.body.request);
  assert.deepEqual(
    { room: card.room, agent: card.agent, turn: card.turn, title: card.title, options: card.options, studio: card.studio },
    {
      room: at.room,
      agent: "codex",
      turn: "",
      title: "make a picture with Nano Banana 2.1",
      options: [
        { id: "make", name: "Make it", kind: "allow_once" },
        { id: "no", name: "Not now", kind: "reject_once" },
      ],
      studio: { kind: "picture", source: "kie", sourceName: "Kie", model: "nano-banana-2-1", modelName: "Nano Banana 2.1", price: "About 4 credits", money: "$0.02", words: "A red kite over a harbour", shape: "16:9", seconds: 0, settings: [], files: [] },
    },
  );
  assert.equal(card.detail, "About 4 credits ($0.02)\nA red kite over a harbour");
  // It stays when the agent's answer is long over, and the agent can look again: still asked.
  assert.equal((await s.get("/api/state")).body.turns.length, 0);
  const again = await at.ask("GET", `status?request=${asked.body.request}`);
  assert.deepEqual([again.status, again.body.state], [200, "asked"]);
  await answer(card.id, "no");
});

test("you say yes: it is made in the chat's project as a job like any other, the chat gets a line, and the agent finds the file", async () => {
  const at = await chat("Yes");
  const sent = orders();
  const asked = (await at.ask("POST", "make", { kind: "picture", prompt: "A red kite over a harbour", settings: { resolution: "2K" } })).body;
  assert.equal((await answer(asked.request, "make")).status, 200);
  // One look right after your yes: it waits a moment for the job, and then already says that it is made.
  const done = (await at.ask("GET", `status?request=${asked.request}`)).body;
  assert.deepEqual([done.state, done.files.length, orders() - sent], ["done", 1, 1]);
  assert.match(done.files[0], /\/studio\/a-red-kite-over-a-harbour-[a-z0-9]+\.png$/);
  assert.ok(done.files[0].startsWith(at.project.folder + "/") && fs.existsSync(done.files[0]), "the file itself, where the agent can read it");
  assert.match(done.words, /^It is made\./);
  // A job like any other: on the project's wall, under the agent that asked for it, with what you set.
  const job = (await jobs()).find((one) => one.id === done.job);
  assert.deepEqual([job.project, job.state, job.by, job.modelName, job.settings], [at.project.id, "done", "codex", "Nano Banana 2.1", { resolution: "2K" }]);
  assert.equal((await s.get(`/api/projects/${at.project.id}/made`)).body.items.length, 1);
  // The chat says what you allowed, and that it is ready.
  const lines = (await s.get(`/api/rooms/${at.room}/messages`)).body.filter((line) => line.kind === "note").map((line) => line.text);
  assert.deepEqual(lines.slice(-2), ["You said yes: Codex makes a picture with Nano Banana 2.1. About 6 credits ($0.03)", "The picture Codex asked for is ready. It is on the Studio's wall of this project."]);
  // The card is gone, and a second yes to it orders nothing more.
  assert.equal((await asks()).filter((one) => one.id === asked.request).length, 0);
  assert.equal((await answer(asked.request, "make")).status, 404);
  assert.equal(orders() - sent, 1);
});

test("you say no: nothing is ordered, and the agent is told so", async () => {
  const at = await chat("No");
  const [before, sent] = [(await jobs()).length, orders()];
  const asked = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite nobody wants" })).body;
  await answer(asked.request, "no");
  const got = (await at.ask("GET", `status?request=${asked.request}`)).body;
  assert.deepEqual([got.state, got.words], ["refused", "Sam said no to this. Do not ask for it again unless Sam asks you to."]);
  assert.deepEqual([(await jobs()).length, orders()], [before, sent]);
  assert.equal((await s.get(`/api/rooms/${at.room}/messages`)).body.at(-1).text, "You said no to Codex's picture with Nano Banana 2.1.");
  // An answer that is neither of the card's two (a made-up one, or none at all) is a no as well: nothing is ordered.
  for (const body of [{ optionId: "always" }, {}]) {
    const again = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite with an unclear answer" })).body;
    assert.equal((await s.post(`/api/asks/${again.request}`, body)).status, 200);
    assert.equal((await at.ask("GET", `status?request=${again.request}`)).body.state, "refused", JSON.stringify(body));
  }
  assert.deepEqual([(await jobs()).length, orders()], [before, sent]);
});

test("an agent that waits on its request is told the moment you answer, not when its wait runs out", async () => {
  const at = await chat("Woken");
  const asked = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite that waits" })).body;
  const started = Date.now();
  const waiting = at.ask("GET", `status?request=${asked.request}`); // the agent looks again, and waits
  await sleep(200);
  await answer(asked.request, "no");
  const told = await waiting;
  assert.equal(told.body.state, "refused");
  assert.ok(Date.now() - started < WAIT - 500, `it was told ${Date.now() - started} ms after it started to wait (its wait is ${WAIT} ms)`);
});

test("only you can say yes: an agent's door cannot answer the card, and neither can a program without a pass", async () => {
  const at = await chat("Only you");
  const sent = orders();
  const asked = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite that orders itself" })).body;
  const byDoor = await fetch(`${s.base}/api/asks/${asked.request}`, { method: "POST", headers: at.headers, body: JSON.stringify({ optionId: "make" }) });
  const byNobody = await fetch(`${s.base}/api/asks/${asked.request}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ optionId: "make" }) });
  assert.deepEqual([byDoor.status, byNobody.status], [403, 403]);
  await sleep(100);
  assert.deepEqual([(await at.ask("GET", `status?request=${asked.request}`)).body.state, orders()], ["asked", sent]);
  await answer(asked.request, "no");
});

test("an order that cannot be made is told to the agent at once in plain words, and no card is shown for it", async () => {
  const at = await chat("Cannot");
  const cards = (await asks()).length;
  for (const [fields, words] of [
    [{ kind: "picture", prompt: "" }, "Say what to make first."],
    [{ kind: "picture", prompt: "A kite", model: "no-such-model" }, 'No service in the Studio has the model "no-such-model" for a picture. Look for its id with studio_models.'],
    [{ kind: "picture", prompt: "A kite", source: "kie", model: "no-such-model" }, "Pick a model from the list."],
    [{ kind: "picture", prompt: "A kite", source: "no-such-source" }, "Pick where to make it: that one is not set up here any more."],
    [{ kind: "picture", prompt: "A kite", settings: { resolution: "9K" } }, 'Nano Banana 2.1 has no "9K" for Resolution. Pick it again.'],
    [{ kind: "poem", prompt: "A kite" }, "The Studio makes a picture, a video or a sound. Say which."],
    [{ kind: "picture", prompt: "A kite", files: ["/etc/hosts"] }, "That file is gone, or it is outside this project's folder."],
  ]) {
    const got = await at.ask("POST", "make", fields);
    assert.deepEqual([got.status, got.body], [400, { error: words }], JSON.stringify(fields));
  }
  assert.equal((await asks()).length, cards);
});

test("a chat does not fill up with cards: three wait for you at most, and each agent only sees its own requests", async () => {
  const at = await chat("Many");
  const made = [];
  for (const words of ["One", "Two", "Three"]) made.push((await at.ask("POST", "make", { kind: "picture", prompt: words })).body.request);
  const fourth = await at.ask("POST", "make", { kind: "picture", prompt: "Four" });
  assert.deepEqual([fourth.status, fourth.body], [429, { error: "Three requests already wait for Sam's answer in this chat. Wait for those first." }]);
  // Another agent in the same chat does not see it either: a request is its agent's own.
  await s.post(`/api/rooms/${at.room}/messages`, { text: "Hello.", to: ["claude"] });
  await s.answerFrom(at.room, "claude");
  const theirs = s.lines(path.join(s.dir, "claude.jsonl")).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const pass = theirs.env.find((one) => one.name === "ABRACADABRA_PASS").value;
  const asClaude = await fetch(`${s.base}/api/door/studio/status?request=${made[0]}`, { headers: { Authorization: `Bearer ${pass}`, "X-Abracadabra-Agent": "claude", "X-Abracadabra-Room": at.room } });
  assert.equal(asClaude.status, 404);
  // Another chat's door does not see this chat's requests.
  const other = await chat("Elsewhere");
  assert.equal((await other.ask("GET", `status?request=${made[0]}`)).status, 404);
  assert.deepEqual((await other.ask("GET", "status?request=no-such-request")).body, { error: "That request is not known here. If the app was restarted since, ask again." });
  for (const id of made) await answer(id, "no");
});

test("looking again waits a moment for it to be made, and says how it ended when it fails", async () => {
  const at = await chat("Fails");
  const asked = (await at.ask("POST", "make", { kind: "picture", prompt: "fail: The picture was flagged" })).body;
  await answer(asked.request, "make");
  const ended = await over(at, asked.request);
  assert.deepEqual([ended.state, ended.files], ["failed", []]);
  assert.match(ended.words, /^It could not be made: .*The picture was flagged/);
  assert.match((await s.get(`/api/rooms/${at.room}/messages`)).body.at(-1).text, /^The picture Codex asked for could not be made: .*The picture was flagged/);
});

test("after a restart of the app an open request is gone, with its card, and the agent is told to ask again", async () => {
  const at = await chat("Restart");
  const asked = (await at.ask("POST", "make", { kind: "picture", prompt: "A kite before the restart" })).body;
  await s.restart();
  assert.equal((await asks()).length, 0);
  const got = await at.ask("GET", `status?request=${asked.request}`);
  assert.deepEqual([got.status, got.body], [404, { error: "That request is not known here. If the app was restarted since, ask again." }]);
});

test("a source that names a price only when asked is asked: Higgsfield's card shows what its program estimates, and nothing is sent for it", async () => {
  const at = await chat("Higgsfield");
  const since = (from) => higgs.asked().slice(from).filter((words) => words[0] === "generate");
  let from = higgs.asked().length;
  const asked = (await at.ask("POST", "make", { kind: "picture", source: "higgsfield", model: "nano_banana_2", prompt: "A red kite", shape: "16:9", settings: { resolution: "4k" } })).body;
  const [card] = (await asks()).filter((one) => one.id === asked.request);
  assert.deepEqual([card.studio.sourceName, card.studio.modelName, card.studio.price, card.studio.money, card.detail], ["Higgsfield", "Nano Banana Pro", "About 4 credits", "", "About 4 credits\nA red kite"]);
  // The program was asked its own question for an estimate, with what the order would carry. Nothing was ordered.
  assert.deepEqual(since(from), [["generate", "cost", "nano_banana_2", "--prompt", "A red kite", "--aspect_ratio", "16:9", "--resolution", "4k", "--json"]]);
  await answer(asked.request, "no");

  // With a picture to start from, the estimate is asked without the file: the program would send it to
  // Higgsfield just to name a price.
  const up = await fetch(`${s.base}/api/projects/${at.project.id}/refs`, { method: "POST", headers: { "Content-Type": "application/octet-stream", "X-File-Name": "kite.png", Cookie: s.pass }, body: png(8, 8) }).then((res) => res.json());
  from = higgs.asked().length;
  const withFile = (await at.ask("POST", "make", { kind: "video", source: "higgsfield", model: "veo3_1", prompt: "It starts to fly", seconds: 6, files: [up.file] })).body;
  const [moving] = (await asks()).filter((one) => one.id === withFile.request);
  assert.deepEqual([moving.studio.price, moving.studio.files, moving.studio.seconds], ["About 36 credits", ["kite.png"], 6]);
  assert.deepEqual(since(from), [["generate", "cost", "veo3_1", "--prompt", "It starts to fly", "--aspect_ratio", "16:9", "--duration", "6", "--json"]]);
  // After your yes the order itself carries the file.
  await answer(withFile.request, "make");
  await over(at, withFile.request);
  assert.ok(higgs.asked().some((words) => words[1] === "create" && words.includes("--start-image")));

  // When the program does not say, the card says so plainly, and the question is still yours.
  higgs.set({ costSays: "no" });
  try {
    const dark = (await at.ask("POST", "make", { kind: "picture", source: "higgsfield", model: "nano_banana_2", prompt: "A blue kite" })).body;
    const [other] = (await asks()).filter((one) => one.id === dark.request);
    assert.deepEqual([other.studio.price, other.studio.money, other.detail], ["Price not known", "", "Price not known\nA blue kite"]);
    await answer(dark.request, "no");
  } finally {
    higgs.set({ costSays: "" });
  }
  // What one model costs as it starts is asked the same way.
  assert.equal((await at.ask("GET", "model?source=higgsfield&id=nano_banana_2")).body.price, "About 2 credits");
});

// ---------------------------------------------------------------- through the door program itself
/** Say something to one agent in a chat and wait for its next answer. */
async function tell(room, agent, text, after) {
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return s.answerFrom(room, agent, after);
}

test("an agent uses the door it was handed: it looks at the models, asks for a picture, and finds the file after your yes", async () => {
  const project = (await s.post("/api/projects", { name: "By the door" })).body;
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  // The models, in words an agent can read and act on.
  const list = await tell(room, "codex", "studio models: picture | banana 2.1", 0);
  assert.equal(list.text, ["Services for a picture: Kie (1).", "1 model shown:", "- Nano Banana 2.1 (Kie), made from words, or from a picture. source: kie, id: nano-banana-2-1", "", 'For what one takes and costs, use "studio_model". To have something made, use "studio_make".'].join("\n"));
  const one = await tell(room, "codex", "studio model: kie | nano-banana-2-1", 1);
  assert.match(one.text, /^Nano Banana 2\.1 \(Kie\), makes a picture\. source: kie, id: nano-banana-2-1\nPrice as it starts: About 4 credits \(\$0\.02\)\nFrom words alone:\n/);
  assert.match(one.text, /\n {2}- shapes: .*16:9.* \(starts at 1:1\)\n/);
  assert.match(one.text, /\n {2}- setting "resolution" \(Resolution\): 1K, 2K, 4K \(starts at 1K\)\n/);
  assert.match(one.text, /\n {2}- can add: Pictures, up to 10\n/);
  // It asks. The card is yours to answer; the agent's answer says that you were asked, and how to look again.
  const sent = orders();
  const asked = await tell(room, "codex", "studio make: picture | A paper boat on a pond", 2);
  const id = /\nRequest id: ([0-9a-f]{12})$/.exec(asked.text)?.[1];
  assert.equal(asked.text, `Sam was asked, with the model and the price. Nothing is ordered until Sam says yes. Look again with this request's id. Do not ask for the same thing a second time.\nRequest id: ${id}`);
  const [card] = (await asks()).filter((item) => item.id === id);
  assert.deepEqual([card.agent, card.room, card.studio.words, card.studio.modelName, orders() - sent], ["codex", room, "A paper boat on a pond", "Nano Banana 2.1", 0]);
  // The steps of its answers say in plain words what it did at the door.
  assert.deepEqual(
    [list, one, asked].map((said) => said.steps.map(({ kind, title, status }) => ({ kind, title, status }))),
    [
      [{ kind: "search", title: "Looked at the Studio's models for a picture", status: "completed" }],
      [{ kind: "read", title: "Looked at what a Studio model takes: nano-banana-2-1", status: "completed" }],
      [{ kind: "other", title: 'Asked the Studio to make a picture: "A paper boat on a pond"', status: "completed" }],
    ],
  );
  // You say yes. The agent looks again and is told where the file is.
  await answer(id, "make");
  const later = await tell(room, "codex", `studio status: ${id}`, 3);
  assert.match(later.text, new RegExp(`^It is made\\. The file: ${project.folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/studio/a-paper-boat-on-a-pond-[a-z0-9]+\\.png\\nRequest id: ${id}$`));
  assert.deepEqual(later.steps.map(({ kind, title }) => ({ kind, title })), [{ kind: "read", title: "Looked how a request to the Studio stands" }]);
  // What cannot be asked for comes back in plain words, as the tool's own no.
  const wrong = await tell(room, "codex", "studio make: picture | A kite | no-such-model", 4);
  assert.equal(wrong.text, 'No service in the Studio has the model "no-such-model" for a picture. Look for its id with studio_models.');
  assert.equal((await tell(room, "codex", "studio models: poem", 5)).text, "The Studio makes a picture, a video or a sound. Say which.");
});

test("an agent that asks before every tool is not made to ask twice: the door's own tools need no OK, the card is the one question", async () => {
  for (const agent of ["careful", "prefixed"]) {
    const project = (await s.post("/api/projects", { name: `Asks first (${agent})` })).body;
    const room = (await s.post("/api/rooms", { project: project.id })).body.id;
    const asked = await tell(room, agent, `studio make: picture | A lighthouse (${agent})`, 0);
    assert.match(asked.text, /^Sam was asked/, `${agent}: its own question about the tool was answered for it`);
    const open = (await asks()).filter((item) => item.room === room);
    assert.deepEqual(open.map((item) => [Boolean(item.studio), item.studio?.words]), [[true, `A lighthouse (${agent})`]], `${agent}: one card, the Studio's`);
    assert.deepEqual(asked.steps.map(({ kind, title }) => ({ kind, title })), [{ kind: "other", title: `Asked the Studio to make a picture: "A lighthouse (${agent})"` }]);
    await answer(open[0].id, "no");
  }
});

test("the door itself offers the Studio's tools next to the memory's, and each says what it is for", async () => {
  const { spawn } = await import("node:child_process");
  const readline = await import("node:readline");
  const { root } = await import("./helpers.mjs");
  const door = spawn(process.execPath, [path.join(root, "server/memory-door.mjs")], { env: { ...process.env, ABRACADABRA_URL: s.base, ABRACADABRA_AGENT: "codex", ABRACADABRA_ROOM: s.room }, stdio: ["pipe", "pipe", "inherit"] });
  const answers = [];
  readline.createInterface({ input: door.stdout }).on("line", (line) => answers.push(JSON.parse(line)));
  const ask = async (id, method, params) => {
    door.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    for (let tries = 0; tries < 200; tries++) {
      const found = answers.find((item) => item.id === id);
      if (found) return found;
      await sleep(10);
    }
    throw new Error(`the door did not answer "${method}"`);
  };
  try {
    const { tools } = (await ask(1, "tools/list", {})).result;
    assert.deepEqual(tools.map((tool) => tool.name), [
      "search",
      "read",
      "save",
      "studio_models",
      "studio_model",
      "studio_make",
      "studio_status",
      "studio_library",
      "studio_app_control",
      "studio_video_edit",
      "hive_agents",
      "hive_board_read",
      "hive_board_write",
      "hive_delegate",
      "hive_wait",
      "hive_result",
      "hive_cancel",
      "workspace_status",
      "workspace_overview",
      "socials_ideas",
      "socials_drafts",
      "socials_draft",
      "tools_list",
      "tools_create",
      "tools_run",
      "connections_list",
      "connections_read",
    ]);
    for (const tool of tools) assert.ok(tool.description.length > 40 && tool.inputSchema.type === "object", `${tool.name} is described`);
    assert.deepEqual(tools.slice(3, 7).map((tool) => tool.inputSchema.required), [["kind"], ["source", "id"], ["kind"], ["request"]]);
    assert.match(tools[5].description, /made at once/);
    assert.match(tools[5].description, /a card with the model and the price/);
    assert.match(tools[5].description, /costs/);
    // Started by hand, without a door's pass: the Studio lets it in nowhere either, and says so plainly.
    const { result } = await ask(2, "tools/call", { name: "studio_make", arguments: { kind: "picture", prompt: "A kite" } });
    assert.deepEqual([result.isError, result.content[0].text], [true, "The Studio did not let this chat in. Tell the person, in these words: the chat has to be started anew, or abracadabra restarted."]);
    const unknown = await ask(3, "tools/call", { name: "studio_everything", arguments: {} });
    assert.deepEqual([unknown.result.isError, unknown.result.content[0].text], [true, 'This door has no tool called "studio_everything". It has: search, read, save, studio_models, studio_model, studio_make, studio_status, studio_library, studio_app_control, studio_video_edit, hive_agents, hive_board_read, hive_board_write, hive_delegate, hive_wait, hive_result, hive_cancel, workspace_status, workspace_overview, socials_ideas, socials_drafts, socials_draft, tools_list, tools_create, tools_run, connections_list, connections_read.']);
  } finally {
    door.kill();
  }
});
