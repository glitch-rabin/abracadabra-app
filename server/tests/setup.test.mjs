// Where the app keeps your data and what it starts from, worked out once at start (server/setup.mjs).
// A new machine needs no config file at all: the app comes with its own list of agents, and a small file in
// your data folder changes it. A machine that already ran the app under its old name keeps its folder and file.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveSetup, aliasEnv, makeHome } from "../setup.mjs";
import { defaultConfig } from "../defaults.mjs";

/** A stand-in machine: an empty code folder and an empty home folder. */
function machine() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-setup-"));
  const root = path.join(dir, "code");
  const userHome = path.join(dir, "home");
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(userHome, { recursive: true });
  return { dir, root, userHome, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const write = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
};
const ids = (config) => config.agents.map((agent) => agent.id);

test("a new machine needs no config file: it starts from what the app comes with, in ~/.abracadabra", () => {
  const m = machine();
  try {
    const setup = resolveSetup({ root: m.root, env: {}, userHome: m.userHome });
    assert.equal(setup.home, path.join(m.userHome, ".abracadabra"));
    assert.equal(setup.configFrom, "");
    assert.equal(setup.config.name, "abracadabra");
    assert.equal(setup.config.port, 4700);
    assert.deepEqual(ids(setup.config).slice(0, 2), ["claude", "codex"]);
    assert.ok(ids(setup.config).includes("local"), "a model on this machine is on the list");
  } finally {
    m.done();
  }
});

