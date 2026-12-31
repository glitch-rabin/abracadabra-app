// What scripts/install-mac.sh and scripts/uninstall-mac.sh do. The two scripts only find Node and start this.
//
// Installing makes a login item (macOS starts the server when you log in) and a small Mac app with one window.
// It looks first: the port, the data folder, what is installed already, what this shell says. Nothing is written,
// closed or stopped until all of it fits. When something does not, it says what it found and what you can do.
//
// The rules (shellSettings, planFor, jobText, stops) are plain functions. The steps (install, uninstall) get
// everything that reaches the Mac handed to them as `mac`: running a program, closing one, asking who answers on a
// port. So server/tests/installer.test.mjs drives them with stand-ins and a temporary home, and no check can reach
// the real launchctl or open. The real ones are made in the last lines, only when this file itself is started.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { passFile } from "../server/pass.mjs";
import { runsElsewhere, whoAnswers } from "../server/running.mjs";
import { aliasEnv, makeHome, OLD_CONFIG_SETTING, resolveSetup } from "../server/setup.mjs";
import { writeWhole } from "../server/write.mjs";

export const LABEL = "ai.abracadabr";
const ENTRY = "server/index.mjs"; // what a login item of this app starts, inside its code folder

/** Where an install puts its two things, and the id its app carries. */
export const placesOf = (userHome, label = LABEL) => ({
  jobs: path.join(userHome, "Library/LaunchAgents"),
  plist: path.join(userHome, "Library/LaunchAgents", `${label}.plist`),
  app: path.join(userHome, "Applications/abracadabra.app"),
  bundle: `${label}.app`,
  trash: path.join(userHome, ".Trash"),
});

/** A path as one word on a command line, whatever is in it. */
export const quoted = (file) => (/^[\w@%+=:,./-]+$/.test(file) ? file : `'${file.replaceAll("'", "'\\''")}'`);

const real = (file) => {
  try {
    return fs.realpathSync.native(file);
  } catch {
    return path.resolve(file);
  }
};

// ---------------------------------------------------------------- the rules

const NOW = "ABRACADABRA_";
const BEFORE = OLD_CONFIG_SETTING.replace(/CONFIG$/, ""); // how the same settings were called before the rename
const KEYS = ["KIE_API_KEY", "AGENTMAIL_API_KEY"]; // keys the server takes from its environment
// And settings of other programs, which it reads or hands on: where they keep their own things, when that was moved.
const OTHERS = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "HERMES_HOME", "HERMES_MANAGED_DIR", "HIGGSFIELD_WORKSPACE_ID"];

/**
 * What this shell says that the server would read. A login item does not see your shell, so:
 * - the data folder, the config file and the port go into the login item (`job`). They are not secret, and the
 *   server, its logs and the window then all use the same ones;
 * - anything else would work today and be gone at the next login (`lost`, by name only). It is refused, not written
 *   down: it could be a key.
 * `asked`: names your config file asks for (an agent's "apiKeyEnv" and "passEnv").
 */
export function shellSettings(env, { cwd, asked = [] }) {
  const job = {};
  const lost = [];
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue; // an empty setting says nothing, here as in the server
    const setting = name.startsWith(NOW) ? name.slice(NOW.length) : name.startsWith(BEFORE) ? name.slice(BEFORE.length) : "";
    const old = Boolean(setting) && !name.startsWith(NOW);
    if (name === "PORT") job.PORT = value;
    else if (setting === "HOME" || setting === "CONFIG") {
      if (old && env[NOW + setting]) continue; // the app's own name wins
      // A config file named the old way stays named so: the server tells from it that this Mac is from before the
      // guards (server/setup.mjs). A path counts from this folder now, and from another one in the login item.
      job[setting === "CONFIG" ? name : NOW + setting] = setting === "CONFIG" && value === "defaults" ? value : path.resolve(cwd, value);
    } else if (setting || KEYS.includes(name) || OTHERS.includes(name) || asked.includes(name)) lost.push(name);
  }
  return { job, lost };
}

/**
 * What a login item of ours holds besides the PATH: the data folder, the config file and the port it was installed
 * with, and whatever its owner wrote in by hand. Installing again keeps all of it, or an update from a plain Terminal
 * would open the app on another, empty data folder. What this shell names wins, under its old name and its new one.
 */
