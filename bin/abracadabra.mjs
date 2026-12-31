#!/usr/bin/env node
// abracadabra, started with one command.
//
//   abracadabra              start it (or find the one already running) and open it in your browser
//   abracadabra --no-open    start it and leave the browser alone
//   abracadabra --port 4800  use another port
//   abracadabra doctor       how things stand on this machine, in words that are safe to share
//   abracadabra doctor --details   the same with folders, programs and the next step, for this Mac only
//   abracadabra --version    which version this is
//
// It only listens on this machine (127.0.0.1), and only answers you: your browser is opened through a link that
// this command makes out of a file only you can read (server/pass.mjs). Your chats, notes and settings live in your
// data folder, never in the code folder.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, nodeIsNewEnough, openBrowser, openWhenReady, HELP, NEEDS_NODE } from "./launch-rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const say = (line = "") => process.stdout.write(`${line}\n`);

let args;
try {
  args = parseArgs(process.argv.slice(2));
} catch (err) {
  console.error(`${err.message}\n\n${HELP}`);
  process.exit(2);
}
if (args.help) {
  say(HELP);
  process.exit(0);
}
if (args.version) {
  say(version);
  process.exit(0);
}
if (!nodeIsNewEnough(process.versions.node)) {
  console.error(`abracadabra needs Node ${NEEDS_NODE} or newer. This is Node ${process.versions.node}. Get a newer one at https://nodejs.org and start it again.`);
  process.exit(1);
}

// Settings go to the server the way it reads them (server/setup.mjs).
if (args.port) process.env.PORT = String(args.port);

const { aliasEnv, resolveSetup } = await import("../server/setup.mjs");
aliasEnv(process.env);
// Before the config file is read: a file that does not read is something the doctor can tell.
if (args.command === "doctor") {
  const { doctor } = await import("./doctor.mjs");
  process.exit(await doctor({ root, version, say, details: args.details }));
}
let setup;
try {
  setup = resolveSetup({ root });
} catch (err) {
  console.error(String(err?.message || err));
  process.exit(1);
}
const port = Number(process.env.PORT || setup.config.port || 4700);

const { launchLink } = await import("../server/pass.mjs");
const { runsElsewhere, whoAnswers } = await import("../server/running.mjs");
// One data folder, one server: when it already runs on another port, that is the one to open.
const url = `http://127.0.0.1:${(await runsElsewhere(setup.home, port)) || port}`;
/** Is the app already answering here, on this data folder? "ours", "before" (an older version of it), "other" (something else is on the port), or "". */
const running = () => whoAnswers(url, setup.home);
/** The address that lets this browser in. It works once, for two minutes. */
const link = () => launchLink(url, setup.home);
/** Opens the browser. Where that is not wanted, or does not work, the link is printed instead. */
async function openPage() {
  const wanted = !args.noOpen && !process.env.ABRACADABRA_NO_OPEN;
  if (wanted && (await openBrowser(process.platform, link(), path.join(setup.home, "open.html")))) return;
  say(`Open this in your browser. It works once, for two minutes:\n  ${link()}`);
}

const there = await running();
if (there === "ours") {
  say(`abracadabra is already running at ${url}.`);
  await openPage();
  process.exit(0);
}
if (there === "before") {
  // No other port is offered: an older version cannot say which data folder it has open, and it is most likely this one.
  console.error(`An older version of abracadabra already runs at ${url}. Two at once would overwrite each other's chats, so this one was not started. Stop the older one first: press Ctrl+C in its Terminal window, or run "zsh scripts/uninstall-mac.sh" in its folder if it starts by itself. Then start this one again.`);
  process.exit(1);
}
if (there === "other") {
  console.error(`Something else answers on port ${port}: another program, or abracadabra with another data folder. Start with another port, like: --port ${port === 4800 ? 4900 : 4800}`);
  process.exit(1);
}

say(`abracadabra ${version}`);
say(setup.configFrom ? `starts from ${setup.configFrom}` : "starts from what it comes with (no config file needed)");
// A clone that skipped "npm install" has no Claude and no Codex to start: say so before the welcome shows them grey.
const { shippedDirs } = await import("../server/agents.mjs");
if (!shippedDirs(root).length) say('The app\'s packages are not installed yet, so Claude and Codex will show as not installed. Stop this, run "npm install" in this folder, and start again.');
// The server is this same program from here on: it prints its address, and Ctrl+C stops it and its agents.
await import("../server/index.mjs");
// It is listening once its first answer comes; then the browser opens.
try {
  await openWhenReady(running, openPage);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
say("Keep this window open. Press Ctrl+C to stop abracadabra and its agents.");