test("what the app comes with holds nothing of one person: no key, no home folder, no picked local model, no spending allowance", () => {
  const text = JSON.stringify(defaultConfig());
  assert.doesNotMatch(text, /\/Users\//);
  assert.doesNotMatch(text, /apiKey|sk-[A-Za-z0-9]/);
  assert.equal(defaultConfig().studio, undefined, "nothing is spent without a card until you say how much");
  const local = defaultConfig().agents.find((agent) => agent.id === "local");
  assert.equal(local.model, undefined, "the local model is whatever the model server on this machine has");
  // Every call gets its own copy: one caller's changes never reach the next.
  defaultConfig().agents.length = 0;
  assert.ok(defaultConfig().agents.length > 0);
});

test("a machine that ran the app under its old name keeps that data folder", () => {
  const m = machine();
  try {
    fs.mkdirSync(path.join(m.userHome, ".crosstalk"));
    assert.equal(resolveSetup({ root: m.root, env: {}, userHome: m.userHome }).home, path.join(m.userHome, ".crosstalk"));
    // It keeps it also when a folder with the new name turns up beside it (a second copy of the app was tried
    // on the same machine): chats never seem to vanish because another folder appeared. Moving is your own step.
    fs.mkdirSync(path.join(m.userHome, ".abracadabra"));
    assert.equal(resolveSetup({ root: m.root, env: {}, userHome: m.userHome }).home, path.join(m.userHome, ".crosstalk"));
  } finally {
    m.done();
  }
});

test("a named data folder wins, under the new name or the old one", () => {
  const m = machine();
  try {
    const named = path.join(m.dir, "elsewhere");
    assert.equal(resolveSetup({ root: m.root, env: { ABRACADABRA_HOME: named }, userHome: m.userHome }).home, named);
    assert.equal(resolveSetup({ root: m.root, env: { CROSSTALK_HOME: named }, userHome: m.userHome }).home, named);
    // Both said: the app's own name is the one that counts.
    assert.equal(resolveSetup({ root: m.root, env: { ABRACADABRA_HOME: named, CROSSTALK_HOME: path.join(m.dir, "from-before") }, userHome: m.userHome }).home, named);
  } finally {
    m.done();
  }
});

test("a config file in the code folder, as the app had before, is still what it starts from, whole", () => {
  const m = machine();
  try {
    const file = path.join(m.root, "crosstalk.config.json");
    write(file, { name: "mine", port: 4999, agents: [{ id: "only", name: "Only", kind: "openai", baseUrl: "http://localhost:1/v1" }] });
    const setup = resolveSetup({ root: m.root, env: {}, userHome: m.userHome });
    assert.equal(setup.configFrom, file);
    assert.equal(setup.config.port, 4999);
    assert.deepEqual(ids(setup.config), ["only"], "nothing is added to a whole config file");
  } finally {
    m.done();
  }
});

test("a config file named in the environment wins over everything", () => {
  const m = machine();
  try {
    write(path.join(m.root, "crosstalk.config.json"), { name: "code folder", agents: [] });
    const named = path.join(m.dir, "named.json");
    write(named, { name: "named", agents: [] });
    assert.equal(resolveSetup({ root: m.root, env: { ABRACADABRA_CONFIG: named }, userHome: m.userHome }).config.name, "named");
    assert.equal(resolveSetup({ root: m.root, env: { CROSSTALK_CONFIG: named }, userHome: m.userHome }).config.name, "named");
    // Both said: the app's own name is the one that counts.
    const other = path.join(m.dir, "other.json");
    write(other, { name: "from before", agents: [] });
    assert.equal(resolveSetup({ root: m.root, env: { ABRACADABRA_CONFIG: named, CROSSTALK_CONFIG: other }, userHome: m.userHome }).config.name, "named");
  } finally {
    m.done();
  }
});

test("the word \"defaults\" in place of a config file: what the app comes with, whatever lies in the code folder", () => {
  const m = machine();
  try {
    write(path.join(m.root, "crosstalk.config.json"), { name: "code folder", agents: [] });
    const setup = resolveSetup({ root: m.root, env: { ABRACADABRA_CONFIG: "defaults" }, userHome: m.userHome });
    assert.equal(setup.config.name, "abracadabra");
    assert.equal(setup.configFrom, "");
    assert.ok(setup.config.agents.length > 0);
  } finally {
    m.done();
  }
});

test("config.json in your data folder is laid over what the app comes with", () => {
  const m = machine();
  try {
    const file = path.join(m.userHome, ".abracadabra", "config.json");
    write(file, {
      port: 4811,
      you: "Sam",
      agents: [
        { id: "grok", off: true }, // one you do not want
        { id: "claude", effort: "high" }, // one you change a little
        { id: "mine", name: "Mine", kind: "openai", baseUrl: "http://localhost:1234/v1" }, // one you add
      ],
    });
    const setup = resolveSetup({ root: m.root, env: {}, userHome: m.userHome });
    assert.equal(setup.configFrom, file);
    assert.equal(setup.config.port, 4811);
    assert.equal(setup.config.you, "Sam");
    assert.equal(setup.config.name, "abracadabra", "what you did not name stays as it comes");
    assert.ok(!ids(setup.config).includes("grok"));
    const claude = setup.config.agents.find((agent) => agent.id === "claude");
    assert.equal(claude.effort, "high");
    assert.equal(claude.kind, "acp", "the rest of that agent stays as it comes");
    assert.equal(ids(setup.config).at(-1), "mine");
    assert.ok(setup.config.agents.every((agent) => !("off" in agent)));
  } finally {
    m.done();
  }
});

test("a config file that cannot be read stops the start with the file's name, in plain words", () => {
  const m = machine();
  try {
    const file = path.join(m.userHome, ".abracadabra", "config.json");
    write(file, "{ not json");
    assert.throws(() => resolveSetup({ root: m.root, env: {}, userHome: m.userHome }), (err) => err.message.includes(file) && /could not be read/.test(err.message));
  } finally {
    m.done();
  }
});

test("the code reads ABRACADABRA_… names; a machine set up with the old CROSSTALK_… names still works, and the app's own name wins when both are set", () => {
  const env = aliasEnv({ CROSSTALK_NO_OPEN: "1", ABRACADABRA_HOME: "/new", CROSSTALK_HOME: "/old", ABRACADABRA_PARTS: "all", ABRACADABRA_URL: "http://door", CROSSTALK_CONFIG: "/old.json", PATH: "/bin" });
  // An old name alone is taken over under the app's own name: that is the one the code reads.
  assert.equal(env.ABRACADABRA_NO_OPEN, "1");
  // Both set: the app's own name is what counts, whichever of the two is read.
  assert.equal(env.ABRACADABRA_HOME, "/new");
  assert.equal(env.CROSSTALK_HOME, "/new");
  // A setting can also be read under the old name. So a line that still reads the old name can never miss a
  // setting: a check that names its stand-in Keychain must not fall through to the real one.
  assert.equal(env.CROSSTALK_PARTS, "all");
  // What a door is handed keeps its own name: it is not a setting of the server.
  assert.equal(env.CROSSTALK_URL, undefined);
  // The config file's name is not copied either way: which of the two names it was given under says whether
  // this is a machine from before the guards (see the last check in this file).
  assert.equal(env.ABRACADABRA_CONFIG, undefined);
  assert.equal(env.PATH, "/bin");
});

test("a new data folder is made for its owner alone; one that is already there is left as it is", () => {
  const m = machine();
  try {
    const fresh = path.join(m.userHome, ".abracadabra");
    makeHome(fresh);
    assert.equal(fs.statSync(fresh).mode & 0o777, 0o700);
    // Your own folder, made long ago: nothing about it changes.
    const old = path.join(m.userHome, ".crosstalk");
    fs.mkdirSync(old, { mode: 0o755 });
    fs.chmodSync(old, 0o755);
    makeHome(old);
    assert.equal(fs.statSync(old).mode & 0o777, 0o755);
  } finally {
    m.done();
  }
});

test("a whole config file that names no guard gets the guards a new machine starts with; only a file under the old name keeps none", () => {
  const m = machine();
  try {
    const mine = path.join(m.userHome, "mine.json");
    write(mine, JSON.stringify({ name: "mine", agents: [] }));
    // Named under the app's name: the way the docs tell a stranger to do it.
    const fresh = resolveSetup({ root: m.root, env: aliasEnv({ ABRACADABRA_CONFIG: mine }), userHome: m.userHome }).config;
    assert.deepEqual([fresh.pagesFromInternet, fresh.phone, fresh.name], ["ask", "narrow", "mine"]);
    // A file that names them keeps what it says.
    write(mine, JSON.stringify({ name: "mine", agents: [], pagesFromInternet: "always", phone: "wide" }));
    const said = resolveSetup({ root: m.root, env: aliasEnv({ ABRACADABRA_CONFIG: mine }), userHome: m.userHome }).config;
    assert.deepEqual([said.pagesFromInternet, said.phone], ["always", "wide"]);
    // The same in the code folder, under the app's name.
    write(mine, JSON.stringify({ name: "mine", agents: [] }));
    write(path.join(m.root, "abracadabra.config.json"), JSON.stringify({ name: "here", agents: [] }));
    const here = resolveSetup({ root: m.root, env: {}, userHome: m.userHome }).config;
    assert.deepEqual([here.pagesFromInternet, here.phone, here.name], ["ask", "narrow", "here"]);
    fs.rmSync(path.join(m.root, "abracadabra.config.json"));
    // Under the old name, a machine from before the guards existed: nothing is added, so it behaves as it did.
    const old = resolveSetup({ root: m.root, env: { CROSSTALK_CONFIG: mine }, userHome: m.userHome }).config;
    assert.deepEqual([old.pagesFromInternet, old.phone], [undefined, undefined]);
    // The same once the server has taken the old names over at its start, and in a program it starts in turn.
    const taken = aliasEnv(aliasEnv({ CROSSTALK_CONFIG: mine }));
    const oldAtStart = resolveSetup({ root: m.root, env: taken, userHome: m.userHome }).config;
    assert.deepEqual([oldAtStart.pagesFromInternet, oldAtStart.phone, oldAtStart.name], [undefined, undefined, "mine"]);
    write(path.join(m.root, "crosstalk.config.json"), JSON.stringify({ name: "old", agents: [] }));
    const oldHere = resolveSetup({ root: m.root, env: {}, userHome: m.userHome }).config;
    assert.deepEqual([oldHere.pagesFromInternet, oldHere.phone, oldHere.name], [undefined, undefined, "old"]);
  } finally {
    m.done();
  }
});
