// What agents are told about the shared memory, before they answer.
// An agent program gets a few lines on how to use it, and the list of what it holds about you.
// A chat model cannot use tools, so it is handed the notes that match what was just asked.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, fakeModelServer } from "./helpers.mjs";

let s;
let models;
const SHOP = "claude:-Users-test-Documents-Shop";
const logOf = (id) => path.join(s.dir, `${id}.jsonl`);
/** The words of the newest prompt a stand-in agent was sent. */
const lastPrompt = (id) => s.prompts(logOf(id)).at(-1).find((block) => block.type === "text").text;

function write(name, description, type, text) {
  const dir = path.join(s.userHome, ".claude/projects/-Users-test-Documents-Shop/memory");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), `---\nname: ${name}\ndescription: ${JSON.stringify(description)}\nmetadata:\n  type: ${type}\n---\n\n${text}\n`);
}

before(async () => {
  models = await fakeModelServer(["tiny"]);
  s = await startServer({
    agents: (dir) => [fakeAgent("codex", path.join(dir, "codex.jsonl")), fakeAgent("claude", path.join(dir, "claude.jsonl")), { id: "local", name: "Local", kind: "openai", baseUrl: models.baseUrl, model: "tiny" }],
  });
});

after(async () => {
  await s?.stop();
  models?.stop();
});

async function tell(agent, text, room) {
  room ||= await s.newRoom();
  const before = (await s.get(`/api/rooms/${room}/messages`)).body.filter((m) => m.from === agent).length;
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  await s.answerFrom(room, agent, before);
  return room;
}

test("while the memory is empty, an agent is told so in a few lines: nothing to look up, but it may save", async () => {
  await tell("codex", "Hello.");
  const prompt = lastPrompt("codex");
  assert.match(prompt, /\nShared memory:\nYou can read this project's notes and sources Sam shared\. New notes stay in this project\.\nThere is nothing to look up yet\.\n- When you learn something that will still matter in another chat, keep it with the tool "save" of "shared-memory": one fact per note\. Never save keys or passwords\.\n/);
  assert.ok(!prompt.includes("What it holds about"), "no list of notes about the person");
});

test("once there are notes, an agent is told how to look things up and what the memory holds about you", async () => {
  write("user-short-answers", "Wants short answers with headers", "user", "Keep every reply short and structured.");
  write("blog-voice", "How the blog should sound", "feedback", "Plain words. No fluff.");
  write("shop-launch", "The shop opens on 3 March", "project", "The launch date moved twice. It is now 3 March.");
  await s.post("/api/memory/source", { id: SHOP, on: true });
  await tell("codex", "Hello again.");
  const prompt = lastPrompt("codex");
  assert.ok(
    prompt.includes(
      [
        "Shared memory:",
        "You can read this project's notes and sources Sam shared. New notes stay in this project.",
        '- Before you ask Sam to repeat something, look it up with the tool "search" of "shared-memory". Use "read" for a whole note.',
        '- When you learn something that will still matter in another chat, keep it with the tool "save" of "shared-memory": one fact per note. Never save keys or passwords.',
        'What it holds about Sam (use "read" for the detail):',
        "- user-short-answers: Wants short answers with headers",
        "- blog-voice: How the blog should sound",
      ].join("\n"),
    ),
    prompt,
  );
  assert.ok(!prompt.includes("shop-launch"), "a note about a project is not listed: the agent finds it by searching");
});

test("an agent that is already in a chat is told when the memory gets a new note about you, and only then", async () => {
  const room = await tell("claude", "Hello.");
  await tell("claude", "Still there?", room);
  assert.ok(!lastPrompt("claude").includes("Shared memory:"), "nothing changed, so nothing is repeated");
  // A note about a project changes nothing in what agents are told up front.
  await s.post("/api/memory/save", { title: "The shop sells mugs", text: "Only mugs so far.", kind: "project" });
  await tell("claude", "And now?", room);
  assert.ok(!lastPrompt("claude").includes("Shared memory:"), "a project note is found by searching, it is not announced");
  await s.post("/api/memory/save", { title: "Calls only after ten", text: "Sam takes no calls before 10:00.", kind: "user" });
  await tell("claude", "And now?", room);
  const prompt = lastPrompt("claude");
  assert.match(prompt, /^The shared context was updated\. It now reads:/);
  assert.ok(prompt.includes("- calls-only-after-ten: Calls only after ten"), prompt);
});

test("a chat model, which cannot use tools, is handed what the memory holds about you and the notes that match the question", async () => {
  await tell("local", "When is the launch date of the shop?");
  const sent = models.requests.at(-1).messages;
  const system = sent[0].content;
  assert.ok(
    system.includes(
      [
        "From the shared memory available to this project:",
        "About Sam:",
        "- calls-only-after-ten: Calls only after ten",
        "- user-short-answers: Wants short answers with headers",
        "- blog-voice: How the blog should sound",
        "Notes that match what was just asked:",
        "- shop-launch: The shop opens on 3 March. The launch date moved twice. It is now 3 March.",
      ].join("\n"),
    ),
    system,
  );
  assert.ok(!system.includes('"search"'), "it is not told to use a tool it does not have");
});

test("a chat model is handed nothing from the memory when nothing matches and nothing is known about you", async () => {
  const fresh = await startServer({ agents: () => [{ id: "local", name: "Local", kind: "openai", baseUrl: models.baseUrl, model: "tiny" }] });
  try {
    const room = await fresh.newRoom();
    await fresh.post(`/api/rooms/${room}/messages`, { text: "Hello.", to: ["local"] });
    await fresh.answerFrom(room, "local");
    assert.ok(!models.requests.at(-1).messages[0].content.includes("shared memory"));
  } finally {
    await fresh.stop();
  }
});

test("chat auto-attachment scopes project notes before the top three, while the user and Chief can search across projects", async () => {
  const a = (await s.post("/api/projects", { name: "Client A" })).body.id;
  const b = (await s.post("/api/projects", { name: "Client B" })).body.id;
  const room = (await s.post("/api/rooms", { project: a })).body.id;
  await s.post(`/api/projects/${a}/notes`, { title: "Dates", text: "Orchard rollout in May." });
  for (let i = 0; i < 4; i++) {
    await s.post(`/api/projects/${b}/notes`, { title: `Orchard confidential ${i}`, text: "Orchard rollout in June." });
  }
  const all = (await s.get("/api/memory/search?q=orchard")).body.hits;
  assert.equal(all.length, 5);
  assert.ok(all.slice(0, 3).every((h) => h.id.startsWith(`project-notes:${b}/`)), "a global top three would hide the local result");

  await tell("local", "orchard", room);
  const prompt = models.requests.at(-1).messages[0].content;
  assert.match(prompt, /Orchard rollout in May/);
  assert.doesNotMatch(prompt, /confidential|June/);

  const chief = (await s.post("/api/chief", { to: ["local"] })).body.id;
  await tell("local", "orchard", chief);
  const overview = models.requests.at(-1).messages[0].content;
  assert.match(overview, /From the shared memory across projects:/);
  assert.match(overview, /orchard-confidential-0/);
});
