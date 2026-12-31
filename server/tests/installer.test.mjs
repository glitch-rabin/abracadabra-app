// The installer and the uninstaller (scripts/install-rules.mjs), driven with stand-ins.
// Nothing here starts scripts/install-mac.sh, launchctl, open, ps or a build. Every step that reaches a Mac goes
// through the `mac` handed to install() and uninstall(), and the one below is made up: it keeps in memory what is
// loaded, what listens on a port and which windows are open. An unknown program is refused. Two real programs run:
// /usr/bin/plutil, only to print a file of the temporary home as JSON (it shows that macOS can read what is written),
// and a shell that prints what a line of the installer sets when it is pasted, with the install itself taken out.
// Run with: npm test
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { install, LABEL, placesOf, shellSettings, stops, uninstall } from "../../scripts/install-rules.mjs";
import { childEnv } from "../child-env.mjs";
import { KNOWN } from "../onmac.mjs";
import { OLD_CONFIG_SETTING } from "../setup.mjs";
import { noteRunning } from "../running.mjs";

const here = path.resolve(import.meta.dirname, "../..");
const OLD = OLD_CONFIG_SETTING.replace(/CONFIG$/, ""); // how a setting was called before the rename
const NODE = "/opt/made-up/bin/node";
const PATHS = "/opt/made-up/bin:/usr/bin:/bin";

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A made-up Mac: a temporary home, one copy of the code in it, nothing installed, nothing running. */
function aMac({ env = {}, swift = true, buildFails = false } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "abra-install-")));
  dirs.push(dir);
  const userHome = path.join(dir, "sam & co"); // a sign that breaks a property list when it is written as it is
  const said = [];
  const did = []; // everything that would change the Mac, in order
  const held = new Map(); // label -> { root, pid, port, home }: what launchd holds
  const ports = new Map(); // port -> { pid, home }: who listens (no home: not abracadabra. before: an older version of it)
  const all = [{ pid: 1, parent: 0, file: "/sbin/launchd" }];
  let nextPid = 500;
  const inside = (file) => assert.ok(file.startsWith(`${dir}${path.sep}`), `outside the temporary home: ${file}`);
  const mac = {
    dir, said, did, held, ports, all, userHome,
    accountHome: userHome,
    root: copy(path.join(userHome, "code")),
    node: NODE,
    cwd: userHome,
    uid: 501,
    env: { HOME: userHome, PATH: PATHS, ...env },
    say: (line) => said.push(line),
    run(program, words) {
      if (program === "/usr/bin/plutil") {
        inside(words.at(-1));
        assert.deepEqual(words.slice(0, -1), ["-convert", "json", "-o", "-", "--"], "plutil only prints");
        try {
          return { code: 0, out: execFileSync(program, words, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }) };
        } catch {
          return { code: 1, out: "" };
        }
      }
      if (program === "/bin/ps") return { code: 0, out: all.map((one) => `${String(one.pid).padStart(5)} ${String(one.parent).padStart(5)} ${one.file}`).join("\n") };
      if (program === "/usr/sbin/lsof") {
        const on = ports.get(Number(/^-iTCP:(\d+)$/.exec(words[1])[1]));
        return { code: on ? 0 : 1, out: on ? `${on.pid}\n` : "" };
      }
      if (program === "/usr/bin/xcrun") return { code: swift ? 0 : 1, out: "" };
      if (program === "/bin/zsh") return assert.deepEqual(words, ["-lic", "print -r -- $PATH"]), { code: 0, out: `Welcome\n${PATHS}\n` };
      if (program === "/bin/launchctl") {
        const [what, where, file] = words;
        const label = where.split("/")[2];
        if (what === "print") {
          const job = held.get(label);
          return job ? { code: 0, out: `${where} = {\n\tstate = running\n\n\targuments = {\n\t\t${NODE}\n\t\t${job.root}/server/index.mjs\n\t}\n\n\tpid = ${job.pid}\n}\n` } : { code: 113, out: "" };
        }
        did.push([what, ...words.slice(1)]);
        if (what === "bootout") mac.leave(label);
        else if (what === "bootstrap") mac.load(file);
        else assert.fail(`launchctl ${what}`);
        return { code: 0, out: "" };
      }
      if (program === "/usr/bin/open") return did.push(["open", ...words]), { code: 0, out: "" };
      return assert.fail(`an unknown program: ${program}`);
    },
    show(program, words) {
      assert.equal(program, "/bin/zsh");
      assert.equal(words[0], path.join(mac.root, "mac/build.sh"));
      inside(words[1]);
      did.push(["build", ...words.slice(1)]);
      if (buildFails) return 1;
      anApp(words[1], words[3]);
      return 0;
    },
    async whoRuns(address, home) {
      const on = ports.get(Number(new URL(address).port));
      return !on ? "" : on.before ? "before" : on.home && on.home === home ? "ours" : "other";
    },
    stop(pid) {
      did.push(["stop", pid]);
      all.splice(all.findIndex((one) => one.pid === pid), 1);
    },
    async wait() {},

    // What the stand-in launchd does with a login item: it starts it, and it listens unless its port is taken.
    load(file) {
      inside(file);
      const list = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", "--", file], { encoding: "utf8" }));
      const env = list.EnvironmentVariables;
      const root = list.ProgramArguments[1].replace(/\/server\/index\.mjs$/, "");
      const home = env.ABRACADABRA_HOME || env[`${OLD}HOME`] || path.join(userHome, ".abracadabra");
      const configured = path.join(home, "config.json");
      const port = Number(env.PORT || (fs.existsSync(configured) && JSON.parse(fs.readFileSync(configured, "utf8")).port) || 4700);
      const pid = (nextPid += 1);
      held.set(list.Label, { root, pid, port });
      all.push({ pid, parent: 1, file: NODE });
      if (!ports.has(port)) ports.set(port, { pid, home });
      return pid;
    },
    leave(label) {
      const job = held.get(label);
      held.delete(label);
      if (job && ports.get(job.port)?.pid === job.pid) ports.delete(job.port);
    },
  };
  return mac;
}

