// What an agent does in a chat by itself, after its answer.
// With Ultracode on, Claude's answer often ends while its helpers still work ("Research is running in the
// background"). Their questions then came with no answer open, and the app said no to every one of them (100 of 181
// helper steps after the 12:02 answer). When they were done Claude carried on by itself, and the app dropped what it
// wrote: at 12:31 it worked on two carousels for over twenty minutes, and the chat showed nothing.
// - What it does by itself shows in the chat as that agent at work, and counts as work (for the page, and for a
//   release that waits until the app is idle).
// - Its questions follow the chat's own rule: in a project set to "Don't ask" they get a yes, in one that asks they
//   are a card in the chat. After an answer that held strangers' words (the feeds of Socials) they are a card also
//   in "Don't ask".
// - What it writes is posted as a message of its own once it has been quiet for a while. It calls no one.
// - A new message to it posts what it wrote by itself first. Stopping the chat stops that too.
// These checks use a stand-in for Claude (server/tests/fake-agent.mjs, "carry on: WORDS"). Nothing is spent.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

const QUIET_MS = 1500; // how long it must be quiet before what it wrote by itself is posted (90 s in the app)
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let s;
let log;

before(async () => {
  s = await startServer({
    // Like Claude in the config: it asks before it uses a tool, and the project's rule decides.
    agents: (dir) => [fakeAgent("claude", (log = path.join(dir, "claude.jsonl")), { permissions: "ask" })],
    config: { byItselfQuietSeconds: QUIET_MS / 1000 },
  });
});

after(async () => {
  await s?.stop();
});

async function chat(name, hands = "") {
  const project = (await s.post("/api/projects", { name })).body;
  if (hands) assert.equal((await s.post(`/api/projects/${project.id}`, { hands, agreed: true })).status, 200);
  const room = (await s.post("/api/rooms", { project: project.id })).body.id;
  return { project, room };
}
// The chat puts the time and your name before the first line of a message: the stand-in reads "carry on" on a line of its own.
const say = (room, text) => s.post(`/api/rooms/${room}/messages`, { text, to: ["claude"] });
const asks = async (room) => (await s.get("/api/state")).body.asks.filter((one) => one.room === room);
const working = async (room) => (await s.get("/api/state")).body.turns.filter((turn) => turn.room === room);
const afterAsks = () => s.lines(log).filter((line) => line.afterAsk).map((line) => line.afterAsk);
/** Look until `look` gives something. */
async function until(look, what) {
  for (let tries = 0; tries < 400; tries++) {
    const found = await look();
    if (found) return found;
    await sleep(25);
  }
  throw new Error(`${what} did not come in time`);
}

test('"Don\'t ask": a helper\'s question after the answer gets its yes, and what Claude writes by itself is posted as its own message', async () => {
  const { room } = await chat("Free", "free");
  const asked = afterAsks().length;
  await say(room, "Go on.\ncarry on: The carousels are done.");
  const first = await s.answerFrom(room, "claude", 0);
  assert.equal(first.text, "Helpers are on it.");
  // At work by itself: the chat shows it, as long as it goes on.
  const busy = await until(async () => (await working(room)).find((turn) => turn.own), "the work by itself");
  assert.deepEqual([busy.agent, busy.own], ["claude", true]);
  const later = await s.answerFrom(room, "claude", 1);
  assert.equal(later.text, "The carousels are done.");
  assert.equal(later.byItself, true);
  // It says which answer it follows, so it cannot look like it came from another chat (the page: "follow-up to 13:47").
  assert.deepEqual(later.after, { id: first.id, ts: first.ts });
  assert.deepEqual(later.steps.map((step) => [step.title, step.status]), [["ls artifacts", "completed"], ["Read the helpers' notes", "completed"]]);
  assert.deepEqual(afterAsks().slice(asked), ["yes"], "the helper's question got its yes");
  assert.deepEqual(await asks(room), [], "and needed no card");
  assert.deepEqual(await working(room), [], "once it is posted, nothing is shown at work any more");
  // It called no one, and it is the last word in the chat.
  const all = (await s.get(`/api/rooms/${room}/messages`)).body;
  assert.equal(all.at(-1).id, later.id);
});