export function keptFrom(own, job) {
  const plain = (name) => (name.startsWith(BEFORE) ? NOW + name.slice(BEFORE.length) : name);
  const named = new Set(Object.keys(job).map(plain));
  return Object.fromEntries(Object.entries(own || {}).filter(([name, value]) => name !== "PATH" && typeof value === "string" && !named.has(plain(name))));
}

/**
 * The data folder, the config file and the port in `settings`, as words in front of a command: it then goes on with the
 * same ones. Nothing else a login item holds gets into such a line: its value could be a key.
 */
const inFront = (settings, cwd) => Object.entries(shellSettings(settings || {}, { cwd }).job).map(([name, value]) => `${name}=${quoted(value)} `).join("");
/** The line that installs the copy in `root` with those settings. */
const installLine = (root, settings) => `${inFront(settings, root)}zsh ${quoted(path.join(root, "scripts/install-mac.sh"))}`;
const otherPort = (port) => String(port === 4800 ? 4900 : 4800);

/**
 * The data folder and the port as the server itself will work them out from the login item, and nothing else.
 * `own`: what the login item that is there now holds (see keptFrom).
 * `gone`: the config file it names, when that is not there any more (its code folder was deleted, say): { name: file }.
 * Nobody can put that right by installing again, so the name is left out, and said.
 */
export function planFor({ env, cwd, root, userHome, own = {} }) {
  const said = shellSettings(env, { cwd }).job;
  const kept = keptFrom(own, said);
  const gone = {};
  for (const name of [`${NOW}CONFIG`, OLD_CONFIG_SETTING])
    if (kept[name] && kept[name] !== "defaults" && !fs.statSync(path.resolve(root, kept[name]), { throwIfNoEntry: false })) {
      gone[name] = kept[name];
      delete kept[name];
    }
  const job = { ...kept, ...said };
  const setup = resolveSetup({ root, env: job, userHome });
  const asked = (setup.config.agents || []).flatMap((agent) => [agent?.apiKeyEnv, ...(Array.isArray(agent?.passEnv) ? agent.passEnv : [])]);
  const { lost } = shellSettings(env, { cwd, asked });
  const portFrom = said.PORT ? "this shell" : kept.PORT ? "the login item you have" : ""; // "": the config file, or nobody
  return { job, said, kept, gone, lost, home: setup.home, port: Number(job.PORT || setup.config.port || 4700), portFrom, configFile: setup.configFrom || path.join(setup.home, "config.json") };
}

const xml = (text) => String(text).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** The login item. `job`: what goes into its environment besides the PATH. */
export function jobText({ label, node, root, searchPath, job, log }) {
  const line = (name, value) => `    <key>${xml(name)}</key><string>${xml(value)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${xml(label)}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(node)}</string><string>${xml(path.join(root, ENTRY))}</string></array>
  <key>WorkingDirectory</key><string>${xml(root)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${[line("PATH", searchPath), ...Object.entries(job).map(([name, value]) => line(name, value))].join("\n")}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(log)}</string>
  <key>StandardErrorPath</key><string>${xml(log)}</string>
</dict>
</plist>
`;
}

/** Our label's login item, when it starts a copy of the app in another folder that is still there. */
const otherOwner = (own, root) => own.find((job) => job.root && job.root !== root && job.there);

/**
 * What stands in the way of installing, each as sentences that say what was found and what you can do. Empty: go on.
 * `own`: the login item with this install's label, as its file says it and as macOS holds it: { root, there }.
 *   `there`: is there still a server in that folder? `env`: what the file sets. `config`: a config file in that folder.
 * `others`: login items of other copies: { label, root, there, env, home, port } (no home and port: they could not be read).
 * `appId`: the id of the app that is in the place of ours. null: none is there.
 * `portFrom`: what names our port (planFor). `said`: what the shell names.
 * `runs`: who answers on the port (server/running.mjs, whoAnswers). `busy`: does any program of yours listen there?
 * `mine`: is what listens there started by this install's own login item?
 * `second`: the port of a server that runs on the same data folder by hand, on another port than ours. 0: none.
 */
