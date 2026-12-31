// Antigravity: Google's agent on this Mac. Its command-line program, "agy", answers here like the other agent
// programs: started as "agy acp" it speaks the Agent Client Protocol, and it offers its models (Gemini 4 Neon,
// Carbon...) and its thinking levels as two settings of a session (antigravity.google/docs, read 21 Nov 2026).
// - An agent that runs agy is known as Antigravity and wears the icon of the Antigravity app.
// - When agy is not on this Mac, the agent says so and offers its maker's own one line that installs it. One
//   click runs that line in a Terminal window you can watch. The line is part of this app: it is never taken
//   from the page.
// These checks use stand-ins for the program and for the app. Nothing is installed, and nothing goes online.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent, root } from "./helpers.mjs";

const LINE = "curl -fsSL https://antigravity.google/cli/install.sh | bash";
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let s;
let later; // where the second agent's program will be, once it is "installed"

/** A stand-in for agy: the stand-in agent program under that name. It takes "acp" like the real one, and ignores it. */
function agy(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, "server/tests/fake-agent.mjs")}"\n`, { mode: 0o755 });
}
/** A stand-in app: a folder that the Mac takes for an app. */
function app(folder, name) {
  const contents = path.join(folder, `${name}.app`, "Contents");
  fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  fs.writeFileSync(path.join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`);
}

before(async () => {
  s = await startServer({
    agents: (dir) => {
      const bin = path.join(dir, "mac-home", "bin");
      later = path.join(dir, "mac-home", "later", "agy");
      return [
        // The program is here: an agent like any other, with the models and levels its program offers.
        { ...fakeAgent("antigravity", path.join(dir, "antigravity.jsonl"), { models: "option", levels: "low:Low,medium:Medium,high:High,xhigh:Extra,max:Max", startsAt: "medium" }), command: path.join(bin, "agy"), args: ["acp"] },
        // The program is not here yet.
        { ...fakeAgent("second", path.join(dir, "second.jsonl")), name: "Second", command: later, args: ["acp"] },
        // Another program that is not here, and that has no installer this app knows.
        { ...fakeAgent("grok", path.join(dir, "grok.jsonl")), command: path.join(dir, "nowhere", "grok"), args: [] },
      ];
    },
    prepare: ({ apps, bin }) => {
      app(apps, "Antigravity");
      agy(path.join(bin, "agy"));
    },
  });
});

after(async () => {
  await s?.stop();
});

const agent = async (id) => (await s.get("/api/state")).body.agents.find((item) => item.id === id);
async function until(id, isSo, ms = 9000) {
  for (const from = Date.now(); Date.now() - from < ms; ) {
    const now = await agent(id);
    if (isSo(now)) return now;
    await sleep(100);
  }
  return agent(id);
}

test("an agent that runs agy is known as Antigravity, and wears the icon of the Antigravity app", async () => {
  const mine = await until("antigravity", (now) => Boolean(now.icon));
  assert.deepEqual({ program: mine.program, status: mine.status, icon: Boolean(mine.icon), get: mine.get }, { program: "antigravity", status: "ready", icon: true, get: null });
  assert.equal((await fetch(`${s.base}/api/agents/antigravity/icon`)).status, 200);

  const { body } = await s.get("/api/on-this-mac");
  const found = body.found.find((item) => item.key === "antigravity");
  assert.deepEqual({ kind: found.kind, maker: found.maker, agent: found.agent, command: found.command, app: found.app, note: found.note }, { kind: "agent", maker: "Google", agent: "antigravity", command: "~/bin/agy", app: "~/Applications/Antigravity.app", note: "" });
});

test("it answers here, with the models and the thinking levels its own program offers", async () => {
  const room = await s.newRoom();
  await s.post(`/api/rooms/${room}/messages`, { text: "Say hello.", to: ["antigravity"] });
  const answer = await s.answerFrom(room, "antigravity");
  assert.equal(answer.from, "antigravity");
  assert.ok(answer.text.length > 0);

  const { models } = (await s.get("/api/agents/antigravity/models")).body;
  assert.ok(models.length > 0, "its own list of models");
  const mine = await agent("antigravity");
  assert.deepEqual(mine.efforts.map((level) => level.name), ["Low", "Medium", "High", "Extra", "Max"], "its own levels, in its own order and words");
  assert.equal(mine.effort, "medium", "nothing is picked: the level the program starts at");
});

test("when agy is not on this Mac, the agent says so and offers its maker's own line that installs it", async () => {
  const second = await agent("second");
  assert.deepEqual({ program: second.program, status: second.status, get: second.get, installing: second.installing }, { program: "antigravity", status: "missing", get: { line: LINE, by: "Google" }, installing: false });
  // A program this app knows no installer for offers none.
  const grok = await agent("grok");
  assert.deepEqual({ program: grok.program, status: grok.status, get: grok.get }, { program: "grok", status: "missing", get: null });
});

test("one click starts that line in a Terminal window, and the agent is ready by itself once the program is there", async () => {
  // What the page sends plays no part: the line is this app's own.
  const started = await s.post("/api/agents/second/install", { line: "echo something else", command: "echo something else" });
  assert.equal(started.status, 200);
  assert.equal((await agent("second")).installing, true);
  const script = fs.readFileSync(path.join(s.home, "install-second.command"), "utf8");
  assert.ok(script.split("\n").includes(LINE), "the window runs the maker's own line");
  assert.ok(!script.includes("something else"), "and nothing that came from the page");
  assert.equal(fs.statSync(path.join(s.home, "install-second.command")).mode & 0o111, 0o111, "a file the Mac can run in a Terminal window");

  // The installer has put the program there (here: the check does).
  agy(later);
  const ready = await until("second", (now) => now.status === "ready" && !now.installing);
  assert.deepEqual({ status: ready.status, installing: ready.installing, get: ready.get }, { status: "ready", installing: false, get: null });
});

test("nothing is installed for an agent that is here already, or for one this app knows no installer for", async () => {
  const here = await s.post("/api/agents/antigravity/install", {});
  assert.equal(here.status, 400);
  assert.match(here.body.error, /already on this Mac/);
  const unknown = await s.post("/api/agents/grok/install", {});
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /no installer/i);
  assert.equal(fs.existsSync(path.join(s.home, "install-grok.command")), false);
  assert.equal((await s.post("/api/agents/nobody/install", {})).status, 404);
});
