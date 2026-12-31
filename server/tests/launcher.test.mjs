// The one-command start (bin/abracadabra.mjs): what the command line may ask for, which Node is new enough,
// how the browser is opened on each kind of machine, and that the real command reaches the doctor
// (what the doctor says is in doctor.test.mjs).
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, nodeIsNewEnough, openBrowser, openCommand, HELP } from "../../bin/launch-rules.mjs";
import * as Running from "../running.mjs";
import * as Launch from "../../bin/launch-rules.mjs";
import { IN_CHECK, OLD_CONFIG_SETTING, withoutSettings } from "../setup.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const launcher = path.join(root, "bin/abracadabra.mjs");
const run = (args, env = {}) =>
  new Promise((done) => execFile(process.execPath, [launcher, ...args], { env: { ...withoutSettings(), ...env }, timeout: 60_000 }, (err, stdout, stderr) => done({ code: err?.code ?? 0, stdout, stderr })));

const freePort = () =>
  new Promise((done) => {
    const probe = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => done(port));
    });
  });

/** The real server on a free port, started by nobody but this check. Gives back what it said when it ended. */
const bareServer = (env, port) =>
  new Promise((done) => execFile(process.execPath, [path.join(root, "server/index.mjs")], { env: { ...env, PORT: String(port) }, encoding: "utf8", timeout: 20_000 }, (err, stdout, stderr) => done({ code: err?.code ?? 0, stderr })));

/** Something that answers on a free port. `answer`: what it says at an address, [status, object or text]. */
async function answering(answer) {
  const server = http.createServer((req, res) => {
    const [status, said] = answer(new URL(req.url, "http://x").pathname);
    res.writeHead(status, { "Content-Type": typeof said === "string" ? "text/html" : "application/json" }).end(typeof said === "string" ? said : JSON.stringify(said));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { port: server.address().port, base: `http://127.0.0.1:${server.address().port}`, stop: () => new Promise((done) => (server.closeAllConnections(), server.close(done))) };
}
/** An abracadabra from before: no /api/health, no note in the data folder, and it tells anyone how it stands. */
const STANDS = { name: "Sam's desk", you: "Sam", agents: [], projects: [], rooms: [], turns: [], asks: [] };
const fromBefore = (at) => (at === "/api/state" ? [200, STANDS] : at.startsWith("/api/") ? [404, { error: "Not found." }] : [200, "<title>abracadabra</title>"]);

test("two starts that saw no running note cannot both use the same folder", () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "abra-claim-"));
  try {
    const release = Running.claimHome(folder);
    assert.throws(() => Running.claimHome(fs.realpathSync(folder)), /already/i);
    release();
    const next = Running.claimHome(folder);
    release();
    assert.throws(() => Running.claimHome(folder), /already/i, "an old release cannot take back the new claim");
    next();
  } finally {
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("a lock left by a crash does not hold the folder when its process number belongs to something else", async () => {
  const other = spawn("/bin/sleep", ["60"]);
  const marker = /^(\d+-\d+)-(\d+)-([\da-f]{12})-([\da-f-]{36})$/;
  try {
    // What is written into the lock (the number, and when that process started), and whether the folder is free then.
    for (const [what, pid, born, free] of [
      ["a program that is gone", 999999, "0123456789ab", true],
      ["another program of the same person", other.pid, "0123456789ab", true],
      ["a program of the system", 1, "0123456789ab", true],
      ["this very process, the second time round", process.pid, "0123456789ab", true],
      ["this very process, that holds it", process.pid, "", false],
    ]) {
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "abra-stale-"));
      try {
        const release = Running.claimHome(folder);
        const lock = path.join(folder, ".running");
        const [name] = fs.readdirSync(lock);
        const [, where, , mine, one] = marker.exec(name) || assert.fail(`the lock says when its process started: ${name}`);
        fs.renameSync(path.join(lock, name), path.join(lock, `${where}-${pid}-${born || mine}-${one}`));
        if (free) Running.claimHome(folder)();
        else assert.throws(() => Running.claimHome(folder), /already/i, what);
        if (free) assert.equal(fs.existsSync(lock), false, what);
        release(); // the old one has nothing left to let go of
      } finally {
        fs.rmSync(folder, { recursive: true, force: true });
      }
    }
  } finally {
    other.kill();
  }
});

