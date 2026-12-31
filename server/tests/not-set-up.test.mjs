// An agent program can be on this Mac without ever having been set up. Some have no way to say so: they start, and
// their first chat ends in "Internal error". Such an agent used to stay green, with no word about what to do.
// - It is shown as not ready, and the note in the chat says what may be wrong and what the next step is.
// - "Check again" tries it for real: a look at whether the program is there is what called it ready before.
// - An agent that is known to be signed in, or that answered before, is not called unready for one bad start.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startServer, root } from "./helpers.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-not-set-up-"));
const starts = path.join(dir, "starts.txt");
const setUp = (id) => path.join(dir, `${id}.set-up`);
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const startsOf = (id) => (fs.existsSync(starts) ? fs.readFileSync(starts, "utf8").split("\n").filter((line) => line.split(" ")[0] === id).length : 0);
const agent = (id, more = {}, env = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), kind: "acp", command: process.execPath, args: [path.join(root, "server/tests/not-set-up-agent.mjs"), id], env: { STARTS: starts, SET_UP: setUp(id), ...env }, ...more });
let s;

before(async () => {
  s = await startServer({
    agents: () => [
      agent("fresh", { setUp: "fresh setup" }),
      agent("plain"),
      agent("dying", {}, { DIES: "1" }),
      agent("twice", {}, { SLOW: "150" }),
      agent("known", { signInCheck: { command: "echo signed-in", ok: "signed-in" } }),
      agent("veteran"),
    ],
  });
  for (let tries = 0; tries < 200 && (await s.get("/api/state")).body.agents.some((one) => one.status === "checking"); tries++) await wait(25);
});
after(async () => {
  await s?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

const now = async (id) => (await s.get("/api/state")).body.agents.find((one) => one.id === id);
/** Ask one agent, and wait until the chat has its answer or the note that none came. */
async function ask(id, room = null) {
  room ||= await s.newRoom();
  const had = (await s.get(`/api/rooms/${room}/messages`)).body.length;
  assert.equal((await s.post(`/api/rooms/${room}/messages`, { text: "Hello", to: [id] })).status, 200);
  for (let tries = 0; tries < 200; tries++) {
    const last = (await s.get(`/api/rooms/${room}/messages`)).body.slice(had).find((m) => m.kind === "note" || m.from === id);
    if (last && (await now(id)).status !== "working") return { room, last };
    await wait(25);
  }
  throw new Error("no answer and no note in time");
}

test("nothing is started just to look at whether it is there", async () => {
  assert.equal(startsOf("fresh"), 0);
  assert.deepEqual([(await now("fresh")).status, (await now("fresh")).checked], ["ready", "unknown"]);
});

test("the first question to an agent that was never set up: not ready any more, and the note says the next step", async () => {
  const { last } = await ask("fresh");
  assert.equal(last.kind, "note");
  assert.equal(last.text, "Fresh is on this Mac, but it could not start a chat. It may not be set up yet. Set it up, then ask it again. What it said: Internal error");
  assert.deepEqual([last.agent, last.notSetUp, last.setUp], ["fresh", true, "fresh setup"]);
  assert.ok(last.round, "your question goes with the note, so it can be asked again");
  const { status, detail, setUp: line } = await now("fresh");
  assert.deepEqual([status, line], ["off", "fresh setup"]);
  assert.match(detail, /^It could not start a chat\. It may not be set up yet\. .*Internal error$/);
});

test("Check again tries it for real: still not set up is still not ready, and once it is set up it is", async () => {
  const before = startsOf("fresh");
  const still = (await s.post("/api/agents/fresh/check", {})).body;
  assert.equal(still.status, "off", "not called ready because its program is there");
  assert.equal(startsOf("fresh"), before + 1, "it was started anew: what it was set up with is read at its start");
  fs.writeFileSync(setUp("fresh"), "");
  const well = (await s.post("/api/agents/fresh/check", {})).body;
  assert.deepEqual([well.status, well.detail, well.setUp], ["ready", "", ""]);
  assert.equal((await ask("fresh")).last.text, "Here I am.");
});

test("asking again after setting it up works too, with no other step in between", async () => {
  const { room, last } = await ask("plain");
  assert.equal(last.setUp, undefined, "an agent whose set-up line nobody named has none");
  assert.match(last.text, /Set it up in its own program, then ask it again\./);
  fs.writeFileSync(setUp("plain"), "");
  assert.equal((await ask("plain", room)).last.text, "Here I am.");
  assert.equal((await now("plain")).status, "ready");
});

test("a program that ends right after its start is told the same way", async () => {
  const { last } = await ask("dying");
  assert.equal(last.notSetUp, true);
  assert.match(last.text, /exit code 3/);
  assert.equal((await now("dying")).status, "off");
});

test("two questions at once are both told what the program said, not that it was ended after the first", async () => {
  const [one, two] = await Promise.all([ask("twice"), ask("twice")]);
  for (const { last } of [one, two]) {
    assert.equal(last.notSetUp, true);
    assert.match(last.text, /What it said: Internal error$/);
  }
  assert.match((await now("twice")).detail, /What it said: Internal error$/);
});

test("the list of models finds it out too, before a question is spent on it", async () => {
  const other = await startServer({ agents: () => [agent("early")] });
  try {
    assert.notEqual((await other.get("/api/agents/early/models")).status, 200);
    assert.equal((await other.get("/api/state")).body.agents[0].status, "off");
  } finally {
    await other.stop();
  }
});

test("one that says it is signed in, or that answered before, stays ready after one bad start", async () => {
  const { last } = await ask("known");
  assert.equal(last.text, "Known could not answer: Internal error");
  assert.equal((await now("known")).status, "ready");
  fs.writeFileSync(setUp("veteran"), "");
  assert.equal((await ask("veteran")).last.text, "Here I am.");
  fs.writeFileSync(`${setUp("veteran")}.broken`, "");
  assert.equal((await ask("veteran")).last.text, "Veteran could not answer: Internal error");
  assert.equal((await now("veteran")).status, "ready");
  // Also after a restart: its answer is still in the chat.
  await s.restart();
  for (let tries = 0; tries < 200 && (await now("veteran")).status === "checking"; tries++) await wait(25);
  assert.equal((await now("veteran")).met, true);
  assert.equal((await ask("veteran")).last.text, "Veteran could not answer: Internal error");
  assert.equal((await now("veteran")).status, "ready");
});
