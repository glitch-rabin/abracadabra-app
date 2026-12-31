// The downloaded Mac app fetches Claude's and Codex's programs when you ask (server/programs.mjs): only the ones its
// own list names, only with the right fingerprint, into your data folder, and run with the app's own Node.
// Checked with made-up packages from a stand-in service on this machine. Nothing is downloaded.
// Run with: npm test
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Programs, packagesOf } from "../programs.mjs";
import { fakePackages, ADAPTERS, NATIVE } from "./fake-packages.mjs";
import { startServer } from "./helpers.mjs";

let service;
let base;
let dir;
beforeEach(async () => {
  service = await fakePackages(ADAPTERS);
  base = fs.mkdtempSync(path.join(os.tmpdir(), "abra-programs-"));
  dir = path.join(base, "it's here"); // a folder's name may hold anything
});
afterEach(async () => {
  await service.stop();
  fs.rmSync(base, { recursive: true, force: true });
});
const make = (more = {}) => new Programs({ dir, lock: service.lock, registry: service.url, ...more });
const at = (name) => path.join(dir, name);
const leftovers = () => fs.readdirSync(dir).filter((name) => name.startsWith(".coming-"));

test("the app's real list: each agent gets its adapter and its program for this kind of Mac, and nothing for another machine", () => {
  const lock = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "../../package-lock.json"), "utf8"));
  for (const arch of ["arm64", "x64"]) {
    const claude = packagesOf(lock, "claude", { platform: "darwin", arch }).map((item) => item.at);
    const codex = packagesOf(lock, "codex", { platform: "darwin", arch }).map((item) => item.at);
    assert.ok(claude.includes(`node_modules/@anthropic-ai/claude-agent-sdk-darwin-${arch}`));
    assert.ok(claude.includes("node_modules/@modelcontextprotocol/sdk"), "what a package expects beside it comes too");
    assert.ok(codex.includes(`node_modules/@openai/codex-darwin-${arch}`));
    assert.ok(!claude.some((name) => /codex|-(linux|win32)-/.test(name)), "Claude brings nothing of Codex");
    assert.ok(!codex.some((name) => /anthropic|-(linux|win32)-/.test(name)), "Codex brings nothing of Claude");
  }
});

test("fetching Claude brings Claude only, says how far it is, and its command runs with the app's own Node", async () => {
  const programs = make();
  assert.equal(programs.ready("claude"), false);
  const heard = [];
  await programs.fetch("claude", (now) => heard.push(now));
  assert.equal(programs.ready("claude"), true);
  assert.equal(programs.ready("codex"), false);
  const out = execFileSync(at("node_modules/.bin/claude-agent-acp"), ["one", "two words"], { encoding: "utf8", env: { PATH: "/nowhere" } });
  assert.equal(out.trim(), `claude adapter one two words ${process.execPath}`, "no Node has to be on the Mac");
  assert.ok(!fs.existsSync(at("node_modules/.bin/codex")));
  assert.ok(!service.asked.some((url) => /codex|win32/.test(url)));
  assert.equal(heard.at(-1).bytes, heard.at(-1).of);
  assert.deepEqual(leftovers(), []);
  assert.equal(fs.statSync(dir).mode & 0o077, 0, "nobody else on this Mac can read or change them");
});

test("a package inside another one is still there when both came at once", async () => {
  const programs = make();
  await Promise.all([programs.fetch("codex"), programs.fetch("claude")]);
  assert.equal(programs.ready("codex"), true);
  assert.equal(programs.ready("claude"), true);
  assert.equal(fs.readFileSync(at("node_modules/@agentclientprotocol/codex-acp/node_modules/zod/index.js"), "utf8"), "// two");
});

test("a file with another fingerprint is thrown away, and the agent stays not here", async () => {
  service.control.swap.add(service.addressOf(NATIVE));
  const programs = make();
  await assert.rejects(programs.fetch("claude"), /not the one this app was made for/);
  assert.equal(programs.ready("claude"), false);
  assert.ok(!fs.existsSync(at(NATIVE)));
  assert.ok(!fs.existsSync(at("node_modules/.bin/claude-agent-acp")));
  assert.deepEqual(leftovers(), []);
});