export function stops({ label = LABEL, root, home, port, app, bundle, plist, portFrom = "", said = {}, configFile, own = [], others = [], appId = null, runs = "", busy = false, mine = false, second = 0 }) {
  const out = [];
  const undo = (folder) => `zsh ${quoted(path.join(folder, "scripts/uninstall-mac.sh"))}`;
  // A config file in the code folder is no setting that a line could name: it would be gone with that folder.
  const comesAlong = ({ config }) => (config && !fs.existsSync(path.join(root, path.basename(config))) ? [`Its config file lies in its code folder. To keep it, copy ${config} into ${root}`] : []);
  const elsewhere = otherOwner(own, root);
  if (elsewhere) out.push(`The login item ${label} belongs to another copy of abracadabra, in ${elsewhere.root}. To move to this copy, run this first: ${undo(elsewhere.root)}`, ...comesAlong(elsewhere));
  else if (own.some((job) => !job.root)) out.push(`The login item ${label} does not start abracadabra, or cannot be read. Look at ${plist}. If you do not need it, move it to the Trash.`);

  let shared = false;
  for (const other of others) {
    if (!other.there) continue; // its folder is gone, so it starts nothing
    const same = [other.port === port && `port ${port}`, other.home && real(other.home) === real(home) && `the data folder ${home}`].filter(Boolean);
    const unread = other.port === undefined;
    if (!same.length && !unread) continue;
    shared = true;
    out.push(`Another copy of abracadabra starts by itself here: the login item ${other.label}, in ${other.root}. ${unread ? "Its settings could not be read, so it may use the same port and data folder." : `It uses ${same.join(" and ")} too.`} Keep one of the two. To take that one away: ${undo(other.root)}`);
    if (inFront(other.env, other.root)) out.push(`To go on here with the data folder, config file and port of that one, take it away and run this: ${installLine(root, shellSettings(other.env, { cwd: other.root }).job)}`);
    out.push(...comesAlong(other));
  }
  if (appId !== null && appId !== bundle) out.push(`The app at ${app} was not made by this install (its id is ${appId || "missing"}). It is left as it is. Uninstall the copy it belongs to, or move it somewhere else.`);

  if (second && !shared && !elsewhere) out.push(`abracadabra already runs on this data folder (${home}), on port ${second}, started by hand. Two at once would overwrite each other's chats. Stop it there (Ctrl+C in its Terminal window).`);
  if (!mine && !shared && !elsewhere) {
    if (runs === "ours") out.push(`abracadabra already runs on port ${port}, started by hand. Stop it there (Ctrl+C in its Terminal window).`);
    else if (runs === "before") out.push(`An older version of abracadabra already runs on port ${port}. Two at once would overwrite each other's chats. Stop it first (Ctrl+C in its Terminal window).`);
    // A port that the shell or the login item names wins over the config file: there only the same name helps.
    else if ((runs || busy) && portFrom) out.push(`Something else already answers on port ${port}, the port that ${portFrom} names. Stop it, or give abracadabra another port: ${installLine(root, { ...said, PORT: otherPort(port) })}`);
    else if (runs || busy) out.push(`Something else already answers on port ${port}. Stop it, or give abracadabra another port: put "port": ${otherPort(port)} in ${configFile}.`);
  }
  return out;
}

// ---------------------------------------------------------------- what is on this Mac

/** A property list as an object, or null. */
function readList(mac, file) {
  if (!fs.existsSync(file)) return null;
  const { code, out } = mac.run("/usr/bin/plutil", ["-convert", "json", "-o", "-", "--", file]);
  try {
    return code === 0 ? JSON.parse(out) : null;
  } catch {
    return null;
  }
}

/** The code folder a login item starts, from the words it runs. "" when it does not start a server of this app. */
function folderOf(words) {
  const entry = (Array.isArray(words) ? words : []).find((word) => typeof word === "string" && word.endsWith(`/${ENTRY}`));
  const root = entry ? real(entry.slice(0, -ENTRY.length - 1)) : "";
  return { root, there: Boolean(root) && fs.existsSync(path.join(root, ENTRY)) };
}

/** A login item's file: { label, root, there, env }, or null when there is no such file. */
function readJob(mac, file) {
  if (!fs.existsSync(file)) return null;
  const list = readList(mac, file) || {};
  return { label: list.Label || path.basename(file, ".plist"), ...folderOf(list.ProgramArguments), env: list.EnvironmentVariables || {} };
}

