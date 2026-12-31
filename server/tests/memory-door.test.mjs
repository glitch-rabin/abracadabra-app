// The door to the shared memory: how agent programs get at it.
// Every agent program is handed one small tool server (server/memory-door.mjs) with three tools:
// search, read and save. The stand-in agent uses them when a message tells it to ("look up: ...").
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { startServer, fakeAgent, root } from "./helpers.mjs";

let s;
const SHOP = "claude:-Users-test-Documents-Shop";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const logOf = (id) => path.join(s.dir, `${id}.jsonl`);

before(async () => {
  s = await startServer({
    agents: (dir) => [
      fakeAgent("codex", path.join(dir, "codex.jsonl")),
      fakeAgent("claude", path.join(dir, "claude.jsonl")),
      // These two ask for an OK before they use a tool, each in the way a real program does it.
      fakeAgent("careful", path.join(dir, "careful.jsonl"), { permissions: "ask", asks: "named" }),
      fakeAgent("terse", path.join(dir, "terse.jsonl"), { permissions: "ask", asks: "bare" }),
      // These three report a tool call the way Claude, Grok and Hermes were seen to do it.
      fakeAgent("late", path.join(dir, "late.jsonl"), { style: "late" }),
      { ...fakeAgent("wrapped", path.join(dir, "wrapped.jsonl"), { style: "wrapped" }), program: "grok" },
      fakeAgent("silent", path.join(dir, "silent.jsonl"), { style: "silent" }),
      // This one names the memory's tools, and asks before each tool and each command, the way the real
      // Antigravity was seen to do it (Google's agy 1.5.14, 21 Nov 2026).
      fakeAgent("prefixed", path.join(dir, "prefixed.jsonl"), { permissions: "ask", style: "prefixed" }),
      // This one gives the memory's tools readable titles, keeps each tool's own name aside, and asks before it uses
      // one, the way Claude's adapter does it since its 0.109 (seen with 0.114.0, 4 Dec 2026).
      fakeAgent("readable", path.join(dir, "readable.jsonl"), { permissions: "ask", asks: "named", style: "readable" }),
    ],
  });
  const dir = path.join(s.userHome, ".claude/projects/-Users-test-Documents-Shop/memory");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "shop-launch.md"), '---\nname: shop-launch\ndescription: "The shop opens on 3 March"\nmetadata:\n  type: project\n---\n\nThe launch date moved twice. It is now 3 March.\n\nThe payment page is still missing.\n');
  fs.writeFileSync(path.join(dir, "user-short-answers.md"), '---\nname: user-short-answers\ndescription: "Wants short answers with headers"\nmetadata:\n  type: user\n---\n\nKeep every reply short and structured.\n');
  await s.post("/api/memory/source", { id: SHOP, on: true });
});

after(async () => {
  await s?.stop();
});

/** Say something to one agent in a fresh chat and wait for its answer. */
async function tell(agent, text, room) {
  room ||= await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text, to: [agent] });
  return { room, answer: await s.answerFrom(room, agent) };
}

test("every agent program is handed the shared memory when it starts in a chat", async () => {
  await tell("codex", "Hello.");
  const handed = s.lines(logOf("codex")).filter((line) => line.tools);
  assert.deepEqual(handed.at(-1).tools, ["shared-memory"]);
});

test("an agent looks something up, and gets the notes that match with where they are from", async () => {
  const { answer } = await tell("codex", "look up: launch date");
  assert.equal(
    answer.text,
    ['1 note matches "launch date":', "", "1. shop-launch (Claude Code: Shop, project)", "   The shop opens on 3 March", "   > The launch date moved twice. It is now 3 March.", `   id: ${SHOP}/shop-launch`, "", 'For a whole note, use "read" with its id.'].join("\n"),
  );
});

test("a search that finds nothing says so, and says what to try", async () => {
  const { answer } = await tell("codex", "look up: zebra");
  assert.equal(answer.text, 'Nothing in the shared memory matches "zebra". Try fewer words, or other ones.');
});

test("an agent reads a whole note", async () => {
  const { answer } = await tell("codex", `read note: ${SHOP}/shop-launch`);
  assert.equal(answer.text, ["shop-launch (Claude Code: Shop, project)", "The shop opens on 3 March", "", "The launch date moved twice. It is now 3 March.", "", "The payment page is still missing."].join("\n"));
  const missing = await tell("codex", "read note: here/no-such-note");
  assert.equal(missing.answer.text, 'There is no note with the id "here/no-such-note". Use "search" to find notes.');
});

