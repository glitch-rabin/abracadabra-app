// How the downloaded Mac app starts its own server. The window (mac/OwnServer.swift) runs this with the Node that is
// inside the app, and reads one line from it:
//   {"url":"http://127.0.0.1:4700/","pass":"/Users/you/.abracadabra/pass"}   the page to open, and the file its pass is made from
//   {"error":"..."}                                                         it cannot start, in words for a person
// The window holds the other end of this program's input. When that closes, because you quit the app or because it
// went away by itself, the server and its agents stop too: nothing keeps running behind your back.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tell = process.stdout.write.bind(process.stdout);
let serving = false;
const leave = () => (serving ? process.kill(process.pid, "SIGTERM") : process.exit(0));

/**
 * The folders your own shell looks for programs in. An app that is opened from the Dock is only told the Mac's
 * basic ones, so an agent you installed with Homebrew or npm would not be found.
 */
export function shellPath({ shell = process.env.SHELL || "/bin/zsh", env = process.env, waitMs = 6000 } = {}) {
  const mark = randomUUID(); // a profile may print things of its own
  return new Promise((resolve) => {
    const child = execFile(shell, ["-lic", `printf '%s' '${mark}'; /usr/bin/printenv PATH; printf '%s' '${mark}'`], { env, timeout: waitMs, killSignal: "SIGKILL", maxBuffer: 1e6 }, (err, out) => {
      resolve(String(out || "").split(mark)[1]?.trim() || "");
    });
    child.stdin?.end();
  });
}

/** Can a server listen here? */
const isFree = (port) =>
  new Promise((resolve) => {
    const probe = net.createServer().once("error", () => resolve(false));
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve(true)));
  });

/** The first free port from `port` on. 0: none of the next twenty. */
export async function freePort(port, free = isFree) {
  for (let at = port; at < port + 20 && at < 65536; at++) if (await free(at)) return at;
  return 0;
}

/** What the server says goes into a file of your data folder, for when something is wrong. Only you can read it. */
function sayInto(home) {
  const file = path.join(home, "logs/app.log");
  let early = "";
  const write = (chunk, encoding, done) => {
    early += chunk;
    // The server makes the data folder itself, so that it knows a new one from an old one. Until then it is kept here.
    if (fs.existsSync(home)) {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
        fs.appendFileSync(file, early, { mode: 0o600 });
      } catch {
        // no log is no reason to stop
      }
      early = "";
    }
    (typeof encoding === "function" ? encoding : done)?.();
    return true;
  };
  try {
    if (fs.statSync(file).size > 1_000_000) fs.renameSync(file, `${file}.old`);
  } catch {
    // none yet
  }
  process.stdout.write = write;
  process.stderr.write = write;
}

async function start() {
  process.stdin.on("end", leave).on("close", leave).on("error", leave).resume();
  const { aliasEnv, resolveSetup } = await import("../server/setup.mjs");
  aliasEnv(process.env);
  const { home, config } = resolveSetup({ root });
  const { runsElsewhere, whoAnswers } = await import("../server/running.mjs");
  const say = (port) => tell(`${JSON.stringify({ url: `http://127.0.0.1:${port}/`, pass: path.join(home, "pass") })}\n`);
  const wanted = Number(process.env.PORT || config.port || 4700);
  const older = "An older version of abracadabra already runs on this Mac. Stop that one first, then try again.";

  // One data folder, one server. One that runs already (from a Terminal, say) is the one to show. It is not this
  // app's to stop.
  const there = (await runsElsewhere(home, wanted)) || wanted;
  const who = await whoAnswers(`http://127.0.0.1:${there}`, home);
  if (who === "ours") return say(there);
  if (who === "before") throw new Error(older);

  const port = await freePort(wanted);
  if (!port) throw new Error(`Other programs use the ports ${wanted} to ${wanted + 19}. Quit one of them, then try again.`);
  process.env.PORT = String(port);
  process.env.PATH = (await shellPath()) || process.env.PATH || "/usr/bin:/bin:/usr/sbin:/sbin";
  process.env.ABRACADABRA_PROGRAMS = path.join(home, "programs");
  sayInto(home);
  serving = true;
  await import("../server/index.mjs");
  say(port);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  start().catch((err) => {
    console.error(err);
    tell(`${JSON.stringify({ error: String(err?.message || err) })}\n`, () => process.exit(1));
  });