test("a second process is kept out for as long as the first one runs, whatever clock or language it was started with", async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "abra-held-"));
  const code = `import(${JSON.stringify(pathToFileURL(path.join(root, "server/running.mjs")).href)}).then(({ claimHome }) => { claimHome(${JSON.stringify(folder)}); console.log("held"); setInterval(() => {}, 1000); })`;
  const holder = spawn(process.execPath, ["-e", code], { env: { ...withoutSettings(), TZ: "Asia/Tokyo", LC_ALL: "de_DE.UTF-8" }, stdio: ["ignore", "pipe", "inherit"] });
  const ended = new Promise((done) => holder.once("exit", done));
  try {
    await new Promise((done, fail) => (holder.stdout.once("data", done), holder.once("exit", () => fail(new Error("it did not start")))));
    assert.throws(() => Running.claimHome(folder), /already/i);
    holder.kill("SIGKILL");
    await ended;
    Running.claimHome(folder)();
  } finally {
    holder.kill("SIGKILL");
    await ended;
    fs.rmSync(folder, { recursive: true, force: true });
  }
});

test("two servers on different ports race for one home and a crash leaves it reusable", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abra-race-")));
  const home = path.join(dir, "data");
  const config = path.join(dir, "config.json");
  fs.writeFileSync(config, JSON.stringify({ agents: [] }));
  const env = { ...withoutSettings(), HOME: dir, ABRACADABRA_HOME: home, ABRACADABRA_CONFIG: config, ABRACADABRA_USER_HOME: dir,
    ABRACADABRA_TEST_LOOPBACK: "1", ABRACADABRA_KEYCHAIN: "0", ABRACADABRA_NO_OPEN: "1", ABRACADABRA_PARTS: "none" };
  const servers = [];
  try {
    const ports = await Promise.all([freePort(), freePort()]);
    for (const port of ports) {
      const child = spawn(process.execPath, [path.join(root, "server/index.mjs")], {
        env: { ...env, PORT: String(port) }, stdio: ["ignore", "pipe", "pipe"],
      });
      const server = { child, out: "", err: "", stopped: new Promise(done => child.once("exit", done)) };
      child.stdout.on("data", chunk => server.out += chunk);
      child.stderr.on("data", chunk => server.err += chunk);
      servers.push(server);
    }
    const ready = server => server.out.includes("is running at");
    for (let i = 0; i < 300 && !servers.every(server => ready(server) || server.child.exitCode !== null); i++) {
      await new Promise(done => setTimeout(done, 25));
    }
    assert.equal(servers.filter(ready).length, 1);
    const stopped = servers.find(server => !ready(server));
    assert.equal(stopped.child.exitCode, 1);
    assert.match(stopped.err, /already.*data folder/);
    const winner = servers.find(ready);
    winner.child.kill("SIGKILL"); // deliberately skip the normal exit hook in this temporary server
    await winner.stopped;
    const release = Running.claimHome(home);
    release();
  } finally {
    for (const { child } of servers) if (child.exitCode === null && !child.signalCode) child.kill("SIGTERM");
    await Promise.all(servers.map(server => server.stopped));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no identity proof, no link, even after the last wait", async () => {
  let opens = 0, asked = 0;
  const open = () => { opens++; };
  const wait = async () => {};
  await assert.rejects(Launch.openWhenReady(async () => (++asked, "other"), open, wait), /verify/i);
  assert.deepEqual([asked, opens], [60, 0]);
  await Launch.openWhenReady(async () => "ours", open, wait);
  assert.equal(opens, 1);
});