const domain = (mac) => `gui/${mac.uid}`;

/** What macOS holds under a label at this moment: { root, there, pid }, or null when nothing is loaded. */
function loaded(mac, label = LABEL) {
  const { code, out } = mac.run("/bin/launchctl", ["print", `${domain(mac)}/${label}`]);
  if (code === 113) return null; // launchctl could not find the service
  if (code !== 0) throw new Error("Could not check the login item.");
  return { ...folderOf(out.split("\n").map((line) => line.trim())), pid: Number(/^\s*pid = (\d+)/m.exec(out)?.[1] || 0) };
}

/** The data folder and the port another copy's login item uses, and the config file it finds in its own code folder. */
function setupOf(mac, { root, env }) {
  try {
    const theirs = aliasEnv({ ...env });
    const setup = resolveSetup({ root, env: theirs, userHome: mac.userHome });
    const named = theirs[`${NOW}CONFIG`] || theirs[OLD_CONFIG_SETTING];
    return { home: setup.home, port: Number(theirs.PORT || setup.config.port || 4700), config: !named && path.dirname(setup.configFrom) === root ? setup.configFrom : "" };
  } catch {
    return {}; // its config file does not read: said as such
  }
}

/** Our login item, as its file says it and as macOS holds it. (What macOS prints is made for reading, so where it
 * does not say what is started, the file is believed.) */
function ownJobs(mac, plist, now) {
  const file = readJob(mac, plist);
  return [file, now?.root || !file ? now : null].filter(Boolean);
}

/** Every program of yours that runs: { pid, parent, file }. */
function programs(mac) {
  return mac
    .run("/bin/ps", ["-axww", "-o", "pid=,ppid=,comm="])
    .out.split("\n")
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line))
    .filter(Boolean)
    .map(([, pid, parent, file]) => ({ pid: Number(pid), parent: Number(parent), file }));
}

/** The open windows of the app at this very path. A program that only has the same name is another one's. */
const windowsOf = (mac, app) => programs(mac).filter((one) => one.file.startsWith(`${app}/Contents/MacOS/`) || one.file.startsWith(`${real(app)}/Contents/MacOS/`));

/** Was `pid` started by `top`? (A Node that comes through a version manager can be a child of what launchd started.) */
function startedBy(all, pid, top) {
  const parents = new Map(all.map((one) => [one.pid, one.parent]));
  for (let at = pid, steps = 0; at > 1 && steps < 20; at = parents.get(at) || 0, steps += 1) if (at === top) return true;
  return false;
}

const appIdOf = (mac, app) => (fs.existsSync(app) ? String(readList(mac, path.join(app, "Contents/Info.plist"))?.CFBundleIdentifier || "") : null);

/** Other copies of this app that start at login, with the data folder and port each one uses. */
function otherCopies(mac, places) {
  let files = [];
  try {
    files = fs.readdirSync(places.jobs).filter((name) => name.endsWith(".plist")).map((name) => path.join(places.jobs, name));
  } catch {
    // no login items at all
  }
  return files
    .filter((file) => file !== places.plist)
    .map((file) => readJob(mac, file))
    .filter((job) => job.root && (/abracadabr/i.test(job.label) || fs.existsSync(path.join(job.root, "server/pass.mjs"))))
    .map((job) => ({ ...job, ...setupOf(mac, job) }));
}

async function whatIsHere(mac, plan, places) {
  const { run, root } = mac;
  const listensOn = (port) => run("/usr/sbin/lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"]).out.split("\n").map(Number).filter(Boolean);
  const listening = listensOn(plan.port);
  const now = loaded(mac);
  const all = programs(mac);
  const own = ownJobs(mac, places.plist, now);
  const startedByUs = (pids) => Boolean(now?.pid) && own.every((job) => job.root === real(root)) && pids.length > 0 && pids.every((pid) => startedBy(all, pid, now.pid));
  // The one our own login item runs is stopped below, also when it is to answer on another port from now on.
  const second = await runsElsewhere(plan.home, plan.port, mac.whoRuns);
  return {
    root: real(root),
    home: plan.home,
    port: plan.port,
    portFrom: plan.portFrom,
    said: plan.said,
    configFile: plan.configFile,
    ...places,
    own: own.map((job) => (job.env && job.root ? { ...job, config: setupOf(mac, job).config } : job)),
    others: otherCopies(mac, places),
    appId: appIdOf(mac, places.app),
    runs: await mac.whoRuns(`http://127.0.0.1:${plan.port}`, plan.home),
    busy: listening.length > 0,
    mine: startedByUs(listening),
    second: second && !startedByUs(listensOn(second)) ? second : 0,
  };
}