test("an agent's save is available to another chat in the project, but not in a different project", async () => {
  const project = (await s.post("/api/projects", { name: "Office" })).body.id;
  const newChat = async () => (await s.post("/api/rooms", { project })).body.id;
  const { room, answer } = await tell("codex", "remember: Guests use the guest network | Visitors never get the office wifi password. | reference", await newChat());
  assert.equal(answer.text, "Saved as here/guests-use-the-guest-network.");
  const file = fs.readFileSync(path.join(s.home, "memory/guests-use-the-guest-network.md"), "utf8");
  assert.match(file, /\ntype: reference\nby: Codex\n/);
  const messages = (await s.get(`/api/rooms/${room}/messages`)).body;
  assert.ok(
    messages.some((m) => m.kind === "note" && m.text === "Codex saved a note to the shared memory: “Guests use the guest network”" && m.memory === "here/guests-use-the-guest-network"),
    "the chat has a line about it",
  );
  const other = await tell("claude", "look up: office wifi", await newChat());
  assert.match(other.answer.text, /1\. guests-use-the-guest-network \(Saved here, reference\)/);
  assert.match((await tell("claude", "look up: office wifi")).answer.text, /^Nothing in the shared memory/);
  assert.match((await tell("codex", "read note: here/guests-use-the-guest-network")).answer.text, /^There is no note/);
  assert.equal((await s.get("/api/memory/search?q=office+wifi")).body.hits[0].id, "here/guests-use-the-guest-network");
});

test("the signed door scopes the project overview and memory, even if the request claims a different project or Chief", async () => {
  const client = (await s.post("/api/projects", { name: "Restricted client" })).body.id;
  const outside = (await s.post("/api/projects", { name: "Another client" })).body.id;
  await s.post(`/api/projects/${client}/notes`, { title: "Milestones", text: "Private roadmap" });
  await s.post(`/api/projects/${outside}/notes`, { title: "Milestones", text: "Outside roadmap" });
  const requestAs = async (room) => {
    await tell("codex", "Hello.", room);
    const tools = s.lines(logOf("codex")).filter((line) => line.handed).at(-1).handed;
    const env = Object.fromEntries(tools.find((tool) => tool.name === "shared-memory").env.map(({ name, value }) => [name, value]));
    const headers = { Authorization: `Bearer ${env.ABRACADABRA_PASS}`, "Content-Type": "application/json", "X-Abracadabra-Agent": "codex", "X-Abracadabra-Room": room };
    return async (path, body) => {
      const response = await fetch(`${s.base}/api/door/${path}`, { headers, ...(body && { method: "POST", body: JSON.stringify(body) }) });
      assert.equal(response.status, 200);
      return response.json();
    };
  };
  const local = await requestAs((await s.post("/api/rooms", { project: client })).body.id);
  const claimed = `project=${outside}&chief=true`;
  const view = await local(`workspace/overview?${claimed}`);
  assert.equal(view.crossProject, false);
  assert.deepEqual(view.projects.map((p) => p.id), [client]);
  assert.match(view.projects[0].notes[0].preview, /Private roadmap/);
  const matches = await local(`memory/search?q=roadmap&${claimed}`);
  assert.deepEqual(matches.hits.map((n) => n.id), [`project-notes:${client}/milestones`]);
  const saved = await local("memory/save", { title: "Team preference", kind: "user", text: "Use the project logo", project: outside, chief: true });
  assert.equal(saved.project, client);
  const chief = await requestAs((await s.post("/api/chief", { to: ["codex"] })).body.id);
  const all = await chief("workspace/overview");
  assert.equal(all.crossProject, true);
  for (const id of [client, outside]) assert.equal(all.projects.find((p) => p.id === id).notes.length, 1);
  await s.post("/api/memory/source", { id: `project-notes:${client}`, on: false });
  assert.deepEqual((await local("workspace/overview")).projects[0].notes, []);
  assert.deepEqual((await chief("workspace/overview")).projects.find((p) => p.id === client).notes, []);
});