test("what the command line may ask for", () => {
  assert.deepEqual(parseArgs([]), { command: "start", help: false, version: false, noOpen: false, details: false, port: 0 });
  assert.equal(parseArgs(["doctor"]).command, "doctor");
  assert.equal(parseArgs(["doctor"]).details, false, "the plain report, unless you ask for the other");
  assert.equal(parseArgs(["doctor", "--details"]).details, true);
  assert.equal(parseArgs(["--no-open"]).noOpen, true);
  assert.equal(parseArgs(["--port", "4800"]).port, 4800);
  assert.equal(parseArgs(["--port=4801"]).port, 4801);
  assert.equal(parseArgs(["-p", "4802"]).port, 4802);
  assert.equal(parseArgs(["--help"]).help, true);
  assert.equal(parseArgs(["-v"]).version, true);
});

test("what it does not know is refused in plain words, never guessed", () => {
  assert.throws(() => parseArgs(["--port", "nope"]), /is not a port/);
  assert.throws(() => parseArgs(["--port"]), /is not a port/);
  assert.throws(() => parseArgs(["--port", "70000"]), /is not a port/);
  assert.throws(() => parseArgs(["launch"]), /not something abracadabra knows/);
  assert.throws(() => parseArgs(["--details"]), /belongs to the doctor/);
});

test("which Node is new enough", () => {
  assert.equal(nodeIsNewEnough("22.0.0"), true);
  assert.equal(nodeIsNewEnough("24.1.0"), true);
  assert.equal(nodeIsNewEnough("20.19.0"), false);
});

test("the browser is opened the way each kind of machine does it, and no other account can read the link off a program's words", () => {
  const link = "http://127.0.0.1:4700/enter/a.b.c";
  const mac = openCommand("darwin", link, "/data/open.html");
  assert.deepEqual(mac, { run: ["/usr/bin/osascript", "-"], input: `open location "${link}"\n` });
  const linux = openCommand("linux", link, "/data/open.html");
  assert.deepEqual(linux.run, ["xdg-open", "/data/open.html"]);
  assert.ok(linux.page.includes(`content="0;url=${link}"`), "a page of your own leads on to it");
  for (const { run } of [mac, linux]) assert.ok(!run.join(" ").includes("/enter/"), run.join(" "));
  assert.equal(openCommand("win32", link).run[0], "cmd");
});

test("opening the browser: the link goes in where only this account can read it, and a browser that did not open is said", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-open-"));
  const file = path.join(dir, "open.html");
  const link = "http://127.0.0.1:4700/enter/a.b.c";
  const started = [];
  // A stand-in for the program: it writes down what it was started with and what it was told, and ends as it is told to.
  const start = (code) => (program, words, options) => {
    started.push([program, ...words]);
    return spawn("/bin/sh", ["-c", `cat > "$1"; exit ${code}`, "sh", path.join(dir, "heard")], options);
  };
  try {
    assert.equal(await openBrowser("darwin", link, file, start(0)), true);
    assert.equal(fs.readFileSync(path.join(dir, "heard"), "utf8"), `open location "${link}"\n`);
    assert.equal(fs.existsSync(file), false, "a Mac needs no page");
    assert.equal(await openBrowser("darwin", link, file, start(1)), false);
    // A page that lies there open to others, or leads somewhere else, is not written into: it is made anew.
    fs.writeFileSync(path.join(dir, "elsewhere"), "");
    fs.symlinkSync(path.join(dir, "elsewhere"), file);
    assert.equal(await openBrowser("linux", link, file, start(0)), true);
    assert.equal(fs.lstatSync(file).isFile(), true);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(fs.readFileSync(file, "utf8").includes(link));
    assert.equal(fs.readFileSync(path.join(dir, "elsewhere"), "utf8"), "");
    assert.equal(await openBrowser("linux", link, path.join(dir, "no-folder/open.html"), start(0)), false);
    assert.equal(await openBrowser("linux", link, file, (program, words, options) => spawn(path.join(dir, "no-such-program"), words, options)), false);
    assert.ok(!started.flat().join(" ").includes("/enter/"), JSON.stringify(started));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the help names every command, and nothing personal", () => {
  for (const word of ["--no-open", "--port", "doctor", "doctor --details", "--version", "ABRACADABRA_HOME", "config.json"]) assert.ok(HELP.includes(word), word);
  assert.doesNotMatch(HELP, /crosstalk|\/Users\//i);
});

test("the real command: --version and a wrong word, without starting anything", async () => {
  const version = await run(["--version"]);
  assert.equal(version.code, 0);
  assert.match(version.stdout.trim(), /^\d+\.\d+\.\d+$/);
  const wrong = await run(["--port", "nope"]);
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /is not a port/);
});

