// The rules of the launcher (bin/abracadabra.mjs), apart from it so they can be checked without starting anything.
import { spawn } from "node:child_process";
import fs from "node:fs";

export const NEEDS_NODE = 22;

/** No link leaves the launcher until this copy has proved it holds the data folder's secret. */
export async function openWhenReady(check, open, wait = () => new Promise((done) => setTimeout(done, 250))) {
  for (let tries = 0; tries < 60; tries++) {
    if (await check() === "ours") return open();
    if (tries < 59) await wait();
  }
  throw new Error("Could not verify the running app. No link was opened. Check the port and try again.");
}

export const HELP = `abracadabra: one desk for you and the AI agents you already pay for.

  abracadabra              start it and open it in your browser
  abracadabra --no-open    start it and leave the browser alone
  abracadabra --port 4800  use another port (4700 when nothing says otherwise)
  abracadabra doctor       what is on this machine and which agents are ready: safe to paste in a bug report
  abracadabra doctor --details
                           the same with your folders, programs and what is left to do: for you alone
  abracadabra --version    which version this is
  abracadabra --help       this text

Your data folder is ~/.abracadabra. Name another with ABRACADABRA_HOME.
To change which agents it starts with, write config.json there (see docs/config.md).`;

/** What the command line asks for. Throws, in plain words, on something it does not know. */
export function parseArgs(argv) {
  const out = { command: "start", help: false, version: false, noOpen: false, details: false, port: 0 };
  for (let at = 0; at < argv.length; at += 1) {
    const word = argv[at];
    if (word === "--help" || word === "-h" || word === "help") out.help = true;
    else if (word === "--version" || word === "-v") out.version = true;
    else if (word === "--no-open") out.noOpen = true;
    else if (word === "--details") out.details = true;
    else if (word === "--port" || word === "-p" || word.startsWith("--port=")) {
      const value = word.includes("=") ? word.slice(word.indexOf("=") + 1) : argv[(at += 1)];
      const port = Number(value);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`"${value ?? ""}" is not a port. Give a number from 1 to 65535, like --port 4800.`);
      out.port = port;
    } else if (word === "start" || word === "doctor") out.command = word;
    else throw new Error(`"${word}" is not something abracadabra knows.`);
  }
  if (out.details && out.command !== "doctor") throw new Error('"--details" belongs to the doctor: abracadabra doctor --details.');
  return out;
}

/** "22.4.1" is new enough, "20.11.0" is not. */
export function nodeIsNewEnough(version, needs = NEEDS_NODE) {
  return Number(String(version).split(".")[0]) >= needs;
}

/**
 * How the person's own browser is opened on this kind of machine: { run: [program, ...words], input, page }.
 * The address lets its holder in, and what a program is started with can be read by every account on a Mac or a Linux
 * machine. So the address never stands among the words. On a Mac it goes in through `input`. On Linux it lies in
 * `file`, a small `page` that only this account can read and that leads on. (Windows does not show one account's
 * words to another.)
 */
export function openCommand(platform, url, file) {
  if (platform === "darwin") return { run: ["/usr/bin/osascript", "-"], input: `open location ${JSON.stringify(url)}\n` };
  if (platform === "win32") return { run: ["cmd", "/c", "start", "", url] };
  return { run: ["xdg-open", file], page: `<!doctype html><meta charset="utf-8"><meta name="referrer" content="no-referrer"><meta http-equiv="refresh" content="0;url=${url}"><title>abracadabra</title><a href="${url}">Open abracadabra</a>\n` };
}

/** Open the browser that way. Gives back whether it went. `start`: how a program is started (a check hands in its own). */
export async function openBrowser(platform, url, file, start = spawn) {
  const { run, input, page } = openCommand(platform, url, file);
  try {
    if (page) {
      // Made anew each time, so it is this account's alone. The link in it is worth nothing once it was used.
      fs.rmSync(file, { force: true });
      fs.writeFileSync(file, page, { mode: 0o600, flag: "wx" });
    }
    const opener = start(run[0], run.slice(1), { stdio: [input ? "pipe" : "ignore", "ignore", "ignore"], detached: true });
    // A program that is told where to go says whether it went. Another one may stay as long as the browser does.
    const went = await new Promise((done) => {
      opener.on("error", () => done(false));
      if (!input) return opener.on("spawn", () => done(true));
      opener.on("exit", (code) => done(code === 0));
      opener.stdin.on("error", () => {});
      opener.stdin.end(input);
    });
    opener.unref();
    return went;
  } catch {
    return false;
  }
}
