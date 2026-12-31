// What an agent program is told it is talking to (server/acp.mjs): this app, with the version it really has.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { AcpAgent } from "../acp.mjs";

test("an agent program is told the app's own version, the one in package.json", async () => {
  const echo = `process.stdin.once("data", (line) => { const ask = JSON.parse(line); console.log(JSON.stringify({ jsonrpc: "2.0", id: ask.id, result: ask.params.clientInfo })); setInterval(() => {}, 1000); });`;
  const agent = new AcpAgent({ command: process.execPath, args: ["-e", echo], env: { PATH: process.env.PATH }, cwd: process.cwd() });
  try {
    await agent.start();
    const { name, version } = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
    assert.equal(agent.info.version, version);
    assert.ok(name);
  } finally {
    agent.stop();
  }
});
