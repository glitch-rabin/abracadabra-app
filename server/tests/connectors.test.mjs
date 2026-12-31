// Connect once: the connectors (MCP servers) your agent programs already have are found in those programs'
// own settings files, and one switch hands a connector to every agent here.
// - Nothing is copied and nothing leaks: a connector's command, address and keys are read from the file they
//   already live in when an agent starts a chat, and handed to that agent. The page gets names only.
// - Everything is off until you switch it on. What cannot be shared says why.
// The check server reads a stand-in home folder, never your real settings files.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;
const logs = {};
const SECRETS = ["secret-weather-key", "secret-header-value", "secret-in-the-address", "secret-x-token", "secret-arg"];

/** The settings files of three programs, the way those programs write them. */
function settings({ userHome }) {
  // Claude Code: connectors for every project, and one that only one project has.
  fs.writeFileSync(
    path.join(userHome, ".claude.json"),
    JSON.stringify({
      mcpServers: {
        weather: { type: "stdio", command: "node", args: ["weather.js", "--key=secret-arg"], env: { WEATHER_KEY: "secret-weather-key" } },
        "notes-online": { type: "http", url: "https://notes.example/mcp?token=secret-in-the-address", headers: { Authorization: "Bearer secret-header-value" } },
        "signs-in": { type: "http", url: "https://sign.example/mcp" },
      },
      // The folder's name ends with a space, as some do: the label does not carry it.
      projects: { "/Users/you/one-project ": { mcpServers: { "only-there": { command: "node", args: ["there.js"] } } } },
    }),
  );
  // Codex: the same weather connector, one that is part of Codex itself, one switched off, one online without a key.
  fs.mkdirSync(path.join(userHome, ".codex"), { recursive: true });
  fs.writeFileSync(
    path.join(userHome, ".codex/config.toml"),
    [
      'model = "gpt"',
      "",
      "[mcp_servers.weather]",
      'command = "node"',
      'args = ["weather.js"]',
      "",
      "[mcp_servers.repl]",
      'command = "node_repl"',
      "args = [",
      '  "--stdio",',
      "]",
      "startup_timeout_sec = 120",
      "",
      "[mcp_servers.repl.env]",
      'CODEX_HOME = "/Users/you/.codex"',
      "",
      "[mcp_servers.old-one]",
      'command = "old"',
      "enabled = false",
      "",
      "[mcp_servers.docs]",
      'url = "https://docs.example/mcp"',
      "",
      "[other]",
      'command = "not a connector"',
    ].join("\n"),
  );
  // Hermes: one on this Mac's own address, one that runs on this Mac with a key. Its script is kept in Hermes's
  // own folder: it is still your connector, not a part of Hermes, so it can be shared.
  fs.mkdirSync(path.join(userHome, ".hermes"), { recursive: true });
  fs.writeFileSync(
    path.join(userHome, ".hermes/config.yaml"),
    [
      "model: something",
      "mcp_servers:",
      "  local-http:",
      "    url: http://localhost:4278/mcp",
      "    enabled: true",
      "    tools:",
      "      exclude:",
      "        - debug",
      "  x-api:",
      "    command: python",
      "    args:",
      "      - /Users/you/.hermes/tools/x/server.py",
      "    env:",
      "      X_BEARER_TOKEN: secret-x-token",
      '      X_API_TIMEOUT: "30"',
      "    enabled: true",
      "other: thing",
    ].join("\n"),
  );
}

before(async () => {
  s = await startServer({
    agents: (dir) => {
      for (const id of ["claude", "codex", "grok", "hermes"]) logs[id] = path.join(dir, `${id}.jsonl`);
      return [
        fakeAgent("claude", logs.claude, { online: true }),
        fakeAgent("codex", logs.codex, { online: true }),
        fakeAgent("grok", logs.grok), // takes only connectors that run on this Mac
        fakeAgent("hermes", logs.hermes, { online: true }),
        { id: "gemini", name: "Gemini", kind: "acp", command: "no-such-program-here" }, // not installed: it can be handed nothing
      ];
    },
    prepare: settings,
  });
});