// ---------------------------------------------------------------- the steps

/** Close windows of the app and wait until they are gone, so the next one that opens is the new one. */
async function close(mac, app) {
  for (const one of windowsOf(mac, app)) mac.stop(one.pid);
  for (let tries = 0; tries < 20 && windowsOf(mac, app).length; tries += 1) await mac.wait(250);
}

/** Take the login item out and wait until macOS has let go of it: loading it again too early fails. */
async function unload(mac) {
  mac.run("/bin/launchctl", ["bootout", `${domain(mac)}/${LABEL}`]);
  for (let tries = 0; tries < 40 && loaded(mac); tries += 1) await mac.wait(250);
  if (loaded(mac)) throw new Error("macOS did not release the login item.");
}

/**
 * Install. Gives back 0 when abracadabra runs, 1 when it does not (it said why). `mac`: { root, node, env, cwd, uid,
 * userHome, accountHome, say, run(program, words) -> { code, out }, show(program, words) -> code (its words go
 * straight to the screen), whoRuns(address, home) (server/running.mjs, whoAnswers), stop(pid), wait(ms) }.
 */
export async function install(mac) {
  const { say, root, userHome } = mac;
  const no = (...lines) => {
    for (const line of lines) say(line);
    say("Nothing was changed.");
    return 1;
  };

  // 1. What this shell says.
  if (real(userHome) !== real(mac.accountHome)) return no("HOME points at another folder in this shell. macOS starts abracadabra with your own home folder, so the two would not match. Run this again in a plain Terminal window.");
  let plan;
  try {
    plan = planFor({ env: mac.env, cwd: mac.cwd, root, userHome, own: readJob(mac, placesOf(userHome).plist)?.env });
  } catch (err) {
    return no(String(err?.message || err));
  }
  if (!Number.isInteger(plan.port) || plan.port < 1 || plan.port > 65535) return no(`${plan.portFrom ? `PORT in ${plan.portFrom}` : `"port" in ${plan.configFile}`} is not a port. Give a number from 1 to 65535${plan.portFrom ? `, like this: ${installLine(root, { ...plan.said, PORT: "4800" })}` : "."}`);
  if (plan.lost.length)
    return no(
      `This shell sets ${plan.lost.join(", ")}. abracadabra starts by itself at your next login and would not see that.`,
      `Run it again without: env ${plan.lost.map((name) => `-u ${name}`).join(" ")} ${inFront(plan.said, root)}zsh -f ${quoted(path.join(root, "scripts/install-mac.sh"))}`,
      "A key goes on its card in the app, which keeps it in your Keychain.",
    );

  // 2. What is on this Mac.
  const places = placesOf(userHome);
  const { app, plist, bundle } = places;
  const found = await whatIsHere(mac, plan, places);
  const inTheWay = stops(found);
  if (inTheWay.length) {
    // The login item of the other copy goes with that copy. What it holds is in no other place, so the line says it.
    const settings = otherOwner(found.own, found.root) ? plan.job : plan.said;
    return no(...inTheWay, `Then run this again${inFront(settings, root) ? ", with the same data folder, config file and port" : ""}: ${installLine(root, settings)}`);
  }

  // 3. From here on things are made. A new data folder is for you alone (server/setup.mjs); yours is left as it is.
  const { home, port, job } = plan;
  const log = path.join(home, "logs/server.log");
  makeHome(home);
  for (const dir of [path.dirname(log), places.jobs, path.dirname(app)]) fs.mkdirSync(dir, { recursive: true });
  const load = [domain(mac), plist];
  const words = (names) => Object.keys(names).join(", ");
  if (words(plan.said)) say(`Taken over from this shell, into the login item: ${words(plan.said)}.`);
  if (words(plan.kept)) say(`Kept from the login item you have: ${words(plan.kept)}.`);
  if (plan.kept.PORT) say(`Its port wins over one in config.json. To change it: ${installLine(root, { PORT: otherPort(plan.port) })}`);
  for (const [name, file] of Object.entries(plan.gone)) say(`The login item you have names a config file that is not there any more: ${file}. It is left out. If you have that file somewhere else, name it: ${name}=ITS_PLACE ${installLine(root, {})}`);

  // The app is built beside its place first: when that fails, the one you have is still whole.
  let built = "";
  const stage = fs.mkdtempSync(path.join(path.dirname(app), ".abracadabra-"));
  const beforeApp = path.join(stage, "before.app");
  const beforeJob = path.join(stage, "before.plist");
  const bootstrap = async () => {
    for (let tries = 0; tries < 6; tries += 1) {
      if (mac.run("/bin/launchctl", ["bootstrap", ...load]).code === 0) return true;
      await mac.wait(1000);
    }
    return false;
  };
  let wasOpen = false, wasLoaded = false, putApp = false, putJob = false, keepStage = false;
  try {
    if (mac.run("/usr/bin/xcrun", ["--find", "swiftc"]).code === 0) {
      built = path.join(stage, "abracadabra.app");
      // If the page is not there when the app opens, the app runs this.
      const start = `launchctl bootstrap ${load.map(quoted).join(" ")} || launchctl kickstart ${domain(mac)}/${LABEL}`;
      const code = mac.show("/bin/zsh", [path.join(root, "mac/build.sh"), built, "abracadabra", bundle, `http://127.0.0.1:${port}/`, start, passFile(home)]);
      if (code !== 0 || !fs.existsSync(built)) {
        say("The app could not be built: the lines above say why. The login item and the app you have were not touched.");
        return 1;
      }
    }

    // The login item: macOS starts the server when you log in, and starts it again if it stops. It gets the folders
    // your own shell looks in, so the agent programs (claude, codex, grok) are found.
    const searchPath = mac.run("/bin/zsh", ["-lic", "print -r -- $PATH"]).out.trim().split("\n").at(-1) || mac.env.PATH || "";
    const next = jobText({ label: LABEL, node: mac.node, root, searchPath, job, log });
    wasLoaded = Boolean(loaded(mac));
    if (wasLoaded && !fs.existsSync(plist)) return no("The running login item has no file to restore. Resolve that before installing.");
    wasOpen = windowsOf(mac, app).length > 0;
    if (built && wasOpen) {
      await close(mac, app);
      if (windowsOf(mac, app).length) return no("The old app is still open. Quit it first.");
    }
    // Keep the old pair intact until the replacement actually answers. Keeping the plist
    // out of LaunchAgents also stops an open window from loading it during the swap.
    if (fs.existsSync(plist)) fs.renameSync(plist, beforeJob);
    if (wasLoaded) await unload(mac);
    if (built) {
      if (fs.existsSync(app)) fs.renameSync(app, beforeApp);
      fs.renameSync(built, app);
      putApp = true;
    }
    writeWhole(plist, next);
    putJob = true;
    if (!(await bootstrap())) throw new Error("macOS did not take the login item.");

    // 4. Is it really this one that answers, on this data folder, and started by the login item?
    let runs = "";
    for (let tries = 0; tries < 30; tries += 1) {
      runs = await mac.whoRuns(`http://127.0.0.1:${port}`, home);
      if (runs === "ours" && loaded(mac)?.pid) {
        say("abracadabra is running, and starts by itself from now on.");
        if (built) {
          say(`App: ${app}`);
          mac.run("/usr/bin/open", [...(wasOpen ? ["-g"] : []), app]); // a window that was open comes back where it was
        } else {
          say("No app was built: this Mac has no Swift compiler (it comes with Xcode).");
          say(`Open it in your browser with "${inFront(job, root)}npm run open" in ${root}`);
        }
        return 0;
      }
      await mac.wait(500);
    }
    if (runs && runs !== "ours") say(`Something else answers on port ${port}, not this abracadabra.`);
    throw new Error(`abracadabra did not come up. Check ${log} locally.`);
  } catch (err) {
    say(err.message);
    try {
      if (putJob) {
        fs.renameSync(plist, path.join(stage, "failed.plist"));
        if (loaded(mac)) await unload(mac);
      }
      if (putApp) fs.renameSync(app, path.join(stage, "failed.app"));
      if (fs.existsSync(beforeApp)) fs.renameSync(beforeApp, app);
      if (fs.existsSync(beforeJob)) fs.renameSync(beforeJob, plist);
      if (wasLoaded && !loaded(mac) && !(await bootstrap())) throw new Error("The previous login item could not be loaded.");
      if (built && wasOpen && fs.existsSync(app)) mac.run("/usr/bin/open", ["-g", app]);
      say("The previous app and login item are back as they were.");
    } catch (recovery) {
      keepStage = true;
      say(`Recovery needs attention. ${recovery.message} Kept the staged files in ${stage}.`);
    }
    return 1;
  } finally {
    if (!keepStage) fs.rmSync(stage, { recursive: true, force: true });
  }
}