test("a download that breaks off says so in plain words; asked again, it fetches only what is left", async () => {
  service.control.break.add(service.addressOf("node_modules/looks-beside"));
  const first = make();
  await assert.rejects(first.fetch("claude"), /broke off\. Check the internet connection/);
  assert.deepEqual(first.unfinished(), ["claude"]);
  service.control.break.clear();
  service.asked.length = 0;
  const later = make(); // after a restart too
  await later.fetch("claude");
  assert.equal(later.ready("claude"), true);
  assert.deepEqual(later.unfinished(), []);
  assert.ok(!service.asked.includes(service.addressOf(NATIVE)), "the big one is not fetched twice");
});

test("asked twice at once, it is fetched once", async () => {
  const programs = make();
  await Promise.all([programs.fetch("claude"), programs.fetch("claude")]);
  assert.equal(new Set(service.asked).size, service.asked.length);
});

test("a newer app that names another version: the agent is not here until it came, and only what changed is fetched", async () => {
  await make().fetch("claude");
  service.asked.length = 0;
  service.pack("node_modules/zod", { version: "1.1.0", files: { "index.js": "// newer" } });
  const newer = make();
  assert.equal(newer.ready("claude"), false);
  assert.ok(!fs.existsSync(at("node_modules/.bin/claude-agent-acp")), "a mix of old and new is never started");
  assert.deepEqual(newer.unfinished(), ["claude"]);
  await newer.fetch("claude");
  assert.deepEqual(service.asked, [service.addressOf("node_modules/zod")]);
  assert.equal(fs.readFileSync(at("node_modules/zod/index.js"), "utf8"), "// newer");
});

test("the app was moved: at the next start the commands name its Node where it is now", async () => {
  await make({ node: "/Volumes/abracadabra/node" }).fetch("claude");
  make();
  assert.match(execFileSync(at("node_modules/.bin/claude-agent-acp"), { encoding: "utf8" }), /claude adapter/);
});

const agents = () => [
  { id: "claude", name: "Claude", kind: "acp", command: "node_modules/.bin/claude-agent-acp", signIn: "claude auth login", signInCheck: { command: "claude auth status", ok: '"loggedIn":\\s*true', againMs: 1 } },
  { id: "grok", name: "Grok", kind: "acp", command: "no-such-program-here" },
];
const view = async (s, id) => (await s.get("/api/state")).body.agents.find((agent) => agent.id === id);
async function until(what, says) {
  for (let turn = 0; turn < 400; turn++) {
    const got = await what();
    if (says(got)) return got;
    await new Promise((done) => setTimeout(done, 25));
  }
  throw new Error(`it did not come: ${JSON.stringify(await what())}`);
}

test("in the app: Claude can be fetched with one press, a failed try says why, and then only the sign-in is left", async () => {
  // The server reads the app's real list, so the stand-in service knows none of its files: every try fails.
  const s = await startServer({ agents, env: { ABRACADABRA_PROGRAMS: dir, ABRACADABRA_PACKAGE_SERVICE: service.url } });
  try {
    const before = await until(() => view(s, "claude"), (agent) => agent.status === "missing");
    assert.deepEqual(before.get, { here: true, by: "Anthropic" });
    assert.equal(before.detail, "Its program is not on this Mac yet.");
    assert.equal((await view(s, "grok")).get?.here, undefined, "only what the app's own list holds");
    assert.equal((await s.post("/api/agents/claude/install")).status, 200);
    const after = await until(() => view(s, "claude"), (agent) => agent.getFailed && !agent.installing);
    assert.match(after.getFailed, /The package service answered 404/);
    assert.equal(after.status, "missing");
  } finally {
    await s.stop();
  }
});

test("a clone is as before: nothing is fetched by the app", async () => {
  const s = await startServer({ agents });
  try {
    const claude = await until(() => view(s, "claude"), (agent) => agent.status !== "checking");
    assert.equal(claude.get?.here, undefined);
  } finally {
    await s.stop();
  }
});