after(async () => {
  await s?.stop();
});

const list = async () => (await s.get("/api/connectors")).body.connectors;
const one = async (name) => (await list()).find((item) => item.name === name);
/** Ask an agent in a new chat, and return the tools it was handed when that chat's session opened. */
async function handedTo(agent, room) {
  const chat = room || (await s.newRoom());
  await s.post(`/api/rooms/${chat}/messages`, { text: "Hello.", to: [agent] });
  await s.answerFrom(chat, agent);
  return s.lines(logs[agent]).findLast((line) => line.handed).handed;
}
const names = (tools) => tools.map((tool) => tool.name).sort();

test("every connector your programs have is found, with where it was found and whether it can be shared", async () => {
  const found = Object.fromEntries((await list()).map((item) => [item.name, item]));
  assert.deepEqual(Object.keys(found).sort(), ["docs", "local-http", "notes-online", "old-one", "only-there", "repl", "signs-in", "weather", "x-api"]);
  // The same connector in two programs is one row.
  assert.deepEqual({ from: found.weather.from, kind: found.weather.kind, share: found.weather.share, on: found.weather.on }, { from: ["Claude Code", "Codex"], kind: "local", share: "yes", on: false });
  assert.deepEqual({ from: found["notes-online"].from, kind: found["notes-online"].kind, where: found["notes-online"].where, share: found["notes-online"].share }, { from: ["Claude Code"], kind: "online", where: "notes.example", share: "yes" });
  assert.deepEqual({ from: found["x-api"].from, kind: found["x-api"].kind, share: found["x-api"].share }, { from: ["Hermes"], kind: "local", share: "yes" });
  // A connector at this Mac's own address needs no key.
  assert.deepEqual({ kind: found["local-http"].kind, where: found["local-http"].where, share: found["local-http"].share }, { kind: "online", where: "localhost:4278", share: "yes" });
  assert.deepEqual({ from: found["only-there"].from, share: found["only-there"].share }, { from: ["Claude Code (one-project)"], share: "yes" });
});

test("what cannot be shared says why, in plain words", async () => {
  const found = Object.fromEntries((await list()).map((item) => [item.name, item]));
  assert.deepEqual([found["signs-in"].share, found.docs.share, found.repl.share, found["old-one"].share], ["sign-in", "sign-in", "own", "off"]);
  assert.match(found["signs-in"].why, /signs in by itself/);
  assert.match(found.repl.why, /part of Codex itself/);
  assert.match(found["old-one"].why, /switched off in Codex/);
  for (const name of ["signs-in", "docs", "repl", "old-one"]) {
    const tried = await s.post("/api/connectors", { name, on: true });
    assert.equal(tried.status, 400, name);
  }
  assert.equal((await s.post("/api/connectors", { name: "no-such-connector", on: true })).status, 404);
});

test("the page is never told a key, an address with a key in it, or what a connector is started with", async () => {
  const text = JSON.stringify((await s.get("/api/connectors")).body) + JSON.stringify((await s.get("/api/state")).body);
  for (const secret of SECRETS) assert.ok(!text.includes(secret), `"${secret}" must not reach the page`);
  assert.ok(!text.includes("weather.js"), "not even the arguments it is started with");
});

test("while everything is off, an agent is handed nothing but the door to the shared memory", async () => {
  assert.deepEqual(names(await handedTo("grok")), ["shared-memory"]);
});

test("a connector that is switched on is handed to the agents that do not have it yet, as it is in its own file", async () => {
  const on = await s.post("/api/connectors", { name: "weather", on: true });
  assert.equal(on.status, 200);
  assert.equal(on.body.on, true);
  // Grok does not have it: it gets the command, the arguments and the key.
  const grok = await handedTo("grok");
  assert.deepEqual(names(grok), ["shared-memory", "weather"]);
  assert.deepEqual(grok.find((tool) => tool.name === "weather"), { name: "weather", command: "node", args: ["weather.js", "--key=secret-arg"], env: [{ name: "WEATHER_KEY", value: "secret-weather-key" }] });
  // Claude Code and Codex have it in their own settings: handing it over again would double it.
  assert.deepEqual(names(await handedTo("claude")), ["shared-memory"]);
  assert.deepEqual(names(await handedTo("codex")), ["shared-memory"]);
  assert.deepEqual(names(await handedTo("hermes")), ["shared-memory", "weather"]);
  // The page is told who gets it and who has it already.
  const row = await one("weather");
  assert.deepEqual({ to: row.to, has: row.has }, { to: ["Grok", "Hermes"], has: ["Claude", "Codex"] });
});

