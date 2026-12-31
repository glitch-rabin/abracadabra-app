// An answer that fails keeps what the agent wrote. Claude's program can fail an answer at its very end: on 3 Dec 2026
// it said "Claude ended the turn without returning results for tool calls" (the calls were its Ultracode helpers',
// whose results never came back to it). The chat then showed only "Claude could not answer", and the finished
// report Claude had written was thrown away.
// Run with: node --test server/tests/failed-answer.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;

before(async () => {
  s = await startServer({ agents: (dir) => [fakeAgent("claude", path.join(dir, "claude.jsonl"))] });
});

after(async () => {
  await s?.stop();
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const ERROR = "Internal error: Claude ended the turn without returning results for tool calls: toolu_A, toolu_B";

/** Say something to Claude in a new chat; wait until the chat says that the answer failed; give what came after. */
async function ask(text) {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text, to: ["claude"] });
  for (let tries = 0; tries < 400; tries++) {
    const { body } = await s.get(`/api/rooms/${room}/messages`);
    const after = body.slice(body.findIndex((m) => m.from === "you") + 1);
    if (after.some((m) => m.kind === "note" && m.text.includes(ERROR))) return after;
    await sleep(25);
  }
  throw new Error("the chat never said that the answer failed");
}

test("an answer that fails after writing keeps what was written, and says under it what went wrong", async () => {
  // The stand-in obeys a line of its own: the chat puts the time and the name in front of the first line.
  const after = await ask("Write the report.\nfail after writing: The report is done and saved as artifacts/report.html.");
  const answers = after.filter((m) => m.from === "claude");
  assert.equal(answers.length, 1, "what Claude wrote is in the chat");
  assert.equal(answers[0].text, "The report is done and saved as artifacts/report.html.");
  assert.equal(answers[0].failed, true, "it is marked as an answer that ended in an error");
  const note = after.find((m) => m.kind === "note");
  assert.equal(note.text, `Claude stopped with an error. What it wrote is kept above. The error: ${ERROR}`);
  assert.ok(after.indexOf(answers[0]) < after.indexOf(note), "the answer comes first, the note under it");
});

test("an answer that fails before writing anything still says that it could not answer", async () => {
  const after = await ask("Write the report.\nfail before writing");
  assert.deepEqual(after.filter((m) => m.from === "claude"), [], "there is nothing to keep");
  assert.equal(after.find((m) => m.kind === "note").text, `Claude could not answer: ${ERROR}`);
});