test("a project that asks first: the helper's question is a card in the chat, and your yes lets it through", async () => {
  const { room } = await chat("Asks first"); // a project with no folder of its own lets agents change things, and asks for the rest
  const asked = afterAsks().length;
  await say(room, "Go on.\ncarry on: Made after your yes.");
  await s.answerFrom(room, "claude", 0);
  const card = await until(async () => (await asks(room))[0], "the card");
  assert.deepEqual([card.agent, card.title, card.detail], ["claude", "ls artifacts", "ls artifacts"]);
  assert.ok((await working(room)).some((turn) => turn.own && turn.doing === "waiting for your OK"), "it waits for you, in the chat");
  // While the card waits, the quiet does not count: it is your wait, not its silence.
  await sleep(QUIET_MS + 300);
  assert.equal((await asks(room)).length, 1);
  assert.equal((await s.post(`/api/asks/${card.id}`, { optionId: "yes" })).status, 200);
  const later = await s.answerFrom(room, "claude", 1);
  assert.equal(later.text, "Made after your yes.");
  assert.deepEqual(afterAsks().slice(asked), ["yes"]);
});

test("after an answer that held strangers' words, its questions are a card also in a project set to Don't ask", async () => {
  const { room } = await chat("Strangers", "free");
  await say(room, "Hello.");
  await s.answerFrom(room, "claude", 0);
  // It is handed what the feeds show (strangers wrote that), through its door, then it answers again.
  const door = s.lines(log).filter((line) => line.handed).at(-1).handed.find((tool) => tool.name === "shared-memory");
  const env = Object.fromEntries(door.env.map((one) => [one.name, one.value]));
  const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "X-Abracadabra-Agent": "claude", "X-Abracadabra-Room": room };
  assert.equal((await fetch(`${s.base}/api/door/workspace/socials-ideas`, { headers })).status, 200);
  const asked = afterAsks().length;
  await say(room, "Go on.\ncarry on: Done without the command.");
  await s.answerFrom(room, "claude", 1);
  const card = await until(async () => (await asks(room))[0], "the card");
  assert.equal(card.detail, "ls artifacts");
  assert.equal(card.held, true, "the page is told why it asks");
  assert.equal((await s.post(`/api/asks/${card.id}`, { optionId: "no" })).status, 200);
  const later = await s.answerFrom(room, "claude", 2);
  assert.equal(later.text, "Done without the command.");
  assert.deepEqual(afterAsks().slice(asked), ["no"], "your no stands");
  assert.deepEqual(later.steps.map((step) => [step.title, step.status]), [["ls artifacts", "failed"], ["Read the helpers' notes", "completed"]]);
});

test("a new message to it first posts what it wrote by itself, then it answers", async () => {
  const { room } = await chat("New message", "free");
  await say(room, "Go on.\ncarry on: Written by itself.");
  await s.answerFrom(room, "claude", 0);
  // As soon as its words are there, and long before its quiet is over, you write to it.
  await until(async () => (await working(room)).find((turn) => turn.own && turn.text === "Written by itself."), "its words");
  await say(room, "Hello again.");
  const answer = await s.answerFrom(room, "claude", 2);
  assert.equal(answer.text, "Got it. Pictures: 0.");
  const said = (await s.get(`/api/rooms/${room}/messages`)).body.filter((m) => m.kind === "msg").map((m) => [m.from, m.text]);
  assert.deepEqual(said.slice(-4), [
    ["claude", "Helpers are on it."],
    ["claude", "Written by itself."],
    ["you", "Hello again."],
    ["claude", "Got it. Pictures: 0."],
  ]);
});

test("stopping the chat stops what it does by itself, and keeps what it wrote", async () => {
  const { room } = await chat("Stop", "free");
  await say(room, "Go on.\ncarry on: Stopped while it worked.");
  await s.answerFrom(room, "claude", 0);
  await until(async () => (await working(room)).find((turn) => turn.own && turn.text === "Stopped while it worked."), "its words");
  assert.deepEqual((await s.post(`/api/rooms/${room}/stop`, {})).body, { stopped: 1 });
  assert.deepEqual(await working(room), []);
  const all = (await s.get(`/api/rooms/${room}/messages`)).body.filter((m) => m.kind === "msg");
  assert.deepEqual([all.at(-1).text, all.at(-1).byItself, all.at(-1).stopped], ["Stopped while it worked.", true, true]);
});