test("an online connector goes to the agents that can take one, with its address and its key", async () => {
  await s.post("/api/connectors", { name: "notes-online", on: true });
  const hermes = await handedTo("hermes");
  assert.deepEqual(hermes.find((tool) => tool.name === "notes-online"), { type: "http", name: "notes-online", url: "https://notes.example/mcp?token=secret-in-the-address", headers: [{ name: "Authorization", value: "Bearer secret-header-value" }] });
  // Grok only takes connectors that run on this Mac: it is left out, and the page says so.
  assert.ok(!names(await handedTo("grok")).includes("notes-online"));
  const row = await one("notes-online");
  assert.deepEqual({ to: row.to, has: row.has, cannot: row.cannot }, { to: ["Codex", "Hermes"], has: ["Claude"], cannot: ["Grok"] });
});

test("a connector that only one project of Claude Code has is handed to Claude everywhere else", async () => {
  await s.post("/api/connectors", { name: "only-there", on: true });
  assert.ok(names(await handedTo("claude")).includes("only-there"));
  assert.ok(names(await handedTo("grok")).includes("only-there"));
});

test("a connector from Hermes reaches the others, and Hermes is not handed its own", async () => {
  await s.post("/api/connectors", { name: "x-api", on: true });
  const grok = await handedTo("grok");
  assert.deepEqual(grok.find((tool) => tool.name === "x-api"), {
    name: "x-api",
    command: "python",
    args: ["/Users/you/.hermes/tools/x/server.py"],
    env: [
      { name: "X_BEARER_TOKEN", value: "secret-x-token" },
      { name: "X_API_TIMEOUT", value: "30" },
    ],
  });
  assert.ok(!names(await handedTo("hermes")).includes("x-api"));
});

test("what is switched on is kept across a restart, and the file it is kept in holds names only", async () => {
  await s.restart();
  assert.deepEqual((await list()).filter((item) => item.on).map((item) => item.name).sort(), ["notes-online", "only-there", "weather", "x-api"]);
  const kept = fs.readFileSync(path.join(s.home, "connectors.json"), "utf8");
  for (const secret of SECRETS) assert.ok(!kept.includes(secret));
  assert.deepEqual(JSON.parse(kept).on.sort(), ["notes-online", "only-there", "weather", "x-api"]);
});

test("switched off again, it is no longer handed over", async () => {
  await s.post("/api/connectors", { name: "weather", on: false });
  assert.ok(!names(await handedTo("grok")).includes("weather"));
  assert.equal((await one("weather")).on, false);
});

test("a connector that leaves its program's settings is no longer handed over, and no longer listed", async () => {
  const file = path.join(s.userHome, ".hermes/config.yaml");
  fs.writeFileSync(file, "model: something\nmcp_servers:\n  local-http:\n    url: http://localhost:4278/mcp\n");
  assert.ok(!(await list()).some((item) => item.name === "x-api"));
  assert.ok(!names(await handedTo("grok")).includes("x-api"));
});

test("a settings file that cannot be read stops nothing: the other programs' connectors are still found", async () => {
  fs.writeFileSync(path.join(s.userHome, ".claude.json"), "{ this is not JSON");
  const found = (await list()).map((item) => item.name);
  assert.ok(found.includes("local-http") && found.includes("docs"));
  assert.ok(!found.includes("notes-online"));
});

test("an agent whose program is not on this Mac is not named among those who get a connector", async () => {
  const row = await one("local-http");
  assert.ok(![...row.to, ...row.has, ...row.cannot].includes("Gemini"), JSON.stringify(row));
});
