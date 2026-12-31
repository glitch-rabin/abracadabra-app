// The Connect button, through Claude and without a Terminal window: the app registers one of the fixed vendor
// connectors in Claude's own program and opens its sign-in in the browser.
// Normal checks use stand-ins only. No account, browser or real Claude sign-in is touched.
// CLAUDE_CONNECT_REAL=1 adds one check with the real program, in a throwaway home folder, that only adds, reads
// back and removes a registration (it never signs in).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createClaudeSetup, claudeProgram } from "../integrations/claude-setup.mjs";
import { Connectors } from "../connectors.mjs";
import { createRoutes } from "../integrations/routes.mjs";

const NOTION = "https://mcp.notion.com/mcp";
const plain = (status, words) => (err) => err.safe === true && err.status === status && words.test(err.message);

const entry = { type: "http", url: NOTION };
function spies(t, { existing, addFails = false, loginFails = false, added = entry } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-claude-setup-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, ".claude.json");
  const set = value => fs.writeFileSync(file, JSON.stringify({ mcpServers: { notion: value } }));
  if (existing) set(existing);
  const calls = [];
  const run = async (program, args, options) => {
    calls.push([...args]);
    assert.equal(program, "/app/claude");
    assert.equal(options.cwd, path.parse(home).root);
    assert.deepEqual(options.env, { HOME: home, CLAUDE_CONFIG_DIR: path.join(home, "none") }, "the shell's own keys stay out");
    if (args[1] === "add") {
      assert.equal(options.timeout, 15000);
      if (addFails) throw new Error("secret detail from the program");
      set(added);
    } else {
      assert.equal(options.timeout, 75000);
      if (loginFails) throw new Error("secret detail from the program");
    }
  };
  const options = { program: "/app/claude", run, env: { HOME: home, CLAUDE_CONFIG_DIR: path.join(home, "none"), SOME_CLOUD_KEY: "not-for-claude", ABRACADABRA_CONFIG: "/nowhere" } };
  return { calls, connect: createClaudeSetup(options), options, file };
}

test("add one user-scoped vendor entry, then re-read it before login", async t => {
  const { calls, connect } = spies(t);
  assert.deepEqual(await connect("notion", NOTION), { ok: true });
  assert.deepEqual(calls, [
    ["mcp", "add", "--transport", "http", "--scope", "user", "notion", NOTION],
    ["mcp", "login", "notion"],
  ]);
  const wrong = spies(t, { added: { ...entry, url: "https://example.invalid/" } });
  await assert.rejects(wrong.connect("notion", NOTION), plain(409, /changed/));
  assert.equal(wrong.calls.length, 1);
});

test("sign-in rechecks Claude's actual user entry and cannot recreate a missing registration", async t => {
  const { calls, connect } = spies(t, { existing: entry });
  await connect("notion", NOTION, { onlyLogin: true });
  assert.deepEqual(calls, [["mcp", "login", "notion"]]);
  for (const existing of [undefined, { ...entry, url: "https://example.invalid/" }, { ...entry, type: "sse" },
    { ...entry, headers: {Authorization:"private"} }, { ...entry, disabled: true }, { command: "local" }]) {
    const other = spies(t, { existing });
    await assert.rejects(other.connect("notion", NOTION, { onlyLogin: true }), plain(409, /changed/));
    assert.deepEqual(other.calls, []);
  }
  const shadow = spies(t);
  fs.writeFileSync(shadow.file, JSON.stringify({ mcpServers: {notion:entry}, projects: {
    [path.parse(shadow.file).root]: {mcpServers:{notion:{command:"local"}}}
  }}));
  await assert.rejects(shadow.connect("notion", NOTION, { onlyLogin: true }), plain(409, /changed/));
  assert.deepEqual(shadow.calls, []);
});

