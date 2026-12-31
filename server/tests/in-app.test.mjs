// How the downloaded Mac app starts its server (bin/in-app.mjs), without the window: one line says where the page is,
// and when the window lets go the server stops.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { freePort as nextFree, shellPath } from "../../bin/in-app.mjs";
import { whoRuns } from "../pass.mjs";
import { withoutSettings } from "../setup.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const listen = (port = 0) => new Promise((done) => { const s = net.createServer((socket) => socket.end("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}")).listen(port, "127.0.0.1", () => done(s)); });

/** The app's start on a stand-in home folder, with no program of this Mac in reach. */
async function begin(dir, port) {
  const env = { ...withoutSettings(process.env), HOME: dir, SHELL: "/bin/sh", PATH: "/usr/bin:/bin", PORT: String(port), ABRACADABRA_CONFIG: path.join(dir, "config.json"), ABRACADABRA_HOME: path.join(dir, "home"), ABRACADABRA_USER_HOME: dir, ABRACADABRA_APPS_DIRS: dir, ABRACADABRA_BIN_DIRS: dir, ABRACADABRA_KEYCHAIN: "0", ABRACADABRA_NO_OPEN: "1" };
  const child = spawn(process.execPath, [path.join(root, "bin/in-app.mjs")], { env, stdio: ["pipe", "pipe", "pipe"] });
  let out = "";
  const said = new Promise((done, fail) => {
    child.stdout.on("data", (chunk) => (out += chunk).includes("\n") && done(JSON.parse(out.split("\n")[0])));
    child.once("exit", () => fail(new Error(`it ended without a word: ${out}`)));
  });
  const ended = new Promise((done) => child.once("exit", done));
  return { child, said: await said, ended, out: () => out };
}
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-in-app-"));
  fs.writeFileSync(path.join(dir, "config.json"), JSON.stringify({ agents: [] }));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const answers = async (url, home) => {
  for (let turn = 0; turn < 200; turn++) {
    if ((await whoRuns(url.replace(/\/$/, ""), home)) === "ours") return true;
    await new Promise((done) => setTimeout(done, 25));
  }
  return false;
};

test("it says where the page is, serves it, and stops when the window lets go", async (t) => {
  const dir = folder(t);
  const taken = await listen(); // another program sits on the port that was wanted
  t.after(() => taken.close());
  const port = taken.address().port;
  const app = await begin(dir, port);
  t.after(() => app.child.kill("SIGKILL"));
  const home = path.join(dir, "home");
  assert.equal(app.said.pass, path.join(home, "pass"));
  assert.notEqual(Number(new URL(app.said.url).port), port, "a taken port is no reason not to open");
  assert.equal(await answers(app.said.url, home), true);

  // A second one on the same data folder shows the first, and does not take it along when it goes.
  const second = await begin(dir, port);
  assert.equal(second.said.url, app.said.url);
  second.child.stdin.end();
  await second.ended;
  assert.equal(await answers(app.said.url, home), true);

  app.child.stdin.end();
  assert.equal(await app.ended, 0);
  assert.equal(await whoRuns(app.said.url.replace(/\/$/, ""), home), "");
  assert.equal(app.out().trim().split("\n").length, 1, "what the server says goes into its log, not to the window");
  const log = path.join(home, "logs/app.log");
  assert.match(fs.readFileSync(log, "utf8"), /is running at/);
  assert.equal(fs.statSync(log).mode & 0o077, 0);
});

test("what stands in the way is said in words", async (t) => {
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, "config.json"), "not json");
  const app = await begin(dir, 47123);
  assert.match(app.said.error, /could not be read/);
  assert.equal(await app.ended, 1);
});

test("the folders of your own shell are read, whatever its profile prints", async (t) => {
  const dir = folder(t);
  const shell = path.join(dir, "shell");
  fs.writeFileSync(shell, '#!/bin/sh\necho "welcome back"\nexport PATH="/my/own/bin:/usr/bin:/bin"\neval "$2"\necho bye\n', { mode: 0o755 });
  assert.equal(await shellPath({ shell }), "/my/own/bin:/usr/bin:/bin");
  const slow = path.join(dir, "slow");
  fs.writeFileSync(slow, "#!/bin/sh\nexec sleep 30\n", { mode: 0o755 });
  assert.equal(await shellPath({ shell: slow, waitMs: 200 }), "", "a profile that hangs does not hold the app up");
});

test("the next free port", async () => {
  assert.equal(await nextFree(4700, async (port) => port === 4703), 4703);
  assert.equal(await nextFree(4700, async () => false), 0);
});