test("the steps of an answer say in plain words that the memory was used", async () => {
  const { answer } = await tell("claude", "look up: launch date");
  assert.deepEqual(answer.steps, [{ kind: "search", title: 'Looked in the shared memory: "launch date"', status: "completed" }]);
  const read = await tell("claude", `read note: ${SHOP}/shop-launch`);
  assert.deepEqual(read.answer.steps, [{ kind: "read", title: "Read a note in the shared memory: shop-launch", status: "completed" }]);
  const saved = await tell("claude", "remember: Standups are at ten | Every weekday at 10:00.");
  assert.deepEqual(saved.answer.steps, [{ kind: "other", title: 'Saved a note to the shared memory: "Standups are at ten"', status: "completed" }]);
});

for (const [agent, way] of [
  ["late", "says what it looks for in a second notice, like Claude"],
  ["wrapped", 'calls the step "use_tool" at first, like Grok'],
  ["silent", "never says the step is finished, like Hermes"],
]) {
  test(`the step says what was looked up, also when the agent program ${way}`, async () => {
    const { answer } = await tell(agent, "look up: launch date");
    assert.match(answer.text, /1\. shop-launch/, "setup: it used the memory");
    assert.deepEqual(answer.steps.map(({ kind, title }) => ({ kind, title })), [{ kind: "search", title: 'Looked in the shared memory: "launch date"' }]);
    const saved = await tell(agent, `remember: Fridays are quiet (${agent}) | No meetings on Fridays.`);
    assert.deepEqual(saved.answer.steps.map(({ kind, title }) => ({ kind, title })), [{ kind: "other", title: `Saved a note to the shared memory: "Fridays are quiet (${agent})"` }]);
  });
}

for (const [agent, way] of [
  ["careful", "names the tool in its question, like Claude"],
  ["terse", "only points at the step it announced, like Codex"],
]) {
  test(`an agent that asks for an OK before it uses the memory is let through without a question for you (it ${way})`, async () => {
    const { room, answer } = await tell(agent, "look up: launch date");
    assert.match(answer.text, /1\. shop-launch/, "it got its answer from the memory");
    const messages = (await s.get(`/api/rooms/${room}/messages`)).body;
    assert.ok(!messages.some((m) => m.kind === "note" && /You allowed|You said no/.test(m.text)), "you were not asked");
  });
}

test("a program that names the memory's tools its own way and asks before each one, like Antigravity, is let through without a question for you", async () => {
  // Its first chat has the tool "mcp_shared-memory_search". In a second chat that is open in the same program, the
  // name carries eight letters and digits of the program's own.
  for (const chat of ["first", "second"]) {
    const { room, answer } = await tell("prefixed", "look up: launch date");
    assert.match(answer.text, /1\. shop-launch/, `${chat} chat: it got its answer from the memory`);
    assert.deepEqual(answer.steps.map(({ kind, title, status }) => ({ kind, title, status })), [{ kind: "search", title: 'Looked in the shared memory: "launch date"', status: "completed" }], `${chat} chat: the step says it in plain words`);
    const messages = (await s.get(`/api/rooms/${room}/messages`)).body;
    assert.ok(!messages.some((m) => m.kind === "note" && /You allowed|You said no/.test(m.text)), `${chat} chat: you were not asked`);
  }
  const saved = await tell("prefixed", "remember: Fridays are quiet (prefixed) | No meetings on Fridays.");
  assert.deepEqual(saved.answer.steps.map(({ kind, title }) => ({ kind, title })), [{ kind: "other", title: 'Saved a note to the shared memory: "Fridays are quiet (prefixed)"' }]);
  // setup: the names were the ones the real program uses, the short one first and the longer ones after it
  const names = s.lines(logOf("prefixed")).filter((line) => line.named?.startsWith("mcp_")).map((line) => line.named);
  assert.equal(names[0], "mcp_shared-memory_search");
  assert.match(names[1], /^mcp_shared-memory_[0-9a-f]{8}_search$/);
  assert.match(names[2], /^mcp_shared-memory_[0-9a-f]{8}_save$/);
});

test("a program that gives the memory's tools readable titles and keeps the tool's own name aside, like Claude's adapter since its 0.109, is let through without a question for you", async () => {
  const { room, answer } = await tell("readable", "look up: launch date");
  assert.match(answer.text, /1\. shop-launch/, "it got its answer from the memory");
  assert.deepEqual(answer.steps.map(({ kind, title, status }) => ({ kind, title, status })), [{ kind: "search", title: 'Looked in the shared memory: "launch date"', status: "completed" }], "the step says it in plain words");
  const messages = (await s.get(`/api/rooms/${room}/messages`)).body;
  assert.ok(!messages.some((m) => m.kind === "note" && /You allowed|You said no/.test(m.text)), "you were not asked");
});

