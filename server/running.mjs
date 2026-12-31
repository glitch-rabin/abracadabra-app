// A running note lets the launcher find the existing server, even on a different port. It can survive a crash
// or come along with a copied folder, so we check who answers. A separate claim keeps simultaneous starts from
// writing over each other's chats while neither server is answering yet.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { whoRuns } from "./pass.mjs";
import { IN_CHECK, OLD_CONFIG_SETTING } from "./setup.mjs";
import { writeWhole } from "./write.mjs";

const fileIn = (home) => path.join(home, "running.json");
const real = (home) => fs.realpathSync.native(home);

/**
 * When a process started, as a short mark. The system gives a process's number to another one later (after a restart
 * of the Mac soon), so a number alone does not say who it was. "": this machine does not tell. The clock and the
 * language of whoever asks are left out of it: the same process always gives the same mark.
 */
function bornAt(pid) {
  try {
    let when;
    if (process.platform === "linux") {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      // The name in brackets may hold spaces. After it the start is the twentieth word, counted from this boot.
      when = `${fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8")} ${stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19]}`;
    } else {
      when = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], { env: { LC_ALL: "C", TZ: "UTC" }, encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] }).trim();
    }
    return when ? createHash("sha256").update(when).digest("hex").slice(0, 12) : "";
  } catch {
    return "";
  }
}

const held = new Set(); // the markers this very process holds

/** Is the start that left this marker still running? */
function stillHolds(marker, pid, born) {
  if (held.has(marker)) return true;
  let ours = true;
  try {
    process.kill(pid, 0); // check existence without sending a signal
  } catch (err) {
    if (err.code === "ESRCH") return false;
    if (err.code !== "EPERM") throw err;
    ours = false; // it runs under another account
  }
  const now = born && bornAt(pid);
  if (now) return now === born;
  // Without a start time to compare: another account's program is not this app, nor is the one that asks.
  return ours && pid !== process.pid;
}

// Probing a port cannot exclude a second start during the first one's setup. Publish a non-empty directory
// atomically before opening the stores. A second rename cannot replace it. A crash leaves a marker naming the
// dead process and when it started. Each marker is unique so two starts cleaning it up can never remove the winner's marker.
export function claimHome(home) {
  const { dev, ino } = fs.statSync(home, { bigint: true });
  const folder = `${dev}-${ino}`;
  const lock = path.join(home, ".running");
  const stage = fs.mkdtempSync(path.join(home, ".starting-"));
  const mine = `${folder}-${process.pid}-${bornAt(process.pid) || "unknown"}-${randomUUID()}`;
  const release = () => {
    held.delete(mine);
    try {
      fs.unlinkSync(path.join(lock, mine));
      fs.rmdirSync(lock); // another start may already have replaced the empty directory
    } catch (err) {
      if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(err.code)) throw err;
    }
  };
  try {
    fs.writeFileSync(path.join(stage, mine), "", { flag: "wx", mode: 0o600 });
    for (let attempt = 0; attempt < 16; attempt++) {
      try {
        fs.renameSync(stage, lock);
        held.add(mine);
        return release;
      } catch (err) {
        if (!["ENOTEMPTY", "EEXIST"].includes(err.code) && !(err.code === "EPERM" && fs.existsSync(lock))) throw err;
      }
      try {
        const entries = fs.readdirSync(lock);
        if (!entries.length) { fs.rmdirSync(lock); continue; }
        const marker = entries[0];
        const match = /^(\d+-\d+)-(\d+)-(?:([\da-f]{12}|unknown)-)?[\da-f-]{36}$/.exec(marker);
        if (entries.length !== 1 || !match) throw new Error("Cannot confirm that this data folder is free.");
        if (match[1] === folder && stillHolds(marker, Number(match[2]), match[3] === "unknown" ? "" : match[3] || "")) {
          throw new Error("abracadabra is already starting or running on this data folder. Wait a moment and try again.");
        }
        // A copied folder has a different inode and can start independently.
        fs.unlinkSync(path.join(lock, marker));
      } catch (err) {
        if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(err.code)) throw err;
      }
    }
    throw new Error("The data folder is busy. Wait a moment and try again.");
  } catch (err) {
    fs.rmSync(stage, { recursive: true, force: true });
    throw err;
  }
}

export const noteRunning = (home, port) => writeWhole(fileIn(home), JSON.stringify({ port, home: real(home) }));

/** The port in this folder's own note. 0: none was ever started here, the note does not read, or it is another folder's. */
function noted(home) {
  try {
    const { port, home: madeFor } = JSON.parse(fs.readFileSync(fileIn(home), "utf8"));
    return madeFor === real(home) && Number.isInteger(port) && port > 0 && port < 65536 ? port : 0;
  } catch {
    return 0;
  }
}

/** Is it an abracadabra from before the notes? It does not know /api/health, and tells anyone on this Mac how it stands. */
async function fromBefore(base) {
  const ask = async (where) => (await fetch(`${base}${where}`, { signal: AbortSignal.timeout(5000), redirect: "manual" })).json().catch(() => null);
  try {
    if ((await ask("/api/health"))?.app) return false;
    const said = await ask("/api/state");
    return [said?.agents, said?.projects, said?.rooms].every(Array.isArray);
  } catch {
    return false;
  }
}

/**
 * Who answers at `base`? What whoRuns says (server/pass.mjs), with two things told apart that it cannot tell:
 * "before" is an abracadabra from before the notes, which cannot say what data folder it has open. And a server on
 * the folder that this one is a copy of holds the same secret, but it is "other", not "ours".
 */
export async function whoAnswers(base, home) {
  const who = await whoRuns(base, home);
  if (who === "ours") return noted(home) === Number(new URL(base).port || 80) ? "ours" : "other";
  return who === "other" && (await fromBefore(base)) ? "before" : who;
}

// One from before the notes leaves none. On a Mac that has the data folder under its old name it may be the one that
// runs, on the usual port. Never asked from inside a check: the one that is in use could be running there.
const usualPort = (home, { env = process.env, accountHome = os.userInfo().homedir } = {}) =>
  home === path.join(accountHome, `.${OLD_CONFIG_SETTING.split("_")[0].toLowerCase()}`) && !env[IN_CHECK] && !env.NODE_TEST_CONTEXT ? 4700 : 0;

/** The port of a server that runs on this data folder now, when it is another one than `port`. Otherwise 0. */
export async function runsElsewhere(home, port, ask = whoAnswers, here) {
  const there = noted(home) || usualPort(home, here);
  if (!there || there === port) return 0;
  return ["ours", "before"].includes(await ask(`http://127.0.0.1:${there}`, home)) ? there : 0;
}