test("reject arbitrary endpoints and never echo command output from a failed add or sign-in", async t => {
  const { calls, connect } = spies(t);
  for (const [name, url] of [["notion; false", NOTION], ["Notion", NOTION], ["notion", "https://example.invalid/mcp"],
    ["notion", NOTION+"?x=1"], ["unknown", NOTION], ["--scope", NOTION], ["notion", ""]]) {
    await assert.rejects(connect(name, url), plain(400, /Unknown integration/));
  }
  assert.deepEqual(calls, []);
  await assert.rejects(createClaudeSetup({ program: "" })("notion", NOTION), plain(503, /Claude/));
  await assert.rejects(createClaudeSetup({ disabled: true })("notion", NOTION), plain(503, /disabled/));
  for (const opts of [{addFails:true},{loginFails:true}]) {
    const failed = spies(t, opts);
    await assert.rejects(failed.connect("notion", NOTION),
      err => plain(502, opts.addFails ? /could not add/ : /sign-in/)(err) && !/secret detail/.test(err.message));
    assert.equal(failed.calls.length, opts.addFails ? 1 : 2);
  }
});

test("a started program that exits unsuccessfully is never reported as a successful sign-in", async t => {
  const { options } = spies(t, {existing:entry});
  const connect = createClaudeSetup({ program:"/usr/bin/false", env:options.env });
  // A non-interactive, always-failing stand-in. No Claude process is launched.
  await assert.rejects(connect("notion", NOTION, {onlyLogin:true}), plain(502,/sign-in/));
});

test("an outstanding Claude sign-in blocks duplicate requests until it finishes", async t => {
  const { options } = spies(t, {existing:entry});
  let resolve;
  const connect = createClaudeSetup({...options,run:() => new Promise(r=>{resolve=r})});
  const waiting = connect("notion",NOTION,{onlyLogin:true});
  await assert.rejects(connect("notion",NOTION,{onlyLogin:true}),plain(409,/already/));
  resolve();
  assert.deepEqual(await waiting,{ok:true});
});

// ---------------------------------------------------------------- what a row offers, and what the action does

const member = (id, name, more = {}) => ({ id, name, kind: "acp", program: id, status: "ready", takes: (transport) => transport === "http", ...more });
const source = (name, program, scope = "") => ({ name, kind: "online", transport: "http", share: "sign-in", from: [{ program, scope, enabled: true }], url: "https://example.invalid/mcp" });

function fixture(t, { withClaude = true } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-claude-connect-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = { id: "one", folder: path.join(home, "A") };
  const state = { sources: [], asked: [], fail: null };
  const members = new Map([["codex", member("codex", "Codex")], ...(withClaude ? [["claude", member("claude", "Claude")]] : [])]);
  const connectors = { find: () => state.sources, list: () => [], set: () => { throw new Error("Unexpected sharing change"); } };
  const claude = async (name, url, options) => {
    state.asked.push({ name, url, ...options });
    if (state.fail) throw state.fail;
    return { ok: true };
  };
  const app = createRoutes({ home, mac: { list: () => [], open: async () => {} }, connectors, members, providers: [{ id: "github" }], folderOf: (p) => p.folder, setup: async () => { throw new Error("Terminal must not open for Claude"); }, claude });
  const row = (id) => app.list(project).find((route) => route.id === id);
  return { app, project, state, row };
}

test("a row with a fixed address offers Claude, and the click registers and signs in without binding anything", async (t) => {
  const { app, project, state, row } = fixture(t);
  assert.deepEqual(row("notion").through, [{ program: "claude", name: "Claude", url: NOTION, registered: false }]);
  assert.equal(row("slack").through, undefined, "a service without a fixed address offers nothing it cannot do");
  assert.deepEqual(await app.act(project, { id: "notion", action: "connect-claude", values: {registered:false} }), { ok: true });
  assert.deepEqual(state.asked, [{ name: "notion", url: NOTION, onlyLogin: false }]);
  assert.equal(row("notion").connected, false, "a sign-in that has only started is not a connection");
  await assert.rejects(app.act(project,{id:"notion",action:"connect-claude"}),plain(409,/changed/));
  await assert.rejects(app.act(project,{id:"notion",action:"connect-claude",values:{registered:true}}),plain(409,/changed/));
  // Once Claude has it for every project, the row offers the sign-in alone and the connector can be picked.
  state.sources = [source("notion", "claude")];
  state.sources[0].from[0].vendorLogin=true;
  assert.equal(row("notion").through[0].registered, true);
  assert.deepEqual(row("notion").options.map((option) => option.label), ["notion · Claude"]);
  await assert.rejects(app.act(project,{id:"notion",action:"connect-claude",values:{registered:false}}),plain(409,/changed/));
  await app.act(project, { id: "notion", action: "connect-claude", values: {registered:true} });
  assert.deepEqual(state.asked.at(-1), { name: "notion", url: NOTION, onlyLogin: true });
  // A registration that belongs to one other folder is not "Claude has it".
  state.sources = [source("notion", "claude", "/somewhere/else")];
  assert.equal(row("notion").through[0].registered, false);
  // What Codex has does not count for Claude.
  state.sources = [source("notion", "codex")];
  assert.equal(row("notion").through[0].registered, false);
});

