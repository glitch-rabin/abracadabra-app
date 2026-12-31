// Claude's sign-in is for Claude only. Hermes renews the Claude Code sign-in it finds on the Mac every time it
// starts, and then Claude's own copy no longer works: this app asked for a sign-in again and again (15 and 16 Dec
// 2026). So the Hermes this app starts gets a rule from the app: leave Claude out of its list of models.
// Everything here runs in throwaway folders with stand-ins. No real Hermes, no Keychain, nothing online.
// Run with: node --test server/tests/own-sign-in.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { ownSignIn } from "../own-sign-in.mjs";
import { startServer, fakeAgent, root } from "./helpers.mjs";

function folders(t, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-own-sign-in-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const home = path.join(dir, "app");
  const userHome = path.join(dir, "you");
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(userHome, ".hermes"), { recursive: true });
  if (config !== undefined) fs.writeFileSync(path.join(userHome, ".hermes/config.yaml"), config);
  const ask = (program, env = {}, more = {}) => ownSignIn(program, { home, userHome, env, system: path.join(dir, "etc-hermes"), ...more });
  return { dir, home, userHome, ask, own: path.join(userHome, ".hermes/config.yaml") };
}
/** The services the rule leaves out, read back from the file Hermes is pointed at. */
const leftOut = (env) => {
  const lines = fs.readFileSync(path.join(env.HERMES_MANAGED_DIR, "config.yaml"), "utf8").split("\n").filter((line) => line.trim() && !line.startsWith("#"));
  assert.deepEqual(lines.slice(0, 4), ["auth:", "  adopt_external_logins: false", "model_catalog:", "  excluded_providers:"]);
  return lines.slice(4).map((line) => /^    - ([a-z0-9_.:-]+)$/i.exec(line)[1]);
};

test("the Hermes this app starts is told to leave Claude out, and your own settings stay as they are", (t) => {
  const config = "model:\n  provider: nous\nmodel_catalog:\n  enabled: true\n  ttl_hours: 1\n";
  const { home, ask, own } = folders(t, config);
  const env = ask("hermes");
  assert.deepEqual(Object.keys(env), ["HERMES_MANAGED_DIR"]);
  assert.ok(env.HERMES_MANAGED_DIR.startsWith(home), "the rule lives in this app's own folder");
  assert.deepEqual(leftOut(env), ["anthropic"]);
  assert.equal(fs.readFileSync(own, "utf8"), config);
  // Asked again, it is the same folder and the same rule, and the file is not written anew.
  const file = path.join(env.HERMES_MANAGED_DIR, "config.yaml");
  fs.utimesSync(file, 1000, 1000);
  assert.deepEqual(ask("hermes"), env);
  assert.equal(fs.statSync(file).mtimeMs, 1_000_000);
});

test("every other program starts as it did", (t) => {
  const { home, ask } = folders(t);
  for (const program of ["claude", "codex", "grok", "antigravity", "", undefined]) assert.deepEqual(ask(program), {});
  assert.deepEqual(fs.readdirSync(home), []);
});

test("what you left out of Hermes's list yourself stays out", (t) => {
  for (const [config, want] of [
    ["model_catalog:\n  excluded_providers:\n    - openrouter\n    - 'copilot' # too slow\n  ttl_hours: 1\nnetwork:\n  - not-a-service\n", ["openrouter", "copilot", "anthropic"]],
    ["model_catalog:\n  excluded_providers:\n  - deepseek\n  enabled: true\n", ["deepseek", "anthropic"]],
    ["model_catalog:\n  excluded_providers: [\"gemini\", xai]\n", ["gemini", "xai", "anthropic"]],
    ["model_catalog:\n  # a word about it\n  excluded_providers:\n    - anthropic\n", ["anthropic"]],
    ["model_catalog:\n  excluded_providers: []\n", ["anthropic"]],
    ["model_catalog: {excluded_providers: [xai, openai]}\n", ["xai", "openai", "anthropic"]],
    ["other:\n  excluded_providers:\n    - elsewhere\n", ["anthropic"]],
    ["model_catalog:\n  excluded_providers:\n    - \"bad name; rm -rf\"\n    - ok-one\n", ["ok-one", "anthropic"]],
  ]) {
    const { ask } = folders(t, config);
    assert.deepEqual(leftOut(ask("hermes")), want, config);
  }
  const { dir, ask } = folders(t);
  const elsewhere = path.join(dir, "another-hermes-home");
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, "config.yaml"), "model_catalog:\n  excluded_providers:\n    - nous\n");
  const defaultRules = ask("hermes");
  const customRules = ask("hermes", { HERMES_HOME: elsewhere });
  assert.notEqual(customRules.HERMES_MANAGED_DIR, defaultRules.HERMES_MANAGED_DIR);
  assert.deepEqual(leftOut(customRules), ["nous", "anthropic"]);
  assert.deepEqual(leftOut(defaultRules), ["anthropic"]);
});