test("the real command starts the app for its owner: it hands out a link that opens once, finds its own copy again, and leaves another program's port alone", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abra-start-")));
  const port = await freePort();
  const config = path.join(dir, "config.json");
  fs.writeFileSync(config, JSON.stringify({ agents: [] }));
  const env = { ...withoutSettings(), HOME: dir, ABRACADABRA_HOME: path.join(dir, "data"), ABRACADABRA_CONFIG: config, ABRACADABRA_KEYCHAIN: "0", ABRACADABRA_USER_HOME: dir };
  const LINK = /http:\/\/127\.0\.0\.1:\d+\/enter\/\S+/;
  let said = "";
  const child = spawn(process.execPath, [launcher, "--no-open", "--port", String(port)], { env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (chunk) => (said += chunk));
  child.stderr.on("data", (chunk) => (said += chunk));
  const other = net.createServer((socket) => socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nhi"));
  let twin = null;
  try {
    for (let i = 0; i < 200 && !LINK.test(said); i++) await new Promise((done) => setTimeout(done, 50));
    const link = LINK.exec(said)?.[0];
    assert.ok(link, said);
    assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 401, "the bare address opens for nobody");
    const opened = await fetch(link, { redirect: "manual" });
    assert.equal(opened.status, 303);
    const cookie = opened.headers.get("set-cookie").split(";")[0];
    const proof = opened.headers.get("location").match(/#abra=([a-f0-9]{64})\./)[1];
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/state`, { headers: { Cookie: cookie, "X-Abracadabra-Page": proof } })).status, 200);
    assert.equal((await fetch(link, { redirect: "manual" })).status, 401, "the link is used up");
    // Asked again: the same copy, with a new link.
    const again = await run(["--no-open", "--port", String(port)], env);
    assert.equal(again.code, 0);
    assert.match(again.stdout, /already running/);
    assert.notEqual(LINK.exec(again.stdout)[0], link);
    assert.equal((await fetch(LINK.exec(again.stdout)[0], { redirect: "manual" })).status, 303);
    // On another port with the same data folder: the one that runs is opened. A second one would overwrite its chats.
    const free = String(await freePort());
    const second = await run(["--no-open", "--port", free], env);
    assert.equal(second.code, 0, second.stderr);
    assert.match(second.stdout, new RegExp(`already running at http://127.0.0.1:${port}\\.`));
    assert.equal(new URL(LINK.exec(second.stdout)[0]).port, String(port));
    // The server itself refuses too, whoever starts it.
    const bare = await bareServer(env, free);
    assert.deepEqual([bare.code, bare.stderr.includes(`already runs on this data folder, at http://127.0.0.1:${port}`)], [1, true], bare.stderr);
    // Another data folder is not this copy, and another program is not the app: neither is opened.
    const elsewhere = await run(["--no-open", "--port", String(port)], { ...env, ABRACADABRA_HOME: path.join(dir, "other") });
    assert.deepEqual([elsewhere.code, /Something else answers/.test(elsewhere.stderr)], [1, true]);
    // A copy of the data folder holds the same secret and the same note. It is a folder of its own all the same: on a
    // port of its own it starts beside the first one, and on the first one's port the first one's chats are not opened.
    const copied = { ...env, ABRACADABRA_HOME: path.join(dir, "copy") };
    fs.cpSync(env.ABRACADABRA_HOME, copied.ABRACADABRA_HOME, { recursive: true });
    const same = await run(["--no-open", "--port", String(port)], copied);
    assert.deepEqual([same.code, /Something else answers.*another data folder/.test(same.stderr), LINK.test(same.stdout)], [1, true, false], same.stdout + same.stderr);
    let beside = "";
    twin = spawn(process.execPath, [launcher, "--no-open", "--port", free], { env: copied, stdio: ["ignore", "pipe", "pipe"] });
    twin.stdout.on("data", (chunk) => (beside += chunk));
    twin.stderr.on("data", (chunk) => (beside += chunk));
    for (let i = 0; i < 200 && !LINK.test(beside) && twin.exitCode === null; i++) await new Promise((done) => setTimeout(done, 50));
    assert.equal(LINK.test(beside) && new URL(LINK.exec(beside)[0]).port, free, beside);
    await new Promise((done) => other.listen(0, "127.0.0.1", done));
    const taken = await run(["--no-open", "--port", String(other.address().port)], { ...env, ABRACADABRA_HOME: path.join(dir, "third") });
    assert.deepEqual([taken.code, /Something else answers/.test(taken.stderr), LINK.test(taken.stdout)], [1, true, false]);
  } finally {
    for (const one of [child, twin].filter((one) => one && one.exitCode === null)) {
      one.kill("SIGTERM");
      await new Promise((done) => one.once("exit", done));
    }
    other.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the real command beside an abracadabra from before: it says that one runs and has to be stopped, and offers no other port", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abra-before-")));
  const data = path.join(dir, "data");
  const config = path.join(dir, "config.json");
  fs.writeFileSync(config, JSON.stringify({ agents: [] }));
  const env = { ...withoutSettings(), HOME: dir, ABRACADABRA_HOME: data, ABRACADABRA_CONFIG: config, ABRACADABRA_KEYCHAIN: "0", ABRACADABRA_USER_HOME: dir };
  const old = await answering(fromBefore);
  try {
    const refused = async (port) => {
      const { code, stdout, stderr } = await run(["--no-open", "--port", String(port)], env);
      assert.equal(code, 1, stdout + stderr);
      assert.ok(stderr.includes(`An older version of abracadabra already runs at ${old.base}.`), stderr);
      assert.match(stderr, /Two at once would overwrite each other's chats/);
      assert.match(stderr, /[Ss]top/);
      assert.doesNotMatch(stdout + stderr, /--port|another port|Sam/);
    };
    await refused(old.port);
    assert.ok(!fs.existsSync(data), "and nothing was made");
    // After a rollback the note of the newer version still lies in the data folder, and names the port the older one
    // answers on now. Another port does not get round that, not for the launcher and not for the server itself.
    fs.mkdirSync(data);
    Running.noteRunning(data, old.port);
    const free = await freePort();
    await refused(free);
    const bare = await bareServer(env, free);
    assert.deepEqual([bare.code, bare.stderr.includes(`already runs on this data folder, at ${old.base}`)], [1, true], bare.stderr);
    assert.deepEqual(fs.readdirSync(data), ["running.json"], "nothing of the data folder was touched");
  } finally {
    await old.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("who answers: one from before is told from any other program, and from a newer one on another data folder", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-who-"));
  const who = async (answer) => {
    const one = await answering(answer);
    try {
      return await Running.whoAnswers(one.base, dir);
    } finally {
      await one.stop();
    }
  };
  try {
    assert.equal(await who(fromBefore), "before");
    assert.equal(await who((at) => (at === "/api/health" ? [200, { app: "abracadabra" }] : fromBefore(at))), "other", "a newer one, whose state is open to read");
    assert.equal(await who(() => [200, { agents: 3 }]), "other");
    assert.equal(await who(() => [200, "<title>abracadabra</title>"]), "other", "a page that only has the name");
    assert.equal(await who(() => [401, { error: "no" }]), "other");
    assert.equal(await Running.whoAnswers(`http://127.0.0.1:${await freePort()}`, dir), "", "nothing answers");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("one from before leaves no note: on its Mac the usual port is asked, and never from inside a check", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abra-usual-")));
  const old = path.join(dir, `.${OLD_CONFIG_SETTING.split("_")[0].toLowerCase()}`); // the data folder's name before the rename
  const asked = [];
  // A stand-in for the question itself: nothing on this Mac is asked anything here.
  const elsewhere = (home, port, env, says = "before") => Running.runsElsewhere(home, port, async (base) => (asked.push(base), says), { env, accountHome: dir });
  try {
    fs.mkdirSync(old);
    assert.equal(await elsewhere(old, 4800, {}), 4700);
    assert.deepEqual(asked.splice(0), ["http://127.0.0.1:4700"]);
    assert.equal(await elsewhere(old, 4800, {}, "other"), 0, "another program there is not in the way");
    asked.length = 0;
    assert.equal(await elsewhere(old, 4700, {}), 0, "its own port: whoever starts there finds out anyway");
    assert.equal(await elsewhere(path.join(dir, ".abracadabra"), 4800, {}), 0, "a data folder no older version ever used");
    assert.equal(await elsewhere(old, 4800, { [IN_CHECK]: "1" }), 0);
    assert.equal(await elsewhere(old, 4800, { NODE_TEST_CONTEXT: "child-v8" }), 0);
    assert.deepEqual(asked, [], "and none of these asked");
    assert.equal(await Running.runsElsewhere(old, 4800, async (base) => (asked.push(base), "before")), 0);
    assert.deepEqual(asked, [], "not here either, with this check's own settings");
    // With a note, the note says where to ask.
    Running.noteRunning(old, 4811);
    assert.equal(await elsewhere(old, 4800, {}, "ours"), 4811);
    assert.deepEqual(asked.splice(0), ["http://127.0.0.1:4811"]);
    // A note that came along in a copy was made for another folder.
    const copy = path.join(dir, "copy");
    fs.cpSync(old, copy, { recursive: true });
    assert.equal(await elsewhere(copy, 4800, {}, "ours"), 0);
    assert.deepEqual(asked, []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the real command: doctor on a machine with no agent programs says so, and how to start", async () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abra-doctor-")));
  try {
    // A config with one agent whose program is nowhere: nothing real on this machine is asked. A port of its own:
    // the doctor asks who answers there, and that must never be a copy of the app that is in use.
    const port = String(await freePort());
    const config = path.join(dir, "config.json");
    fs.writeFileSync(config, JSON.stringify({ name: "check", agents: [{ id: "ghost", name: "Ghost", kind: "acp", command: "no-such-program-here" }] }));
    const out = await run(["doctor"], { HOME: dir, PORT: port, ABRACADABRA_HOME: path.join(dir, "data"), ABRACADABRA_CONFIG: config });
    assert.equal(out.code, 1, "no agent is ready");
    assert.match(out.stdout, /and 1 of your own: 1 not installed/);
    assert.match(out.stdout, /No agent is ready yet/);
    assert.match(out.stdout, /Start with: npm run open/);
    assert.doesNotMatch(out.stdout, /Ghost/, "the plain report names no agent of your own");
    assert.ok(!out.stdout.includes(dir) && !out.stdout.includes("~"), "and no folder");
    assert.ok(!fs.existsSync(path.join(dir, "data")), "doctor only looks: it makes no data folder");
    const full = await run(["doctor", "--details"], { HOME: dir, PORT: port, ABRACADABRA_HOME: path.join(dir, "data"), ABRACADABRA_CONFIG: config });
    assert.match(full.stdout, /^For this Mac only/);
    assert.match(full.stdout, /Ghost +not installed/);
    fs.writeFileSync(config, "{ not json");
    const broken = await run(["doctor"], { HOME: dir, PORT: port, ABRACADABRA_HOME: path.join(dir, "data"), ABRACADABRA_CONFIG: config });
    assert.match(broken.stdout, /Config file +yes, and it cannot be read/);
    assert.ok(!(broken.stdout + broken.stderr).includes(dir));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