/** A copy of the code, as far as the installer looks at one. */
function copy(root) {
  fs.mkdirSync(path.join(root, "server"), { recursive: true });
  fs.writeFileSync(path.join(root, "server/index.mjs"), "");
  fs.writeFileSync(path.join(root, "server/pass.mjs"), "");
  return root;
}
function anApp(app, id) {
  fs.mkdirSync(path.join(app, "Contents/MacOS"), { recursive: true });
  fs.writeFileSync(path.join(app, "Contents/Info.plist"), `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string></dict></plist>`);
}
/** Another copy's login item: written by hand here, in the shape the installer had before. */
function aLoginItem(mac, label, root, env = {}) {
  const { jobs } = placesOf(mac.userHome);
  const safe = (text) => text.replaceAll("&", "&amp;");
  fs.mkdirSync(jobs, { recursive: true });
  const file = path.join(jobs, `${label}.plist`);
  fs.writeFileSync(
    file,
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>${label}</string><key>ProgramArguments</key><array><string>${NODE}</string><string>${safe(root)}/server/index.mjs</string></array><key>EnvironmentVariables</key><dict><key>PATH</key><string>/bin</string>${Object.entries(env).map(([key, value]) => `<key>${key}</key><string>${safe(value)}</string>`).join("")}</dict></dict></plist>`,
  );
  return file;
}
const read = (file) => JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", "--", file], { encoding: "utf8" }));
/** Every file and folder of the made-up home, with what is in it. */
const everything = (mac) => fs.readdirSync(mac.userHome, { recursive: true }).sort().map((name) => {
  const file = path.join(mac.userHome, name);
  return [name, fs.statSync(file).isFile() ? fs.readFileSync(file, "utf8") : ""];
});
/** Install, and see that it stopped with nothing written, closed, stopped or started. */
async function refuses(mac, ...words) {
  const before = everything(mac);
  assert.equal(await install(mac), 1);
  assert.deepEqual(mac.did, [], "nothing was closed, built, stopped or started");
  assert.deepEqual(everything(mac), before, "nothing was written");
  const said = mac.said.join("\n");
  for (const word of words) assert.ok(word instanceof RegExp ? word.test(said) : said.includes(word), `it should say ${word}:\n${said}`);
  assert.match(said, /Nothing was changed\./);
  return said;
}

/** What the line behind `words` sets for the install of `root` when it is pasted into a Terminal. */
function given(said, words, root) {
  const line = said.split("\n").find((one) => one.includes(words));
  assert.ok(line, `no line with "${words}":\n${said}`);
  const [, before, script] = /: ((?:[A-Z_]+=(?:'[^']*'|[^\s']+) )*)zsh '([^']+)'$/.exec(line) || [];
  assert.equal(script, path.join(root, "scripts/install-mac.sh"), line);
  const names = [...before.matchAll(/([A-Z_]+)=/g)].map(([, name]) => name);
  const set = execFileSync("/bin/zsh", ["-fc", `${before}/usr/bin/env`], { env: {}, encoding: "utf8" }).split("\n").map((one) => [one.slice(0, one.indexOf("=")), one.slice(one.indexOf("=") + 1)]);
  return Object.fromEntries(set.filter(([name]) => names.includes(name)));
}
const AGAIN = "Then run this again";

test("a Mac with nothing on it: the login item, the app, and the window at the end", async () => {
  const mac = aMac();
  const { plist, app, bundle } = placesOf(mac.userHome);
  const home = path.join(mac.userHome, ".abracadabra");
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  const job = read(plist); // macOS can read it, also with "&" in a path
  assert.equal(job.Label, LABEL);
  assert.deepEqual(job.ProgramArguments, [NODE, path.join(mac.root, "server/index.mjs")]);
  assert.deepEqual(job.EnvironmentVariables, { PATH: PATHS }, "the folders your own shell looks in, and nothing else");
  assert.equal(job.StandardOutPath, path.join(home, "logs/server.log"));
  assert.equal(fs.statSync(home).mode & 0o777, 0o700, "a new data folder is for you alone");
  assert.deepEqual(mac.did.map(([what]) => what), ["build", "bootstrap", "open"]);
  const [, , name, id, address, start, pass] = mac.did[0];
  assert.deepEqual([name, id, address], ["abracadabra", bundle, "http://127.0.0.1:4700/"]);
  assert.equal(start, `launchctl bootstrap gui/501 '${plist}' || launchctl kickstart gui/501/${LABEL}`);
  assert.equal(pass, path.join(home, "pass"), "the window gets the place of the pass, so it opens as its owner");
  assert.deepEqual(mac.did.at(-1), ["open", app]);
  assert.ok(fs.existsSync(path.join(app, "Contents/Info.plist")));
  assert.deepEqual(fs.readdirSync(path.dirname(app)), ["abracadabra.app"], "no leftovers beside the app");
  assert.match(mac.said.join("\n"), /abracadabra is running/);
});

test("data folder, config file and port given in the shell: login item, logs, window and check all use them", async () => {
  const mac = aMac();
  const mine = path.join(mac.userHome, "desk");
  fs.mkdirSync(mine);
  fs.writeFileSync(path.join(mac.userHome, "mine.json"), JSON.stringify({ agents: [], port: 4999 }));
  mac.env = { ...mac.env, ABRACADABRA_HOME: "desk", ABRACADABRA_CONFIG: "./mine.json", PORT: "4811" };
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  const job = read(placesOf(mac.userHome).plist);
  // A path given from this folder is written down whole: the login item starts in another one.
  assert.deepEqual(job.EnvironmentVariables, { PATH: PATHS, ABRACADABRA_HOME: mine, ABRACADABRA_CONFIG: path.join(mac.userHome, "mine.json"), PORT: "4811" });
  assert.equal(job.StandardOutPath, path.join(mine, "logs/server.log"));
  const [, , , , address, , pass] = mac.did[0];
  assert.equal(address, "http://127.0.0.1:4811/");
  assert.equal(pass, path.join(mine, "pass"));
  assert.ok(mac.ports.get(4811), "and the server it started is the one that was asked");
});

test("installed again from a plain Terminal: the data folder, the port and what you wrote in by hand stay, and it says so", async () => {
  const mac = aMac();
  const mine = path.join(mac.userHome, "desk");
  mac.env = { ...mac.env, ABRACADABRA_HOME: "desk", PORT: "4811" };
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  mac.env = { HOME: mac.userHome, PATH: PATHS }; // the update, weeks later
  mac.said.length = 0;
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  const kept = () => read(placesOf(mac.userHome).plist).EnvironmentVariables;
  assert.deepEqual(kept(), { PATH: PATHS, ABRACADABRA_HOME: mine, PORT: "4811" });
  assert.match(mac.said.join("\n"), /Kept from the login item you have: ABRACADABRA_HOME, PORT\./);
  assert.ok(!fs.existsSync(path.join(mac.userHome, ".abracadabra")), "no new, empty data folder");
  assert.ok(mac.ports.get(4811) && !mac.ports.get(4700));
  // One of before the rename, with a proxy its owner wrote in: all of it stays, under the names it has.
  fs.writeFileSync(path.join(mac.userHome, "old.json"), "{}");
  aLoginItem(mac, LABEL, mac.root, { [`${OLD}HOME`]: mine, [`${OLD}CONFIG`]: path.join(mac.userHome, "old.json"), HTTPS_PROXY: "http://proxy.example:8080" });
  mac.leave(LABEL);
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.deepEqual(kept(), { PATH: PATHS, [`${OLD}HOME`]: mine, [`${OLD}CONFIG`]: path.join(mac.userHome, "old.json"), HTTPS_PROXY: "http://proxy.example:8080" });
  // What this shell names wins, whatever it was called in the login item.
  mac.leave(LABEL);
  mac.env = { ...mac.env, ABRACADABRA_HOME: "other" };
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.equal(kept().ABRACADABRA_HOME, path.join(mac.userHome, "other"));
  assert.equal(kept()[`${OLD}HOME`], undefined);
});

test("moving to a newer copy: the lines it gives keep the data folder, the config file and the port, and tell nothing else the login item holds", async () => {
  const mac = aMac();
  const old = mac.root;
  const newer = copy(path.join(mac.userHome, "newer code"));
  const settings = { ABRACADABRA_HOME: path.join(mac.userHome, "desk"), ABRACADABRA_CONFIG: path.join(mac.userHome, "mine.json"), PORT: "4811" };
  fs.writeFileSync(settings.ABRACADABRA_CONFIG, "{}");
  mac.env = { ...mac.env, ...settings };
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  aLoginItem(mac, LABEL, old, { ...settings, HTTPS_PROXY: "http://proxy.example:8080/made-up-word" }); // written in by hand
  mac.env = { HOME: mac.userHome, PATH: PATHS };
  mac.root = newer;
  mac.said.length = mac.did.length = 0;
  const advice = await refuses(mac, `run this first: zsh '${old}/scripts/uninstall-mac.sh'`);
  assert.deepEqual(given(advice, AGAIN, newer), settings);

  mac.root = old;
  mac.said.length = 0;
  assert.equal(await uninstall(mac), 0);
  const farewell = mac.said.join("\n");
  assert.deepEqual(given(farewell, "To install it again", old), settings);
  const byHand = /run "(.*)npm run open" in/.exec(farewell)[1];
  for (const name of Object.keys(settings)) assert.ok(byHand.includes(`${name}=`), `opened by hand it is the same desk too: ${name}`);
  assert.doesNotMatch(advice + farewell, /PROXY|proxy|made-up-word/);

  // Pasted as it stands, the line puts this copy on the same chats.
  mac.root = newer;
  mac.env = { ...mac.env, ...given(advice, AGAIN, newer) };
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.deepEqual(read(placesOf(mac.userHome).plist).EnvironmentVariables, { PATH: PATHS, ...settings });
  assert.ok(!fs.existsSync(path.join(mac.userHome, ".abracadabra")), "no new, empty data folder");
  assert.ok(mac.ports.get(4811) && !mac.ports.get(4700));

  // A login item with nothing of its own needs no more words than before.
  const plain = aMac();
  assert.equal(await install(plain), 0, plain.said.join("\n"));
  plain.said.length = 0;
  assert.equal(await uninstall(plain), 0);
  assert.deepEqual(plain.said, ["Done. abracadabra no longer starts by itself. Your chats are where they were.", `To use it, run "npm run open" in ${plain.root}`]);
});

test("moving to a newer copy: a config file that lies in the older one's code folder is named, so it can come along", async () => {
  const mac = aMac();
  const old = copy(path.join(mac.userHome, "live-code"));
  const config = path.join(old, "abracadabra.config.json");
  fs.writeFileSync(config, "{}");
  aLoginItem(mac, LABEL, old);
  await refuses(mac, `copy ${config} into ${mac.root}`);
  // One that its login item names is named by the line too, wherever it lies.
  aLoginItem(mac, LABEL, old, { ABRACADABRA_CONFIG: config });
  mac.said.length = 0;
  const named = await refuses(mac, old);
  assert.ok(!named.includes(`copy ${config}`));
  assert.deepEqual(given(named, AGAIN, mac.root), { ABRACADABRA_CONFIG: config });
  // This copy has one already.
  aLoginItem(mac, LABEL, old);
  fs.writeFileSync(path.join(mac.root, "abracadabra.config.json"), "{}");
  mac.said.length = 0;
  assert.ok(!(await refuses(mac, old)).includes(config));
});

test("another copy in the way that has settings of its own: the line that goes on with them here", async () => {
  const mac = aMac();
  const theirs = { ABRACADABRA_HOME: path.join(mac.userHome, "elsewhere") };
  aLoginItem(mac, "ai.example.abracadabra-two", copy(path.join(mac.userHome, "other-code")), { ...theirs, AGENTMAIL_API_KEY: "made-up-word" });
  const said = await refuses(mac, "It uses port 4700 too.");
  assert.deepEqual(given(said, "To go on here with", mac.root), theirs);
  assert.deepEqual(given(said, AGAIN, mac.root), {});
  assert.doesNotMatch(said, /AGENTMAIL|made-up-word/);
});

test("stopped with settings named in the shell: the line to run again still names them", async () => {
  const mac = aMac({ env: { ABRACADABRA_HOME: "desk" } });
  mac.ports.set(4700, { pid: 77 });
  assert.deepEqual(given(await refuses(mac), AGAIN, mac.root), { ABRACADABRA_HOME: path.join(mac.userHome, "desk") });
});

test("the port of the login item is taken: it says whose port that is, and the line that changes it", async () => {
  const mac = aMac({ env: { ABRACADABRA_HOME: "desk", PORT: "4811" } });
  const desk = path.join(mac.userHome, "desk");
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  mac.env = { HOME: mac.userHome, PATH: PATHS };
  mac.leave(LABEL);
  mac.ports.set(4811, { pid: 77 });
  mac.said.length = mac.did.length = 0;
  const said = await refuses(mac, "Something else already answers on port 4811", "the login item you have");
  assert.ok(!said.includes("config.json"), "a port written there would not be read");
  assert.deepEqual(given(said, "another port", mac.root), { PORT: "4800" });
  mac.env.PORT = "4800"; // as the line says
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  const holds = () => read(placesOf(mac.userHome).plist).EnvironmentVariables;
  assert.deepEqual(holds(), { PATH: PATHS, ABRACADABRA_HOME: desk, PORT: "4800" });
  // With nothing in the way: the port that is kept wins over config.json, and it says so.
  delete mac.env.PORT;
  fs.writeFileSync(path.join(desk, "config.json"), JSON.stringify({ port: 4822 }));
  mac.said.length = mac.did.length = 0;
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.equal(holds().PORT, "4800");
  assert.match(mac.said.join("\n"), /wins over .*config\.json/);
  assert.deepEqual(given(mac.said.join("\n"), "wins over", mac.root), { PORT: "4900" }, "another one than it has");
  // The same for a port this shell names, with what else it names.
  const shell = aMac({ env: { ABRACADABRA_HOME: "desk", PORT: "4811" } });
  shell.ports.set(4811, { pid: 77 });
  const other = await refuses(shell, "this shell");
  assert.ok(!other.includes("config.json"));
  assert.deepEqual(given(other, "another port", shell.root), { ABRACADABRA_HOME: path.join(shell.userHome, "desk"), PORT: "4800" });
});

test("a copy started by hand on another port, on the same data folder, is found first", async () => {
  const mac = aMac();
  const home = path.join(mac.userHome, ".abracadabra");
  fs.mkdirSync(home);
  noteRunning(home, 4800);
  mac.ports.set(4800, { pid: 88, home });
  mac.all.push({ pid: 88, parent: 60, file: NODE });
  await refuses(mac, "on port 4800, started by hand", /Two at once would overwrite each other's chats/);
  // Only a note a crash left behind, or another program there by now: nothing in the way.
  mac.ports.set(4800, { pid: 89 });
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  // Our own login item answers there, and gets another port in config.json: it is replaced, not in the way.
  noteRunning(home, 4700);
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ port: 4822 }));
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.ok(mac.ports.get(4822) && !mac.ports.get(4700));
});

test("a port in your config.json is the window's port, and is not written into the login item", async () => {
  const mac = aMac();
  fs.mkdirSync(path.join(mac.userHome, ".abracadabra"));
  fs.writeFileSync(path.join(mac.userHome, ".abracadabra/config.json"), JSON.stringify({ port: 4822 }));
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.equal(mac.did[0][4], "http://127.0.0.1:4822/");
  assert.equal(read(placesOf(mac.userHome).plist).EnvironmentVariables.PORT, undefined);
});

test("the settings' older names mean the same, and the app's own name wins", () => {
  const cwd = "/somewhere";
  assert.deepEqual(shellSettings({ [`${OLD}HOME`]: "/old" }, { cwd }).job, { ABRACADABRA_HOME: "/old" });
  assert.deepEqual(shellSettings({ [`${OLD}HOME`]: "/old", ABRACADABRA_HOME: "/new" }, { cwd }).job, { ABRACADABRA_HOME: "/new" });
  // A config file named the old way keeps that name: the server reads from it that this Mac is from before the guards.
  assert.deepEqual(shellSettings({ [OLD_CONFIG_SETTING]: "/old.json" }, { cwd }).job, { [OLD_CONFIG_SETTING]: "/old.json" });
  assert.deepEqual(shellSettings({ ABRACADABRA_CONFIG: "defaults" }, { cwd }).job, { ABRACADABRA_CONFIG: "defaults" });
  assert.deepEqual(shellSettings({ ABRACADABRA_HOME: "", PORT: "" }, { cwd }), { job: {}, lost: [] }, "an empty setting says nothing");
});

test("any other setting of the shell is refused by name, and its value is neither written nor said", async () => {
  const secret = "sk-made-up-0123456789";
  for (const name of ["KIE_API_KEY", "AGENTMAIL_API_KEY", "ABRACADABRA_PARTS", `${OLD}PARTS`, "HERMES_HOME"]) {
    const said = await refuses(aMac({ env: { [name]: secret } }), name, `env -u ${name} zsh -f `);
    assert.ok(!said.includes(secret), name);
  }
  // What your own config file asks for by name.
  for (const agent of [{ apiKeyEnv: "NORTHWIND_KEY" }, { passEnv: ["NORTHWIND_KEY"] }]) {
    const mac = aMac({ env: { NORTHWIND_KEY: secret } });
    fs.mkdirSync(path.join(mac.userHome, ".abracadabra"));
    fs.writeFileSync(path.join(mac.userHome, ".abracadabra/config.json"), JSON.stringify({ agents: [{ id: "northwind", ...agent }] }));
    assert.ok(!(await refuses(mac, "NORTHWIND_KEY")).includes(secret));
  }
  // One that nobody here reads is nobody's business.
  assert.equal(await install(aMac({ env: { EDITOR: "vi", OPENAI_API_KEY: secret } })), 0);
});

test("every setting the server reads, or hands to one program, is either taken over or refused", () => {
  // Not something a person sets for the app: what every program has, and what only a check gives.
  const NOT_YOURS = new Set(["PATH", "HOME", "NODE_TEST_CONTEXT", "ZERNIO_API_KEY"]);
  const files = fs.readdirSync(path.join(here, "server"), { recursive: true }).filter((file) => file.endsWith(".mjs") && !file.startsWith("tests"));
  const missed = [];
  for (const file of files)
    for (const [, name] of fs.readFileSync(path.join(here, "server", file), "utf8").matchAll(/\bprocess\.env\.([A-Z][A-Z0-9_]+)/g)) {
      const { job, lost } = shellSettings({ [name]: "4800" }, { cwd: "/" });
      if (!NOT_YOURS.has(name) && !Object.keys(job).length && !lost.length) missed.push(`${name} (server/${file})`);
    }
  // What a child gets because of the program it is, and no other child gets (server/child-env.mjs).
  const names = [...fs.readFileSync(path.join(here, "server/child-env.mjs"), "utf8").matchAll(/"([A-Z][A-Z0-9_]+)"/g)].map(([, name]) => [name, "x"]);
  const everyone = childEnv({ from: Object.fromEntries(names) });
  for (const program of [...KNOWN.map((one) => one.key), "higgsfield"])
    for (const name of Object.keys(childEnv({ program, from: Object.fromEntries(names) })))
      if (!(name in everyone) && !shellSettings({ [name]: "x" }, { cwd: "/" }).lost.length) missed.push(`${name} (server/child-env.mjs)`);
  assert.deepEqual([...new Set(missed)], [], "name it in scripts/install-rules.mjs (KEYS or OTHERS): the login item would lose it without a word");
});

test("a port that is no port, a config file that does not read, a home that is not the account's", async () => {
  await refuses(aMac({ env: { PORT: "about 4800" } }), "PORT in this shell is not a port");
  await refuses(aMac({ env: { ABRACADABRA_CONFIG: "/nowhere/at-all.json" } }), "/nowhere/at-all.json");
  const written = aMac();
  aLoginItem(written, LABEL, written.root, { PORT: "about 4800" });
  assert.deepEqual(given(await refuses(written, "PORT in the login item you have is not a port"), "is not a port", written.root), { PORT: "4800" });
  const mac = aMac();
  mac.accountHome = path.join(mac.dir, "the-real-one");
  await refuses(mac, /HOME points at another folder/);
});

test("something else on the port: it stops before anything is changed", async () => {
  const mac = aMac();
  mac.ports.set(4700, { pid: 77 });
  mac.all.push({ pid: 77, parent: 1, file: "/usr/local/bin/some-server" });
  await refuses(mac, "Something else already answers on port 4700", '"port": 4800', path.join(mac.userHome, ".abracadabra/config.json"));
  // Something that listens and gives no answer at all counts too.
  const silent = aMac();
  silent.ports.set(4700, { pid: 77 });
  silent.whoRuns = async () => "";
  await refuses(silent, "Something else already answers on port 4700");
});

test("abracadabra started by hand on the port: it says to stop it there, and does not call it installed", async () => {
  const mac = aMac();
  mac.ports.set(4700, { pid: 88, home: path.join(mac.userHome, ".abracadabra") });
  mac.all.push({ pid: 88, parent: 60, file: NODE });
  await refuses(mac, /started by hand.*Ctrl\+C/);
});

test("an older version of it started by hand on the port: it has to be stopped, and no other port is offered", async () => {
  const mac = aMac();
  mac.ports.set(4700, { pid: 88, before: true });
  mac.all.push({ pid: 88, parent: 60, file: NODE });
  const said = await refuses(mac, "An older version of abracadabra already runs on port 4700", /Two at once would overwrite each other's chats.*Ctrl\+C/);
  assert.doesNotMatch(said, /"port"|PORT=|another port/);
});

test("running it again replaces what it made before, also when the server that runs is an older one", async () => {
  const mac = aMac();
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  const first = mac.held.get(LABEL).pid;
  // An older server does not know the question whoRuns asks. It is still the one our login item started, here as a
  // child of it (a Node that comes through a version manager).
  mac.all.push({ pid: 900, parent: first, file: NODE });
  mac.ports.set(4700, { pid: 900, before: true });
  const { app } = placesOf(mac.userHome);
  mac.all.push({ pid: 901, parent: 1, file: `${app}/Contents/MacOS/abracadabra` });
  mac.did.length = 0;
  const leave = mac.leave;
  mac.leave = (label) => (leave(label), mac.ports.delete(4700));
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.deepEqual(mac.did.map(([what]) => what), ["build", "stop", "bootout", "bootstrap", "open"], "built first, then the window, then the server");
  assert.deepEqual(mac.did.at(-1), ["open", "-g", app], "the window that was open comes back without taking the screen");
  assert.notEqual(mac.held.get(LABEL).pid, first);
});

test("only the window that runs from this app's own path is closed, never one that has the same name", async () => {
  const mac = aMac();
  const { app } = placesOf(mac.userHome);
  mac.all.push({ pid: 31, parent: 1, file: "/Applications/abracadabra.app/Contents/MacOS/abracadabra" });
  mac.all.push({ pid: 32, parent: 1, file: `${app}/Contents/MacOS/abracadabra` });
  mac.all.push({ pid: 33, parent: 1, file: `${app}-two/Contents/MacOS/abracadabra` });
  anApp(app, `${LABEL}.app`);
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.deepEqual(mac.did.filter(([what]) => what === "stop"), [["stop", 32]]);
});

test("another copy with the same port or the same data folder is found first, also while it does not run", async () => {
  const label = "ai.example.abracadabra-two";
  const both = aMac();
  const other = copy(path.join(both.userHome, "other-code"));
  aLoginItem(both, label, other);
  await refuses(both, label, other, "It uses port 4700 and the data folder", `zsh '${other}/scripts/uninstall-mac.sh'`);

  const port = aMac();
  aLoginItem(port, label, copy(path.join(port.userHome, "other-code")), { [`${OLD}HOME`]: path.join(port.userHome, "elsewhere") });
  await refuses(port, "It uses port 4700 too.");

  const data = aMac({ env: { PORT: "4811" } });
  aLoginItem(data, label, copy(path.join(data.userHome, "other-code")));
  await refuses(data, "It uses the data folder");

  // Its config file does not read: that is no reason to go on.
  const unread = aMac();
  const theirs = copy(path.join(unread.userHome, "other-code"));
  fs.writeFileSync(path.join(theirs, "abracadabra.config.json"), "{ not json");
  aLoginItem(unread, label, theirs);
  await refuses(unread, "Its settings could not be read");
});

test("another copy with a port, a data folder and an app of its own is left alone and does not stand in the way", async () => {
  const mac = aMac();
  const file = aLoginItem(mac, "ai.example.abracadabra-two", copy(path.join(mac.userHome, "other-code")), { PORT: "4999", ABRACADABRA_HOME: path.join(mac.userHome, "elsewhere") });
  const before = fs.readFileSync(file, "utf8");
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.ok(mac.did.every((one) => !JSON.stringify(one).includes("abracadabra-two")));
});

test("an app of another install in the same place is not replaced", async () => {
  const mac = aMac();
  anApp(placesOf(mac.userHome).app, "ai.example.abracadabra-two.app");
  await refuses(mac, "ai.example.abracadabra-two.app", "was not made by this install");
});

test("a login item with our own label that starts another folder is not taken over", async () => {
  const mac = aMac();
  const other = copy(path.join(mac.userHome, "live-code"));
  mac.load(aLoginItem(mac, LABEL, other));
  await refuses(mac, `belongs to another copy of abracadabra, in ${other}`, `zsh '${other}/scripts/uninstall-mac.sh'`);
  // macOS may hold one whose file is gone or changed since.
  fs.rmSync(placesOf(mac.userHome).plist);
  mac.said.length = 0;
  await refuses(mac, other);
});

test("a login item left behind by a folder that is gone is replaced", async () => {
  const mac = aMac();
  aLoginItem(mac, LABEL, path.join(mac.userHome, "moved-away"));
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.equal(read(placesOf(mac.userHome).plist).ProgramArguments[1], path.join(mac.root, "server/index.mjs"));
});

test("a login item left behind that names a config file which is gone too: the file is left out, and it says so", async () => {
  for (const name of ["ABRACADABRA_CONFIG", OLD_CONFIG_SETTING]) {
    const mac = aMac();
    const gone = path.join(mac.userHome, "moved-away");
    const desk = path.join(mac.userHome, "desk");
    aLoginItem(mac, LABEL, gone, { [name]: path.join(gone, "mine.json"), ABRACADABRA_HOME: desk });
    assert.equal(await install(mac), 0, mac.said.join("\n"));
    assert.deepEqual(read(placesOf(mac.userHome).plist).EnvironmentVariables, { PATH: PATHS, ABRACADABRA_HOME: desk }, "the rest of it stays");
    const said = mac.said.join("\n");
    assert.ok(said.includes(`The login item you have names a config file that is not there any more: ${gone}/mine.json.`), said);
    assert.match(said, new RegExp(`left out[\\s\\S]*${name}=`), "and how to name it again");
  }
  // The word in place of a file is no file that could be gone.
  const mac = aMac();
  aLoginItem(mac, LABEL, mac.root, { ABRACADABRA_CONFIG: "defaults" });
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.equal(read(placesOf(mac.userHome).plist).EnvironmentVariables.ABRACADABRA_CONFIG, "defaults");
});

test("a login item with our label that is something else, or does not read, is not written over", async () => {
  const mac = aMac();
  fs.mkdirSync(placesOf(mac.userHome).jobs, { recursive: true });
  fs.writeFileSync(placesOf(mac.userHome).plist, "not a property list");
  await refuses(mac, "does not start abracadabra, or cannot be read");
});

test("after the start something else answers: that is a failure, not a success", async () => {
  const mac = aMac();
  mac.load = (file) => {
    // The server fails to start, and in that moment another program takes the port.
    mac.held.set(LABEL, { root: mac.root, pid: 700, port: 4700 });
    mac.ports.set(4700, { pid: 701 });
    assert.ok(file);
  };
  assert.equal(await install(mac), 1);
  const said = mac.said.join("\n");
  assert.match(said, /Something else answers on port 4700/);
  assert.doesNotMatch(said, /is running/);
  assert.ok(!mac.did.some(([what]) => what === "open"));
});

test("it does not come up: no success, no private log text and no broken login item", async () => {
  const mac = aMac();
  mac.load = () => fs.writeFileSync(path.join(mac.userHome, ".abracadabra/logs/server.log"), "one\nthe reason it stopped\n");
  assert.equal(await install(mac), 1);
  assert.match(mac.said.join("\n"), /did not come up/);
  assert.doesNotMatch(mac.said.join("\n"), /the reason it stopped/);
  assert.ok(!fs.existsSync(placesOf(mac.userHome).plist));
});

for (const failure of ["bootstrap", "identity"]) test("a failed " + failure + " restores the old window, login item and running job", async () => {
  const mac = aMac();
  assert.equal(await install(mac), 0);
  const { plist, app } = placesOf(mac.userHome);
  const before = fs.readFileSync(plist, "utf8");
  const marker = path.join(app, "Contents/mark");
  fs.writeFileSync(marker, "working");
  mac.env.PORT = "4800";
  const { run, whoRuns } = mac;
  mac.run = (command, args) => {
    if (failure === "bootstrap" && args[0] === "bootstrap" && fs.readFileSync(plist, "utf8") !== before) return { code: 1, out: "" };
    return run(command, args);
  };
  mac.whoRuns = (address, home) => failure === "identity" && mac.held.get(LABEL)?.port === 4800 ? "other" : whoRuns(address, home);
  assert.equal(await install(mac), 1);
  assert.equal(fs.readFileSync(plist, "utf8"), before);
  assert.equal(fs.readFileSync(marker, "utf8"), "working");
  assert.equal(mac.held.get(LABEL)?.port, 4700);
  assert.deepEqual(fs.readdirSync(path.dirname(app)), ["abracadabra.app"]);
});

test("a Mac without Xcode: no app, the login item works, and it says how to open the page", async () => {
  const mac = aMac({ swift: false });
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  assert.deepEqual(mac.did.map(([what]) => what), ["bootstrap"]);
  assert.match(mac.said.join("\n"), /npm run open/);
  assert.ok(!fs.existsSync(placesOf(mac.userHome).app));
});

test("the app cannot be built: the one you have and the login item stay as they are", async () => {
  const mac = aMac();
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  const { plist, app } = placesOf(mac.userHome);
  const before = [fs.readFileSync(plist, "utf8"), mac.held.get(LABEL).pid];
  fs.writeFileSync(path.join(app, "Contents/mark"), "the one you have");
  mac.did.length = 0;
  mac.show = () => 1;
  assert.equal(await install(mac), 1);
  assert.deepEqual([fs.readFileSync(plist, "utf8"), mac.held.get(LABEL).pid], before);
  assert.equal(fs.readFileSync(path.join(app, "Contents/mark"), "utf8"), "the one you have");
  assert.deepEqual(fs.readdirSync(path.dirname(app)), ["abracadabra.app"]);
  assert.deepEqual(mac.did, []);
});

test("undo: the login item and the app of this install go to the Trash, the data folder stays", async () => {
  const mac = aMac();
  assert.equal(await install(mac), 0, mac.said.join("\n"));
  const { plist, app, trash } = placesOf(mac.userHome);
  mac.all.push({ pid: 41, parent: 1, file: `${app}/Contents/MacOS/abracadabra` }, { pid: 42, parent: 1, file: "/Applications/abracadabra.app/Contents/MacOS/abracadabra" });
  mac.did.length = 0;
  assert.equal(await uninstall(mac), 0);
  assert.deepEqual(mac.did, [["stop", 41], ["bootout", `gui/501/${LABEL}`]]);
  assert.ok(!fs.existsSync(plist) && !fs.existsSync(app));
  assert.deepEqual(fs.readdirSync(trash).map((name) => name.replace(/\.\d+$/, "")).sort(), ["abracadabra.app", `${LABEL}.plist`].sort());
  assert.ok(fs.existsSync(path.join(mac.userHome, ".abracadabra")));
  mac.did.length = 0;
  assert.equal(await uninstall(mac), 0, "a second time there is nothing to take away");
  assert.deepEqual(mac.did, []);
});

test("undo leaves another copy alone: its login item, its app and its open window", async () => {
  const mac = aMac();
  const { app } = placesOf(mac.userHome);
  const other = copy(path.join(mac.userHome, "live-code"));
  mac.load(aLoginItem(mac, LABEL, other));
  anApp(app, `${LABEL}.app`); // the same id as ours would have: the two copies share the label
  mac.all.push({ pid: 41, parent: 1, file: `${app}/Contents/MacOS/abracadabra` });
  const before = everything(mac);
  assert.equal(await uninstall(mac), 1);
  assert.deepEqual(mac.did, []);
  assert.deepEqual(everything(mac), before);
  assert.match(mac.said.join("\n"), /left alone/);
  assert.ok(mac.said.join("\n").includes(other));

  const app2 = aMac();
  anApp(placesOf(app2.userHome).app, "ai.example.abracadabra-two.app");
  assert.equal(await uninstall(app2), 0);
  assert.ok(fs.existsSync(placesOf(app2.userHome).app));
  assert.match(app2.said.join("\n"), /ai\.example\.abracadabra-two\.app.*left alone/);
});

test("the rules alone: nothing in the way gives nothing to say", () => {
  const clear = { root: "/code", home: "/home/.abracadabra", port: 4700, ...placesOf("/home"), configFile: "/home/.abracadabra/config.json" };
  assert.deepEqual(stops(clear), []);
  assert.deepEqual(stops({ ...clear, own: [{ root: "/code", there: true }], appId: `${LABEL}.app`, runs: "other", busy: true, mine: true }), []);
  assert.equal(stops({ ...clear, runs: "other", busy: true }).length, 1);
});

test("the two scripts only find Node and hand over: they change nothing by themselves", () => {
  for (const [name, what] of [["install-mac.sh", "install"], ["uninstall-mac.sh", "uninstall"]]) {
    const file = path.join(here, "scripts", name);
    execFileSync("/bin/zsh", ["-n", file]); // reads it, runs nothing
    const code = fs.readFileSync(file, "utf8").split("\n").filter((line) => !line.startsWith("#")).join("\n");
    assert.doesNotMatch(code, /pkill|killall|launchctl|osascript|\bopen\b|\brm\b|\bmv\b|>\s*"/, `${name} does more than hand over`);
    assert.match(code, new RegExp(`exec "\\$NODE" "\\$HERE/scripts/install-rules\\.mjs" ${what} "\\$NODE"\\s*$`));
  }
  assert.doesNotMatch(fs.readFileSync(path.join(here, "scripts/install-rules.mjs"), "utf8"), /"(\/usr\/bin\/)?(pkill|killall)"/, "a program is never closed by its bare name");
});