/** Take away what install() made, and only that. Your data folder is not touched. */
export async function uninstall(mac) {
  const { say, root } = mac;
  const { plist, app, bundle, trash } = placesOf(mac.userHome);
  const toTrash = (file) => {
    fs.mkdirSync(trash, { recursive: true });
    fs.renameSync(file, path.join(trash, `${path.basename(file)}.${Date.now()}`));
  };
  const own = ownJobs(mac, plist, loaded(mac));
  const notThis = own.find((job) => job.root !== real(root));
  if (notThis) {
    say(`The login item ${LABEL} does not start this folder, so it and its app are left alone. It starts ${notThis.root || "something else"}.`);
    if (notThis.there) say(`To take that copy away: zsh ${quoted(path.join(notThis.root, "scripts/uninstall-mac.sh"))}`);
    else say(`If you do not need it: launchctl bootout ${domain(mac)}/${LABEL}, then move ${plist} to the Trash.`);
    return 1;
  }
  const settings = own.find((job) => job.env)?.env; // read before it goes: they are written down nowhere else
  let gone = false;
  const id = appIdOf(mac, app);
  if (id === bundle) {
    await close(mac, app);
    toTrash(app);
    gone = true;
  } else if (id !== null) say(`The app at ${app} was not made by this install (its id is ${id || "missing"}). It is left alone.`);
  if (own.length) {
    await unload(mac);
    if (fs.existsSync(plist)) toTrash(plist);
    gone = true;
  }
  say(gone ? "Done. abracadabra no longer starts by itself. Your chats are where they were." : "There was nothing of this install to take away.");
  if (inFront(settings, root)) say(`Its login item had settings of its own. To install it again with the same data folder, config file and port: ${installLine(root, settings)}`);
  say(`To use it, run "${inFront(settings, root)}npm run open" in ${root}`);
  return 0;
}

