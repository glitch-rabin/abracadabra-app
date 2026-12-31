// Your keys, in the Mac's Keychain. One item holds one key. The Mac's own tool (/usr/bin/security) does the
// reading and the writing:
// - read:   security find-generic-password -s ITEM -w
// - write:  the tool's interactive mode ("security -i"). The line with the key goes in on the tool's input. It is
//           never part of the words a program is started with, which other programs on this Mac can see.
// - remove: security delete-generic-password -s ITEM
// A key is never written to a file here and never logged. What the tool prints while it writes is thrown away.
//
// The checks point this at a stand-in (ABRACADABRA_KEY_TOOL) and never touch your Keychain. ABRACADABRA_KEYCHAIN=0
// switches the Keychain off altogether. ABRACADABRA_KEYCHAIN_FILE names a keychain file of its own in place of
// your login keychain: that is for trying the real tool without touching yours.
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Inside a check the Mac's own tool is never used, whatever the environment says: a check gets the stand-in it
// made, and with none a tool that knows no key and keeps none. So no check, however it loads this file, reads or
// writes a real Keychain.
// - Node's check runner marks the process of a check. A program that a check starts may lose that mark, so the
//   checks hand on one of their own (server/tests/helpers.mjs, server/child-env.mjs).
// - A stand-in is a file a check wrote into the temporary folder. A tool somebody named in their own shell is none.
const inCheck = () => Boolean(process.env.NODE_TEST_CONTEXT || process.env.ABRACADABRA_IN_CHECK);
function standIn(file) {
  try {
    const real = fs.realpathSync(file);
    const dir = path.dirname(real);
    if (path.dirname(dir) !== fs.realpathSync(os.tmpdir()) || !/^abracadabra-keychain-[a-zA-Z0-9]+$/.test(path.basename(dir))) return "";
    if (path.basename(real) !== "security" || !fs.lstatSync(file).isFile()) return "";
    return fs.lstatSync(path.join(dir, "items.json")).isFile() ? file : "";
  } catch {
    return "";
  }
}
export function keyTool() {
  const named = process.env.ABRACADABRA_KEY_TOOL || "";
  return inCheck() ? standIn(named) || "/usr/bin/false" : named || "/usr/bin/security";
}
// Never execute the file supplied by a check. It only identifies the disposable fixture directory.
function tool() {
  const name = keyTool();
  if (!inCheck() || name === "/usr/bin/false") return [name, []];
  return [process.execPath, [path.join(import.meta.dirname, "tests/fake-security.mjs"), path.dirname(fs.realpathSync(name))]];
}
const file = () => (process.env.ABRACADABRA_KEYCHAIN_FILE ? [process.env.ABRACADABRA_KEYCHAIN_FILE] : []);
export const keychainOff = () => process.env.ABRACADABRA_KEYCHAIN === "0";

/**
 * What a key may look like: letters, digits and a few signs, in one piece. Anything else is not written.
 * (The signs are the ones keys are made of, "+", "/", "=" and "%" among them: X's tokens hold percent signs.
 * None of them means anything to the Mac's tool on the line the key is written with: no quote, no space, no
 * backslash.)
 */
export const looksLikeKey = (text) => /^[A-Za-z0-9_.:\-+\/=%]{8,200}$/.test(text);
const plainItem = (item) => /^[a-z0-9.\-]{3,80}$/.test(item);

/** The key in an item, or "" when there is none (or the Keychain is off). */
export function readKey(item) {
  if (keychainOff() || !plainItem(item)) return Promise.resolve("");
  return new Promise((resolve) => {
    const [command, args] = tool();
    execFile(command, [...args, "find-generic-password", "-s", item, "-w", ...file()], { timeout: 8000 }, (err, stdout) => resolve(err ? "" : String(stdout).trim()));
  });
}

/** Keep a key in an item, in place of the one that was there. Says whether the Keychain really has it now. */
export async function writeKey(item, key) {
  if (keychainOff() || !plainItem(item) || !looksLikeKey(key)) return false;
  await new Promise((resolve) => {
    const [command, args] = tool();
    const child = spawn(command, [...args, "-i"], { stdio: ["pipe", "ignore", "ignore"] });
    const timer = setTimeout(() => child.kill("SIGKILL"), 8000);
    child.once("error", () => resolve());
    child.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    child.stdin.on("error", () => {});
    child.stdin.end(`add-generic-password -U -a "${os.userInfo().username}" -s "${item}" -w "${key}"${file().map((name) => ` "${name}"`).join("")}\n`);
  });
  // Interactive mode ends well whatever happened in it, so the item is read back.
  return (await readKey(item)) === key;
}

/** Take an item away. Fine when it was not there. */
export function removeKey(item) {
  if (keychainOff() || !plainItem(item)) return Promise.resolve();
  return new Promise((resolve) => {
    const [command, args] = tool();
    execFile(command, [...args, "delete-generic-password", "-s", item, ...file()], { timeout: 8000 }, () => resolve());
  });
}