test("the offer is only there when it can work, and a failure comes back in plain words", async (t) => {
  const { app, project, state } = fixture(t);
  await assert.rejects(app.act(project, { id: "slack", action: "connect-claude", values: {registered:false} }), (err) => err.safe === true && /not available/.test(err.message));
  assert.deepEqual(state.asked, []);
  state.fail = Object.assign(new Error("Claude could not add this connector."), { safe: true, status: 502 });
  await assert.rejects(app.act(project, { id: "notion", action: "connect-claude", values: {registered:false} }), plain(502, /could not add/));
  state.fail = new Error("an inner detail");
  await assert.rejects(app.act(project, { id: "notion", action: "connect-claude", values: {registered:false} }), (err) => plain(502, /through Claude/)(err) && !/inner detail/.test(err.message));
  const without = fixture(t, { withClaude: false });
  assert.equal(without.row("notion").through, undefined, "no Claude among the agents, no offer");
  await assert.rejects(without.app.act(without.project, { id: "notion", action: "connect-claude", values: {registered:false} }), (err) => err.safe === true);
});

test("the real program takes exactly these words (throwaway home, no sign-in)", { skip: process.env.CLAUDE_CONNECT_REAL !== "1" }, async (t) => {
  const program = claudeProgram();
  assert.ok(program, "the app's own Claude program is there");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-claude-real-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH, HOME: home, CLAUDE_CONFIG_DIR: path.join(home, ".claude") };
  const run = (file, args, options) => promisify(execFile)(file, args, { env, timeout: 60_000, ...options });
  const started = [];
  const connect = createClaudeSetup({ program, env, run: async (file, args, options) => {
    if (args[1] === "login") { started.push(args); return; }
    return run(file, args, options);
  } });
  await connect("notion", NOTION);
  assert.deepEqual(started, [["mcp", "login", "notion"]]);
  const settings = [path.join(home, ".claude.json"), path.join(home, ".claude", ".claude.json")].find((file) => fs.existsSync(file));
  assert.ok(settings, "the registration went into the throwaway home");
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, "utf8")).mcpServers.notion, { type: "http", url: NOTION });
  await connect("notion", NOTION, { onlyLogin:true }); // a second time adds nothing
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(settings, "utf8")).mcpServers).length, 1);
  await run(program, ["mcp", "remove", "--scope", "user", "notion"], {cwd:path.parse(home).root});
});

test("offer login only for Claude’s own exact HTTP registration, without a conflicting project entry", async t => {
  const {state, project, row, app} = fixture(t);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "abra-claude-sources-"));
  t.after(() => fs.rmSync(home,{recursive:true,force:true}));
  const connectors = new Connectors({home,userHome:home});
  const read = (notion,shadow) => {
    fs.writeFileSync(path.join(home,".claude.json"),JSON.stringify({
      mcpServers:{notion},
      projects:shadow ? {[project.folder]:{mcpServers:{notion:shadow}}} : {},
    }));
    state.sources=connectors.find();
  };
  read(entry);
  assert.equal(row("notion").through[0].registered,true);
  for (const item of [{...entry,disabled:true},{...entry,type:"sse"},{command:"local"},
    {...entry,headers:{Authorization:"private"}},{...entry,url:"https://example.invalid/mcp"}]) {
    read(item);
    state.sources[0].url=NOTION; // the combined URL may belong to another program
    state.sources[0].from.push({program:"codex",enabled:true,vendorLogin:true});
    assert.equal(row("notion").through,undefined);
    assert.ok(row("notion").login);
    await assert.rejects(app.act(project,{id:"notion",action:"connect-claude",values:{registered:true}}),plain(400,/not available/));
  }
  read(entry,{command:"local"});
  assert.equal(row("notion").through,undefined);
  assert.deepEqual(state.asked,[]);
});
