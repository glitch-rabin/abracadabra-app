// Inside a check the Mac's real Keychain is never asked by default (server/keychain.mjs).
// Many checks load a part of the server into their own process without naming a stand-in for the Keychain.
// Such a check must get "no key", on any Mac: it must not read a key the person who runs the checks really has,
// and must not leave one behind.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { childEnv } from "../child-env.mjs";
import { withoutSettings } from "../setup.mjs";
import { root, fakeKeychain, MADE_UP_PRICES } from "./helpers.mjs";
import { keyTool, readKey, writeKey, removeKey } from "../keychain.mjs";

const KEEP = ["ABRACADABRA_KEY_TOOL", "ABRACADABRA_KEYCHAIN", "ABRACADABRA_KEYCHAIN_FILE", "ABRACADABRA_IN_CHECK", "NODE_TEST_CONTEXT"];
function withEnv(values, run) {
  const was = Object.fromEntries(KEEP.map((name) => [name, process.env[name]]));
  for (const name of KEEP) delete process.env[name];
  Object.assign(process.env, values);
  try {
    return run();
  } finally {
    for (const name of KEEP) {
      if (was[name] === undefined) delete process.env[name];
      else process.env[name] = was[name];
    }
  }
}

test("Node's check runner marks this process, so the default tool is one that knows no key", () => {
  assert.ok(process.env.NODE_TEST_CONTEXT, "run this file with: node --test");
  withEnv({ NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT }, () => assert.equal(keyTool(), "/usr/bin/false"));
});

test("a check gets the stand-in it wrote itself, and no other tool, whoever named it; outside a check the Mac's own tool is used", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abracadabra-check-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const fixture = fakeKeychain();
  t.after(() => fs.rmSync(path.dirname(fixture.tool), { recursive: true, force: true }));
  const own = path.join(dir, "stand-in");
  fs.writeFileSync(own, "#!/bin/sh\n", { mode: 0o755 });
  const link = path.join(dir, "looks-like-one");
  fs.symlinkSync("/usr/bin/security", link);
  for (const mark of [{ NODE_TEST_CONTEXT: "child-v8" }, { ABRACADABRA_IN_CHECK: "1" }]) {
    withEnv({ ...mark, ABRACADABRA_KEY_TOOL: fixture.tool }, () => assert.equal(keyTool(), fixture.tool));
    // The real tool, a link to it, a tool from somebody's shell, a file that is not there, a folder.
    for (const other of ["/usr/bin/security", own, link, path.join(root, "package.json"), path.join(dir, "gone"), dir, "security"]) {
      withEnv({ ...mark, ABRACADABRA_KEY_TOOL: other }, () => assert.equal(keyTool(), "/usr/bin/false", other));
    }
  }
  withEnv({}, () => assert.equal(keyTool(), "/usr/bin/security"));
  withEnv({ ABRACADABRA_KEY_TOOL: "/opt/my-tool" }, () => assert.equal(keyTool(), "/opt/my-tool"));
});

test("a program that a check starts keeps away from the Keychain too, also when Node's own mark was lost on the way", () => {
  // The ways a check, or a server a check started, makes the environment of a program.
  const bare = { PATH: process.env.PATH, HOME: process.env.HOME };
  const { NODE_TEST_CONTEXT, ...without } = process.env;
  for (const env of [without, withoutSettings(without), childEnv({ from: without }), childEnv({ program: "codex", from: without })]) {
    const said = execFileSync(process.execPath, ["--input-type=module", "-e", `import { keyTool } from ${JSON.stringify(path.join(root, "server/keychain.mjs"))}; process.stdout.write(keyTool())`], { env: { ...env, ABRACADABRA_KEY_TOOL: "/usr/bin/security" }, encoding: "utf8" });
    assert.equal(said, "/usr/bin/false");
  }
  assert.equal(childEnv({ from: bare }).ABRACADABRA_IN_CHECK, undefined, "outside a check there is no mark");
});

test("nothing of the app's own settings reaches a check from the shell it was started in", () => {
  const seen = execFileSync(process.execPath, ["--input-type=module", "-e", `await import(${JSON.stringify(path.join(root, "server/tests/helpers.mjs"))}); process.stdout.write(JSON.stringify(Object.entries(process.env).filter(([name]) => /^(ABRACADABRA|CROSS${"TALK"})_/.test(name))))`], {
    env: { PATH: process.env.PATH, HOME: "/nowhere", ABRACADABRA_HOME: "/nowhere/data", ABRACADABRA_KEY_TOOL: "/usr/bin/security", ABRACADABRA_KEYCHAIN_FILE: "/nowhere/keys", ABRACADABRA_KIE_PRICES: "/nowhere/prices" },
    encoding: "utf8",
  });
  // The checks themselves name one file, where the real price list is missing: their own made-up list, never the shell's.
  assert.deepEqual(Object.fromEntries(JSON.parse(seen).filter(([name]) => !name.endsWith("_IN_CHECK"))), MADE_UP_PRICES);
});

test("with no stand-in named, a check reads no key, keeps none and removes none", async () => {
  const was = process.env.ABRACADABRA_KEY_TOOL;
  delete process.env.ABRACADABRA_KEY_TOOL;
  try {
    assert.equal(await readKey("abracadabra.kie"), "");
    assert.equal(await writeKey("abracadabra.check-only", "stand-in-key-0001"), false);
    await removeKey("abracadabra.check-only"); // ends quietly
  } finally {
    if (was !== undefined) process.env.ABRACADABRA_KEY_TOOL = was;
  }
});