test("managed rules are never overwritten or silently bypassed", (t) => {
  const { dir, home, ask } = folders(t);
  const managed = path.join(dir, "etc-hermes");
  const file = path.join(managed, "config.yaml");
  assert.throws(() => ask("hermes", { HERMES_MANAGED_DIR: managed }), /administrator/);
  fs.mkdirSync(managed);
  const legacy = "model_catalog:\n  excluded_providers: [anthropic]\n";
  fs.writeFileSync(file, legacy);
  assert.throws(() => ask("hermes"), /administrator/);
  assert.equal(fs.readFileSync(file,"utf8"),legacy);
  const approved = legacy + "auth:\n  adopt_external_logins: false\n";
  fs.writeFileSync(file, approved);
  assert.deepEqual(ask("hermes"), {});
  assert.deepEqual(ask("hermes", { HERMES_MANAGED_DIR: managed }), {});
  assert.equal(fs.readFileSync(file,"utf8"),approved);
  assert.deepEqual(fs.readdirSync(home), []);
});

test("an unreadable list or failed write pauses Hermes only", (t) => {
  const { home, ask, own } = folders(t);
  fs.writeFileSync(path.join(home, "hermes-rules"),"occupied");
  assert.throws(() => ask("hermes"), /Hermes is paused.*write/);
  fs.writeFileSync(own,"model_catalog:\n  excluded_providers: *unsupported\n");
  assert.throws(() => ask("hermes"), /Hermes is paused.*excluded_providers/);
  assert.deepEqual(ask("claude"), {});
});

// ---------------------------------------------------------------- through the app: what a started program is given
let s;
const told = () => fs.readFileSync(path.join(s.dir, "told.txt"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
before(async () => {
  s = await startServer({
    agents(dir) {
      // A stand-in that first writes down what it was started with, and then is the usual stand-in agent.
      const script = path.join(dir, "stand-in.mjs");
      fs.writeFileSync(script, `import fs from "node:fs";\nfs.appendFileSync(${JSON.stringify(path.join(dir, "told.txt"))}, JSON.stringify({ who: process.env.WHO, rules: process.env.HERMES_MANAGED_DIR || "" }) + "\\n");\nawait import(${JSON.stringify(pathToFileURL(path.join(root, "server/tests/fake-agent.mjs")).href)});\n`);
      return ["hermes", "codex"].map((id) => {
        const agent = fakeAgent(id, path.join(dir, `${id}.jsonl`), { program: id, args: [script] });
        return { ...agent, env: { ...agent.env, WHO: id } };
      });
    },
  });
});
after(async () => s?.stop());

test("the app starts Hermes with the rule, and Codex without it", async () => {
  const room = (await s.post("/api/rooms", {})).body.id;
  for (const id of ["hermes", "codex"]) {
    await s.post(`/api/rooms/${room}/messages`, { text: `Hello ${id}.`, to: [id] });
    await s.answerFrom(room, id);
  }
  const given = Object.fromEntries(told().map((line) => [line.who, line.rules]));
  assert.equal(given.codex, "");
  assert.ok(given.hermes.startsWith(s.home), `Hermes was started with: "${given.hermes}"`);
  assert.deepEqual(leftOut({ HERMES_MANAGED_DIR: given.hermes }), ["anthropic"]);
});

test("sign-in probes use the chosen profile and an unsafe policy prevents the probe", async (t) => {
  const { dir } = folders(t);
  const profile = path.join(dir, "custom-profile");
  fs.mkdirSync(profile);
  fs.writeFileSync(path.join(profile, "config.yaml"), "model_catalog:\n  excluded_providers: [openai]\n");
  const file = path.join(dir,"saw-probe");
  const probe = path.join(dir,"probe.mjs");
  fs.writeFileSync(probe, `#!/usr/bin/env node
import fs from "node:fs";
fs.writeFileSync(${JSON.stringify(file)}, process.env.HERMES_MANAGED_DIR || "");
console.log("ok");\n`, {mode:0o700});
  const start = (extra) => startServer({
    agents(base) {
      const hermes = fakeAgent("hermes", path.join(base,"log"), { program:"hermes", signInCheck:{command:"probe.mjs", ok:"^ok"} });
      Object.assign(hermes.env,{ HERMES_HOME:profile, PATH:[dir,path.dirname(process.execPath),process.env.PATH].join(path.delimiter), ...extra });
      return [hermes];
    }
  });
  const verify = async (extra, expected) => {
    const server = await start(extra);
    try {
      for (let n=0; n<100; n++) {
        const agent = (await server.get("/api/state")).body.agents[0];
        if (agent.status !== "checking") {
          assert.equal(agent.status,expected);
          if (expected === "ready") assert.deepEqual(leftOut({HERMES_MANAGED_DIR:fs.readFileSync(file,"utf8")}), ["openai", "anthropic"]);
          else assert.match(agent.detail,/Hermes is paused/);
          return;
        }
        await new Promise(done=>setTimeout(done,30));
      }
      assert.fail("check did not finish");
    } finally { await server.stop(); }
  };
  await verify({},"ready");
  fs.unlinkSync(file);
  await verify({ HERMES_MANAGED_DIR: path.join(dir,"missing-policy") },"off");
  assert.equal(fs.existsSync(file),false);
});