// ---------------------------------------------------------------- the real thing, when this file itself is started

/** Everything above that reaches this Mac. Made nowhere else, so whoever only loads this file cannot reach it. */
function thisMac(node) {
  const run = (program, words) => {
    const done = spawnSync(program, words, { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "ignore"] });
    return { code: done.status ?? -1, out: done.stdout || "" };
  };
  return {
    root: fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, ""),
    node,
    env: process.env,
    cwd: process.cwd(),
    uid: process.getuid(),
    userHome: os.homedir(),
    accountHome: os.userInfo().homedir,
    say: (line) => console.log(line),
    run,
    show: (program, words) => spawnSync(program, words, { stdio: "inherit" }).status ?? -1,
    whoRuns: whoAnswers,
    stop: (pid) => {
      try {
        process.kill(pid, "SIGTERM");
      } catch {
        // it closed by itself
      }
    },
    wait: (ms) => new Promise((done) => setTimeout(done, ms)),
  };
}

if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const [, , what, node] = process.argv;
  const step = { install, uninstall }[what];
  if (!step || !node || process.env.NODE_TEST_CONTEXT || process.platform !== "darwin") {
    console.error("Run scripts/install-mac.sh or scripts/uninstall-mac.sh, on a Mac, never inside a check.");
    process.exit(2);
  }
  process.exitCode = await step(thisMac(node));
}
