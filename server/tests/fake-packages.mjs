// A stand-in for the package service (npm's registry), on this machine only. It packs small made-up packages the way
// the real one does (one folder in a .tgz) and hands back a lock file that names them with their fingerprints.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

/** `list`: { "node_modules/zod": { files: { "index.js": "..." }, dependencies, bin, os, cpu, ... } } */
export async function fakePackages(list) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-packages-"));
  const files = new Map();
  const asked = [];
  const control = { break: new Set(), swap: new Set(), hold: null };
  const packages = {};
  let count = 0;
  const pack = (at, { files: inside = {}, version = "1.0.0", ...rest }) => {
    const folder = path.join(dir, String(++count), "package");
    for (const [name, text] of Object.entries({ "package.json": JSON.stringify({ name: at.split("node_modules/").at(-1), version }), ...inside })) {
      fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
      fs.writeFileSync(path.join(folder, name), text);
    }
    const tgz = path.join(dir, `${count}.tgz`);
    execFileSync("/usr/bin/tar", ["-czf", tgz, "-C", path.dirname(folder), "package"]);
    const data = fs.readFileSync(tgz);
    const where = `/${at.split("node_modules/").at(-1)}/-/${count}.tgz`;
    files.set(where, data);
    packages[at] = { version, resolved: `https://registry.npmjs.org${where}`, integrity: `sha512-${createHash("sha512").update(data).digest("base64")}`, ...rest };
  };
  for (const [at, item] of Object.entries(list)) pack(at, item);
  const server = http.createServer(async (req, res) => {
    asked.push(req.url);
    if (control.hold) await control.hold;
    const data = files.get(req.url);
    if (!data) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Length": data.length });
    if (control.break.has(req.url)) return res.write(data.subarray(0, 10), () => res.destroy());
    res.end(control.swap.has(req.url) ? Buffer.alloc(data.length, 7) : data);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    lock: { lockfileVersion: 3, packages },
    asked,
    control,
    pack,
    addressOf: (at) => packages[at].resolved.replace("https://registry.npmjs.org", ""),
    async stop() {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const NATIVE = `node_modules/@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}`;
/** Made-up packages in the shape of the real ones: an adapter, a program for this machine and one for another, and one that lies inside another. */
export const ADAPTERS = {
  "node_modules/@agentclientprotocol/claude-agent-acp": { files: { "dist/index.js": 'console.log("claude adapter", process.argv.slice(2).join(" "), process.execPath);' }, bin: { "claude-agent-acp": "dist/index.js" }, dependencies: { "@anthropic-ai/claude-agent-sdk": "1", zod: "1" } },
  "node_modules/@anthropic-ai/claude-agent-sdk": { files: { "index.js": "" }, peerDependencies: { "looks-beside": "1" }, optionalDependencies: { [NATIVE.slice(13)]: "1", "@anthropic-ai/claude-agent-sdk-win32-x64": "1" } },
  [NATIVE]: { files: { claude: "#!/bin/sh\necho '{\"loggedIn\": false}'\nexit 1\n" }, os: [process.platform], cpu: [process.arch] },
  "node_modules/@anthropic-ai/claude-agent-sdk-win32-x64": { os: ["win32"], cpu: ["x64"] },
  "node_modules/looks-beside": { files: { "index.js": "" } },
  "node_modules/zod": { files: { "index.js": "" } },
  "node_modules/@agentclientprotocol/codex-acp": { files: { "dist/index.js": 'console.log("codex adapter");' }, bin: { "codex-acp": "dist/index.js" }, dependencies: { zod: "1", "@openai/codex": "1" } },
  "node_modules/@agentclientprotocol/codex-acp/node_modules/zod": { version: "2.0.0", files: { "index.js": "// two" } },
  "node_modules/@openai/codex": { files: { "bin/codex.js": 'console.log("codex");' }, bin: { codex: "bin/codex.js" } },
};
export { NATIVE };
