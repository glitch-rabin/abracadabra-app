// What "abracadabra doctor" prints. The plain report is made to be pasted in public, so it may hold fixed words and
// versions only. This runs it against a made-up setup full of private-looking values and proves none of them is in
// it, and that every line is one of the lines it may print. The detailed report is for the person alone.
// Every agent here is a small stand-in script in a temporary home folder: no real agent program is asked anything.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { howToStart, lastLine, signInLine, stateOf } from "../../bin/doctor.mjs";
import { Passes, passFile } from "../pass.mjs";
import { noteRunning } from "../running.mjs";
import { OLD_CONFIG_SETTING } from "../setup.mjs";

const here = path.resolve(import.meta.dirname, "../..");
const doctorFile = pathToFileURL(path.join(here, "bin/doctor.mjs")).href;

let dir, home, code, data, config, env, port;

/** A small program that prints `says`, and remembers what it was asked. */
function program(file, says) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\necho "$@" >> "$0.asked"\necho "${says}"\n`, { mode: 0o755 });
  return file;
}
const freePort = () =>
  new Promise((done) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });

/** The doctor in a process of its own, with the made-up home and none of this shell's settings. */
function doctor({ details = false, root = code, more = {} } = {}) {
  const text = `const { doctor } = await import(${JSON.stringify(doctorFile)});
    process.exit(await doctor({ root: ${JSON.stringify(root)}, version: "1.2.3", details: ${details}, say: (line = "") => console.log(line) }));`;
  return new Promise((done) =>
    execFile(process.execPath, ["--input-type=module", "-e", text], { env: { ...env, ...more }, cwd: dir, timeout: 60_000 }, (err, stdout, stderr) => done({ code: err ? err.code : 0, stdout, stderr })),
  );
}

// Words no public report may hold. Each stands somewhere in the setup below.
const PRIVATE = ["quillfeather", "nightjar", "tamsin", "sk-test", "zebrawood", "ledger", "8123", "8124", "/", "~", "@", "127.0.0.1", "http"];

before(async () => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abra-doctor-")));
  home = path.join(dir, "quillfeather");
  code = path.join(home, "zebrawood code"); // a folder with a space in it: a line that names it has to be quoted
  data = path.join(home, "private-ledger");
  config = path.join(home, "nightjar.config.json");
  fs.mkdirSync(data, { recursive: true });
  // The programs that come with the app, as npm lays them out.
  fs.mkdirSync(path.join(code, "node_modules/@agentclientprotocol"), { recursive: true });
  program(path.join(code, "node_modules/.bin/codex"), "Not signed in: tamsin@example.com");
  program(path.join(code, "node_modules/.bin/codex-acp"), "");
  fs.writeFileSync(path.join(code, "package.json"), "{}");
  const claude = program(path.join(home, "tools/nightjar-claude"), "signed in as tamsin@example.com");
  const own = program(path.join(home, "tools/nightjar-agent"), "all well");
  const hermes = program(path.join(home, "tools/nightjar-hermes"), "");
  fs.writeFileSync(
    config,
    JSON.stringify({
      name: "Tamsin's desk",
      you: "Tamsin",
      agents: [
        { id: "claude", name: "Tamsin's Claude", kind: "acp", command: claude, signInCheck: { command: `${claude} status`, ok: "signed in as" } },
        { id: "codex", name: "Codex for Nightjar", kind: "acp", command: "node_modules/.bin/codex-acp", signIn: "codex login", signInCheck: { command: "node_modules/.bin/codex login status", ok: "^Logged in", againMs: 1 } },
        { id: "grok", name: "Grok", kind: "acp", command: "nightjar-grok-is-not-here" },
        // Hermes has no way to say whether it is signed in. The app writes a small file for it when it looks.
        { id: "hermes", name: "Hermes", kind: "acp", command: hermes, args: ["acp"] },
        // An address that carries a name and a password is refused before anything is asked over the network.
        { id: "local", name: "Local", kind: "openai", baseUrl: "http://tamsin:sk-test-password@127.0.0.1:8123/nightjar-gateway?token=sk-test-in-the-address" },
        { id: "nightjar", name: "Nightjar Ledger", kind: "acp", command: own, args: ["--token", "sk-test-on-the-command-line"], env: { NIGHTJAR_SECRET: "sk-test-in-the-environment" }, signInCheck: { command: `${own} status`, ok: "all well" } },
        // Its check goes wrong, with private words in the error.
        { id: "nightjar-two", name: "Nightjar Two", kind: "acp", command: own, signInCheck: { command: `${own} status`, ok: "(nightjar-pattern" } },
      ],
    }),
  );
  port = await freePort();
  env = {
    HOME: home,
    PATH: `${path.join(home, "bin")}:/usr/bin:/bin`,
    TMPDIR: dir,
    NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT || "child", // keeps the Keychain shut (server/keychain.mjs)
    PORT: String(port),
    ABRACADABRA_KEYCHAIN: "0",
    ABRACADABRA_HOME: data,
    ABRACADABRA_CONFIG: config,
  };
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test("the plain report holds nothing private: no path, name, command, address, error text or value", async () => {
  const out = await doctor();
  assert.equal(out.stderr, "");
  assert.equal(out.code, 0);
  for (const word of PRIVATE) assert.ok(!out.stdout.toLowerCase().includes(word), `the plain report holds "${word}":\n${out.stdout}`);
  assert.ok(!out.stdout.includes(String(port)), "it says whether the port is the usual one, never which");
});

test("the plain report is made of fixed words and versions, line by line", async () => {
  const STATE = "(ready|not signed in|installed, sign-in not checked|not installed|not answering|paused|could not be checked)";
  const MAY = [
    /^$/,
    /^abracadabra \d+\.\d+\.\d+$/,
    /^ {2}Node {9}\d+\.\d+\.\d+$/,
    /^ {2}System {7}(macOS \d+(\.\d+)*, (Apple|Intel) chip|not a Mac)$/,
    /^ {2}Data folder {2}(the usual place|the old place|named by a setting)(, not made yet)?$/,
    /^ {2}Config file {2}(yes|no)$/,
    /^ {2}Port {9}(the usual one|another one)$/,
    /^ {2}Running {6}(yes|no|an older version of it|something else is on its port)$/,
    /^Agents$/,
    new RegExp(`^ {2}(Claude|Codex|Grok|Antigravity|Hermes|Local) +${STATE}$`),
    new RegExp(`^ {2}and \\d+ of your own: \\d+ ${STATE}(; \\d+ ${STATE})*$`),
    /^\d+ of \d+ ready\.( \d+ more (is|are) installed: nothing here can tell whether (it is|they are) signed in\.)?$/,
    /^Start with: npm run open {2}\(in the code folder\)$/,
    /^What is left for each agent, for you alone: npm run doctor -- --details$/,
  ];
  const { stdout } = await doctor();
  for (const line of stdout.trimEnd().split("\n")) assert.ok(MAY.some((shape) => shape.test(line)), `not a line the plain report may print: ${line}`);
  assert.match(stdout, /^ {2}Data folder {2}named by a setting$/m);
  assert.match(stdout, /^ {2}Config file {2}yes$/m);
  assert.match(stdout, /^ {2}Port {9}another one$/m);
  assert.match(stdout, /^ {2}Running {6}no$/m);
  assert.match(stdout, /^ {2}Claude {7}ready$/m, "a known agent goes by the app's own name for it, not by the one in the config");
  assert.match(stdout, /^ {2}Codex {8}not signed in$/m);
  assert.match(stdout, /^ {2}Grok {9}not installed$/m);
  assert.match(stdout, /^ {2}Local {8}not answering$/m);
  assert.match(stdout, /^ {2}Hermes {7}installed, sign-in not checked$/m);
  assert.match(stdout, /^ {2}and 2 of your own: 1 ready; 1 could not be checked$/m, "agents of your own are counted, never named");
  assert.match(stdout, /^2 of 7 ready\. 1 more is installed: nothing here can tell whether it is signed in\.$/m);
});

test("the detailed report says it is for this Mac only, and holds what helps you", async () => {
  const { stdout } = await doctor({ details: true });
  assert.match(stdout.split("\n")[0], /^For this Mac only\b.*[Dd]o not paste/);
  assert.match(stdout, /Data folder {2}~\/private-ledger\b/);
  assert.match(stdout, /Config file {2}~\/nightjar\.config\.json$/m);
  assert.ok(stdout.includes(`http://127.0.0.1:${port}`), "its address");
  assert.match(stdout, /Tamsin's Claude +ready/);
  assert.match(stdout, /~\/tools\/nightjar-claude/, "the program an agent runs");
  assert.match(stdout, /http:\/\/127\.0\.0\.1:8123\/nightjar-gateway/, "the address of a model server");
  assert.match(stdout, /Nightjar Two +could not be checked/);
  assert.match(stdout, /nightjar-pattern/, "the error text");
  assert.match(stdout, /nightjar-grok-is-not-here/);
});

