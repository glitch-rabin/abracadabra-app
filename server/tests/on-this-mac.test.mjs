// What is on this Mac: the agent programs and apps it knows by name, where they are, and whether they
// answer here. An agent wears the icon of its own app when that app is installed.
// The check server looks in a stand-in home only (its own Applications and bin folders), never in the real
// Mac: what you have installed plays no part here.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";

let s;

/** A stand-in app: a folder that the Mac takes for an app. */
function app(folder, name) {
  const contents = path.join(folder, `${name}.app`, "Contents");
  fs.mkdirSync(path.join(contents, "MacOS"), { recursive: true });
  fs.writeFileSync(path.join(contents, "Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleName</key><string>${name}</string><key>CFBundlePackageType</key><string>APPL</string></dict></plist>\n`);
}

/** A stand-in program on the path. */
function program(folder, name) {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, name), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
}

before(async () => {
  s = await startServer({
    agents: (dir) => [
      fakeAgent("claude", path.join(dir, "claude.jsonl")), // known by its name; its app is installed
      fakeAgent("grok", path.join(dir, "grok.jsonl")), // known by its name; no app on this Mac
      fakeAgent("writer", path.join(dir, "writer.jsonl"), { program: "codex" }), // says outright which program it is
      fakeAgent("helper", path.join(dir, "helper.jsonl")), // a name of its own: not a program anybody knows
    ],
    prepare: ({ apps, bin }) => {
      app(apps, "Claude");
      app(apps, "ChatGPT");
      app(apps, "Antigravity");
      app(apps, "Perplexity");
      program(bin, "claude");
      program(bin, "droid");
    },
  });
});

after(async () => {
  await s?.stop();
});

const agent = async (id) => (await s.get("/api/state")).body.agents.find((item) => item.id === id);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** The icons are read from the apps after the server is up: wait for one. */
async function withIcon(id) {
  for (let tries = 0; tries < 200; tries++) {
    const now = await agent(id);
    if (now.icon) return now;
    await sleep(50);
  }
  return agent(id);
}

test("an agent is known as its program by its name, or by what it says it is", async () => {
  assert.deepEqual([(await agent("claude")).program, (await agent("grok")).program, (await agent("writer")).program, (await agent("helper")).program], ["claude", "grok", "codex", ""]);
});

test("an agent whose app is on this Mac wears that app's icon", async () => {
  const claude = await withIcon("claude");
  assert.ok(claude.icon, "the page is told there is an icon, with a stamp that changes when the app does");
  const res = await fetch(`${s.base}/api/agents/claude/icon`);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal(bytes.subarray(1, 4).toString("latin1"), "PNG");
  assert.ok(bytes.length > 500, `a real picture (${bytes.length} bytes)`);
  // Codex wears the icon of the ChatGPT app.
  assert.ok((await withIcon("writer")).icon);
});

test("an app that is only by the same maker is not the agent's own: Gemini does not wear the icon of Antigravity", async () => {
  const { OnThisMac } = await import("../onmac.mjs");
  const mac = new OnThisMac({ home: path.join(s.dir, "icons-of-another"), userHome: s.userHome, appsDirs: [path.join(s.userHome, "Applications")], binDirs: [] });
  assert.equal(mac.where("gemini").app, "");
  assert.equal(await mac.icon("gemini"), null);
  assert.ok(mac.where("antigravity").app.endsWith("Antigravity.app"));
});

test("an agent without an app on this Mac keeps its plain face, and there is no icon to fetch", async () => {
  await withIcon("claude"); // by now every app has been looked at
  assert.equal((await agent("grok")).icon, "");
  assert.equal((await agent("helper")).icon, "");
  assert.equal((await fetch(`${s.base}/api/agents/grok/icon`)).status, 404);
  assert.equal((await fetch(`${s.base}/api/agents/nobody/icon`)).status, 404);
});

test("what is on this Mac: each program it knows, where it is, and whether it answers here", async () => {
  const { body } = await s.get("/api/on-this-mac");
  const found = Object.fromEntries(body.found.map((item) => [item.key, item]));
  assert.deepEqual(Object.keys(found).sort(), ["antigravity", "claude", "codex", "droid", "perplexity"]);
  // Claude: the program and the app are here, and it answers here as the agent "claude".
  assert.deepEqual({ title: found.claude.title, agent: found.claude.agent, command: found.claude.command, app: found.claude.app, icon: Boolean(found.claude.icon) }, { title: "Claude", agent: "claude", command: "~/bin/claude", app: "~/Applications/Claude.app", icon: true });
  // The stamp of the icon is the one the agent itself was given: the icon's address changes when the app does.
  assert.equal(found.claude.icon, (await withIcon("claude")).icon);
  // Codex: only the app is here, and an agent says it is Codex.
  assert.deepEqual({ agent: found.codex.agent, command: found.codex.command, app: found.codex.app }, { agent: "writer", command: "", app: "~/Applications/ChatGPT.app" });
  // Not in abracadabra: each says in plain words why not.
  // Droid: the program is here, without an app, so there is no icon. It is called by its own name.
  assert.deepEqual({ title: found.droid.title, maker: found.droid.maker, agent: found.droid.agent, icon: found.droid.icon }, { title: "Droid", maker: "Factory", agent: "", icon: "" });
  assert.match(found.droid.note, /own language/);
  // Antigravity: only its app is here. What answers here is its command-line agent (agy), and that is not on this Mac.
  assert.deepEqual({ title: found.antigravity.title, maker: found.antigravity.maker, kind: found.antigravity.kind, icon: Boolean(found.antigravity.icon) }, { title: "Antigravity", maker: "Google", kind: "agent", icon: true });
  assert.equal(found.antigravity.note, "Only the app is here. Antigravity's command-line agent was not found on this Mac, so it cannot answer here.");
  assert.deepEqual({ title: found.perplexity.title, kind: found.perplexity.kind }, { title: "Perplexity", kind: "chat" });
  assert.match(found.perplexity.note, /chat app/);
});

test("it also says which programs it knows by name and did not find, leaving out the ones an agent of yours stands for", async () => {
  const { body } = await s.get("/api/on-this-mac");
  // Grok is not on this stand-in Mac either, but an agent here is Grok: its own card says what it needs.
  // Gemini is its own program: the Antigravity app of the same maker does not stand for it.
  assert.deepEqual(body.missing, ["Hermes", "Gemini", "OpenCode", "Cursor", "Ollama", "LM Studio"]);
});

test("an app that is not an agent has an icon to show in that list too, and nothing else is handed out", async () => {
  const res = await fetch(`${s.base}/api/programs/perplexity/icon`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-type"), "image/png");
  assert.equal((await fetch(`${s.base}/api/programs/lmstudio/icon`)).status, 404, "known, but not on this Mac");
  assert.equal((await fetch(`${s.base}/api/programs/..%2F..%2Fabout/icon`)).status, 404, "a name it does not know");
});

test("grok is on the path of this check only through its agent: a program that is not installed is not listed", async () => {
  const { body } = await s.get("/api/on-this-mac");
  assert.equal(body.found.some((item) => item.key === "grok"), false, "no grok program and no Grok app in the stand-in home");
});

test("an app that arrives while this runs is noticed when the Mac is looked at again, and its agent then wears the icon", async () => {
  await withIcon("claude");
  assert.equal((await agent("grok")).icon, "", "no Grok app yet");
  app(path.join(s.userHome, "Applications"), "Grok");
  const { body } = await s.get("/api/on-this-mac");
  const grok = body.found.find((item) => item.key === "grok");
  assert.deepEqual({ agent: grok?.agent, app: grok?.app, icon: Boolean(grok?.icon) }, { agent: "grok", app: "~/Applications/Grok.app", icon: true });
  assert.ok((await withIcon("grok")).icon, "the agent is given the icon, and the page hears of it");
  assert.equal((await fetch(`${s.base}/api/agents/grok/icon`)).status, 200);
});