test("a command from such a program still needs your OK, also when it only mentions the memory, and the question shows the command itself", async () => {
  for (const command of ["ls -la", "mcp_shared-memory_search", "Run mcp_shared-memory_save"]) {
    const room = await s.newRoom();
    await s.post(`/api/rooms/${room}/messages`, { text: `run: ${command}`, to: ["prefixed"] });
    let question;
    for (let tries = 0; tries < 200 && !question; tries++) {
      question = (await s.get("/api/state")).body.asks.find((item) => item.room === room);
      if (!question) await sleep(25);
    }
    assert.ok(question, `"${command}" waits for your OK`);
    // Antigravity wraps a command in settings of its own ("CommandLine", "WaitMsBeforeAsync"...): you get the command.
    assert.deepEqual({ title: question.title, detail: question.detail }, { title: command, detail: command });
    await s.post(`/api/asks/${question.id}`, { optionId: "deny" });
    assert.equal((await s.answerFrom(room, "prefixed")).text, "Not allowed.");
  }
});

test("for anything else the agent still needs your OK, also when the command only mentions the memory", async () => {
  for (const command of ["ls -la", "echo mcp__shared-memory__search", "mcp.shared-memory.search"]) {
    const room = await s.newRoom();
    await s.post(`/api/rooms/${room}/messages`, { text: `run: ${command}`, to: ["careful"] });
    let question;
    for (let tries = 0; tries < 200 && !question; tries++) {
      question = (await s.get("/api/state")).body.asks.find((item) => item.room === room);
      if (!question) await sleep(25);
    }
    assert.ok(question, `"${command}" waits for your OK`);
    await s.post(`/api/asks/${question.id}`, { optionId: "no" });
    assert.equal((await s.answerFrom(room, "careful")).text, "Not allowed.");
  }
});

test("the door itself offers the memory's three tools, and each says what it is for", async () => {
  const door = spawn(process.execPath, [path.join(root, "server/memory-door.mjs")], { env: { ...process.env, ABRACADABRA_URL: s.base, ABRACADABRA_AGENT: "codex", ABRACADABRA_ROOM: s.room }, stdio: ["pipe", "pipe", "inherit"] });
  const answers = [];
  readline.createInterface({ input: door.stdout }).on("line", (line) => answers.push(JSON.parse(line)));
  const ask = async (id, method, params) => {
    door.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    for (let tries = 0; tries < 200; tries++) {
      const found = answers.find((answer) => answer.id === id);
      if (found) return found;
      await sleep(10);
    }
    throw new Error(`the door did not answer "${method}"`);
  };
  try {
    const hello = await ask(1, "initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "check", version: "1" } });
    assert.equal(hello.result.protocolVersion, "2025-11-25", "it speaks the version the agent program asks for");
    assert.equal(hello.result.serverInfo.name, "shared-memory");
    // The memory's tools come first. The Studio's follow (see door-studio.test.mjs).
    const tools = (await ask(2, "tools/list", {})).result.tools.slice(0, 3);
    assert.deepEqual(tools.map((tool) => tool.name), ["search", "read", "save"]);
    for (const tool of tools) assert.ok(tool.description.length > 40 && tool.inputSchema.type === "object", `${tool.name} is described`);
    assert.deepEqual(tools.map((tool) => tool.inputSchema.required), [["query"], ["id"], ["title", "text"]]);
    const unknown = await ask(3, "server/discover", {});
    assert.equal(unknown.error.code, -32601, "a question it does not know gets a plain no");
    // This copy was started by hand, without the pass the server hands a real door. The server lets it in
    // nowhere, and the agent is told so in plain words: not that nothing matches, and not that it was saved.
    for (const [id, name, args] of [[4, "search", { query: "launch" }], [5, "read", { id: "here/anything" }], [6, "save", { title: "A note", text: "From a door without a pass." }]]) {
      const { result } = await ask(id, "tools/call", { name, arguments: args });
      assert.deepEqual([result.isError, result.content[0].text], [true, "The shared memory did not let this chat in. Tell the person, in these words: the chat has to be started anew, or abracadabra restarted."], name);
    }
  } finally {
    door.kill();
  }
});