test("not even the detailed report holds a key: no argument, no password in an address, no environment value", async () => {
  const { stdout } = await doctor({ details: true });
  assert.ok(!stdout.includes("sk-test"), stdout);
});

test("the sign-in line works when it is pasted: a program that only comes with the app is named in full", async () => {
  const { stdout } = await doctor({ details: true });
  const line = /Codex for Nightjar +not signed in\n(?:.*\n)*? +next +run: (.+)$/m.exec(stdout)?.[1];
  assert.ok(line, stdout);
  assert.notEqual(line, "codex login", "that word is on nobody's PATH here");
  const shipped = path.join(code, "node_modules/.bin/codex");
  // Pasted into a Terminal of this person: their own PATH, another folder. The stand-in writes down what it was asked.
  fs.writeFileSync(`${shipped}.asked`, "");
  const pasted = await new Promise((done) => execFile("/bin/zsh", ["-fc", line], { env: { HOME: home, PATH: env.PATH }, cwd: dir }, (err) => done(err)));
  assert.equal(pasted, null);
  assert.equal(fs.readFileSync(`${shipped}.asked`, "utf8"), "login\n");
});

test("a sign-in word that is on your own PATH stays as short as it is", () => {
  const bin = path.join(dir, "own-bin");
  program(path.join(bin, "codex"), "");
  assert.equal(signInLine("codex login", { root: code, env: { PATH: `${bin}:/usr/bin` } }), "codex login");
  // npm puts the app's own programs in front of the PATH of what it runs ("npm run doctor"). Your Terminal has no such
  // folder in it, so a program found only there still has to be named in full.
  const npm = `${path.join(code, "node_modules/.bin")}:/usr/bin`;
  assert.equal(signInLine("codex login", { root: code, env: { PATH: npm } }), `'${path.join(code, "node_modules/.bin/codex")}' login`);
  assert.equal(signInLine("no-such-program-anywhere login", { root: code, env: { PATH: npm } }), "", "a line that cannot work is not offered");
});

