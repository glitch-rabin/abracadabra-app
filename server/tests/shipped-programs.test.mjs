// The app comes with the Claude and Codex programs inside its own packages. They are found wherever npm put
// those packages: inside the code folder (a clone), or beside the app in a folder above it (npx, a global
// install). And they are the last place a program is looked for, so a person's own "claude" or "codex" wins,
// and a machine with neither can still check a sign-in and sign in.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ownModules, shippedDirs, agentPath, insideCode, missingWords } from "../agents.mjs";

const program = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
};
const scratch = () => fs.mkdtempSync(path.join(os.tmpdir(), "abra-shipped-"));

test("a clone: the packages are inside the code folder", () => {
  const dir = scratch();
  try {
    const root = path.join(dir, "abracadabra");
    program(path.join(root, "node_modules/.bin/codex-acp"));
    fs.mkdirSync(path.join(root, "node_modules/@agentclientprotocol"), { recursive: true });
    assert.equal(ownModules(root), path.join(root, "node_modules"));
    assert.equal(insideCode(root, "node_modules/.bin/codex-acp"), path.join(root, "node_modules/.bin/codex-acp"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("npx or a global install: npm puts the packages beside the app, and they are still found", () => {
  const dir = scratch();
  try {
    const modules = path.join(dir, "cache/node_modules");
    const root = path.join(modules, "abracadabra");
    fs.mkdirSync(root, { recursive: true });
    program(path.join(modules, ".bin/codex-acp"));
    fs.mkdirSync(path.join(modules, "@agentclientprotocol"), { recursive: true });
    assert.equal(ownModules(root), modules);
    assert.equal(insideCode(root, "node_modules/.bin/codex-acp"), path.join(modules, ".bin/codex-acp"));
    // A file of the app's own stays in the code folder.
    assert.equal(insideCode(root, "./server/memory-door.mjs"), path.join(root, "server/memory-door.mjs"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the folders that hold the shipped programs: the packages' own commands, and Claude Code for this machine", () => {
  const dir = scratch();
  try {
    const root = path.join(dir, "abracadabra");
    const modules = path.join(root, "node_modules");
    program(path.join(modules, ".bin/codex"));
    fs.mkdirSync(path.join(modules, "@agentclientprotocol"), { recursive: true });
    const claude = path.join(modules, "@anthropic-ai", `claude-agent-sdk-${process.platform}-${process.arch}`);
    program(path.join(claude, "claude"));
    assert.deepEqual(shippedDirs(root), [path.join(modules, ".bin"), claude]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no packages anywhere: nothing is added, and nothing breaks", () => {
  const dir = scratch();
  try {
    assert.deepEqual(shippedDirs(path.join(dir, "empty")), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("where programs are looked for: your own places first, the shipped ones last", (t) => {
  const places = agentPath().split(":");
  const shipped = shippedDirs();
  // A checkout without its packages (a run that skipped "npm install") has nothing shipped to look at.
  if (!shipped.length) return t.skip("the app's packages are not installed in this checkout");
  for (const dir of shipped) assert.ok(places.includes(dir), `${dir} is searched`);
  const firstShipped = Math.min(...shipped.map((dir) => places.indexOf(dir)));
  const own = (process.env.PATH || "").split(":").filter(Boolean);
  for (const dir of own) if (!shipped.includes(dir)) assert.ok(places.indexOf(dir) < firstShipped, `${dir} comes before the shipped programs`);
});

test("a shipped program that is not there names the one step that brings it; any other program is only named", () => {
  // Claude and Codex come with the app's packages. Someone who starts a clone without "npm install" sees both
  // as missing: the words say what to run, in place of a file name that means nothing to them.
  for (const command of ["node_modules/.bin/claude-agent-acp", "./node_modules/.bin/codex-acp"]) {
    assert.match(missingWords(command), /Run "npm install" in the app's folder/);
    assert.doesNotMatch(missingWords(command), /node_modules/);
  }
  assert.equal(missingWords("grok"), 'Could not find the program "grok" on this Mac.');
  assert.equal(missingWords("agy acp"), 'Could not find the program "agy acp" on this Mac.');
});