test("is it running: this app on this data folder, an older version of it, something else, or nothing", async () => {
  const passes = new Passes(passFile(data), port);
  noteRunning(data, port); // as the server does when it starts
  // (One from before knows no /api/health, and says how it stands to anyone on this Mac.)
  const answers = { ours: (word) => ({ app: "abracadabra", proof: passes.proof(word) }), before: () => ({ name: "Nightjar", agents: [], projects: [], rooms: [] }), other: () => ({ hello: "nightjar" }) };
  let answer = answers.ours;
  const server = http.createServer((req, res) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer(new URL(req.url, "http://x").searchParams.get("word")))));
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  try {
    assert.match((await doctor()).stdout, /^ {2}Running {6}yes$/m);
    answer = answers.before;
    assert.match((await doctor()).stdout, /^ {2}Running {6}an older version of it$/m);
    answer = answers.other;
    assert.match((await doctor()).stdout, /^ {2}Running {6}something else is on its port$/m);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test("the data folder is named by its kind, and is not made by looking", async () => {
  const other = path.join(dir, "second-home");
  fs.mkdirSync(other);
  const plain = { HOME: other, ABRACADABRA_HOME: "" };
  assert.match((await doctor({ more: plain })).stdout, /^ {2}Data folder {2}the usual place, not made yet$/m);
  assert.deepEqual(fs.readdirSync(other), [], "the doctor only looks");
  // A Mac that ran the app under its old name keeps its old folder.
  fs.mkdirSync(path.join(other, `.${OLD_CONFIG_SETTING.split("_")[0].toLowerCase()}`));
  assert.match((await doctor({ more: plain })).stdout, /^ {2}Data folder {2}the old place$/m);
});

test("an agent you added in the app counts too", async () => {
  const file = path.join(data, "settings.json");
  fs.writeFileSync(file, JSON.stringify({ agents: {}, added: [{ id: "nightjar-three", name: "Nightjar Three", kind: "acp", command: "nightjar-is-not-here" }] }));
  try {
    assert.match((await doctor()).stdout, /^ {2}and 3 of your own: 1 ready; 1 could not be checked; 1 not installed$/m);
    // A file that does not read is the server's to put aside. The doctor leaves it where it is.
    fs.writeFileSync(file, "not json");
    assert.match((await doctor()).stdout, /^ {2}and 2 of your own: 1 ready; 1 could not be checked$/m);
    assert.equal(fs.readFileSync(file, "utf8"), "not json");
  } finally {
    fs.rmSync(file);
  }
});

test("a config file that cannot be read: the plain report says so and no more, the detailed one says which and why", async () => {
  const broken = path.join(home, "nightjar-broken.json");
  fs.writeFileSync(broken, "{ not json");
  const plain = await doctor({ more: { ABRACADABRA_CONFIG: broken } });
  assert.equal(plain.code, 1);
  assert.match(plain.stdout, /^ {2}Config file {2}yes, and it cannot be read$/m);
  for (const word of PRIVATE.filter((word) => word !== "/")) assert.ok(!(plain.stdout + plain.stderr).toLowerCase().includes(word), word);
  const full = await doctor({ details: true, more: { ABRACADABRA_CONFIG: broken } });
  assert.match(full.stdout, /~\/nightjar-broken\.json/);
});

test("how to start it: a command that works where this copy lies, and never one from npm by name", () => {
  const bin = path.join(dir, "linked-bin");
  const clone = path.join(dir, "clone");
  const installed = path.join(dir, "lib/node_modules/some-package");
  for (const root of [clone, installed]) program(path.join(root, "bin/abracadabra.mjs"), "");
  fs.mkdirSync(bin);
  assert.equal(howToStart(clone, { PATH: "/usr/bin" }).start, "npm run open  (in the code folder)");
  assert.equal(howToStart(clone, { PATH: "/usr/bin" }).details, "npm run doctor -- --details");
  // The word is on the PATH, and it is another copy's.
  fs.symlinkSync(path.join(installed, "bin/abracadabra.mjs"), path.join(bin, "abracadabra"));
  assert.equal(howToStart(clone, { PATH: bin }).start, "npm run open  (in the code folder)");
  assert.equal(howToStart(installed, { PATH: bin }).start, "abracadabra");
  assert.equal(howToStart(installed, { PATH: bin }).details, "abracadabra doctor --details");
  const elsewhere = howToStart(installed, { PATH: "/usr/bin" });
  assert.match(elsewhere.start, /the command you ran for this/);
  assert.doesNotMatch(JSON.stringify([elsewhere, howToStart(clone, { PATH: bin })]), /npx/);
});

test("an agent whose sign-in cannot be checked is not called ready", () => {
  assert.equal(stateOf({ status: "ready" }), "ready", "an agent that says nothing about it counts as checked");
  assert.equal(stateOf({ status: "ready", checked: "yes" }), "ready");
  assert.equal(stateOf({ status: "ready", checked: "unknown" }), "installed, sign-in not checked");
  assert.equal(stateOf({ status: "sign-in", checked: "no" }), "not signed in");
  assert.equal(stateOf({ status: "missing" }), "not installed");
  assert.equal(stateOf({ status: "off", kind: "openai" }), "not answering");
  assert.equal(stateOf({ status: "off", kind: "acp" }), "paused");
  assert.equal(stateOf({ status: "a word of tomorrow /Users/name" }), "could not be checked", "never a word it does not know");
  assert.equal(lastLine(["ready", "not installed"]), "1 of 2 ready.");
  assert.equal(lastLine(["ready", "installed, sign-in not checked"]), "1 of 2 ready. 1 more is installed: nothing here can tell whether it is signed in.");
  assert.equal(lastLine(["installed, sign-in not checked", "installed, sign-in not checked"]), "No agent is known to be ready. 2 are installed: nothing here can tell whether they are signed in.");
  assert.equal(lastLine(["not installed"]), "No agent is ready yet. Install or sign in to one first.");
});

test("the bug form asks for the plain report, and warns about the other", () => {
  const form = fs.readFileSync(path.join(here, ".github/ISSUE_TEMPLATE/bug_report.yml"), "utf8");
  const ask = /id: doctor\n([\s\S]*?)\n {2}- type:/.exec(form)?.[1] || "";
  assert.match(ask, /`npm run doctor`/);
  assert.match(ask, /[Dd]o not paste[^.]*--details/);
  const page = fs.readFileSync(path.join(here, "docs/install.md"), "utf8");
  assert.match(page, /npm run doctor -- --details/);
  assert.match(page, /[Dd]o not paste/);
});
