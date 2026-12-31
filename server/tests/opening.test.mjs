// What the app opens on your Mac (server/opening.mjs).
// - Its own lines (a sign-in, an install) go to Terminal by name: `open` alone gives them to whatever program you
//   chose for such files, often an editor.
// - A file from a project that would run when it is opened is shown in the Finder instead.
// `open` is a stand-in here that writes down what it was given. Nothing is opened.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { startServer, fakeAgent } from "./helpers.mjs";

test("a sign-in goes to Terminal by name, and a file that would run is shown, not opened", async () => {
  let log;
  const bin = fs.mkdtempSync(path.join(process.env.TMPDIR || "/tmp", "abra-open-"));
  log = path.join(bin, "opened");
  fs.writeFileSync(log, "");
  fs.writeFileSync(path.join(bin, "open"), `#!${process.execPath}\nrequire("fs").appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");\n`, { mode: 0o755 });
  const s = await startServer({
    agents: (dir) => [{ ...fakeAgent("helper", path.join(dir, "helper.jsonl")), signIn: "true" }],
    env: { ABRACADABRA_NO_OPEN: "", PATH: `${bin}:${process.env.PATH}` },
  });
  const opened = async (n) => {
    for (let i = 0; i < 200 && s.lines(log).length < n; i++) await new Promise((done) => setTimeout(done, 20));
    return s.lines(log);
  };
  try {
    assert.equal((await s.post("/api/agents/helper/sign-in")).status, 200);
    assert.deepEqual((await opened(1))[0], ["-a", "Terminal", path.join(s.home, "sign-in-helper.command")]);

    const folder = path.join(s.dir, "work");
    fs.mkdirSync(folder);
    const project = (await s.post("/api/projects", { name: "Work" })).body.id;
    assert.equal((await s.post(`/api/projects/${project}`, { folder })).status, 200);
    const room = (await s.post("/api/rooms", { project })).body.id;
    const real = fs.realpathSync(folder);
    const put = (name, mode = 0o644) => (fs.writeFileSync(path.join(folder, name), "x"), fs.chmodSync(path.join(folder, name), mode), path.join(real, name));
    // [name, mode, is it only shown?]
    const files = [["notes.txt", 0o644, false], ["page.html", 0o644, false], ["photo.PNG", 0o644, false], ["go.command", 0o644, true], ["Go.COMMAND", 0o644, true], ["do.scpt", 0o644, true], ["setup.pkg", 0o644, true], ["go.webloc", 0o644, true], ["tool", 0o755, true], ["thing.v2", 0o755, true], ["notes.md", 0o755, false],
      ["saved.term", 0o644, true], ["disk.sparseimage", 0o644, true], ["plan.docm", 0o644, true], ["never-heard.of", 0o644, true], ["LICENSE", 0o644, false]];
    let n = 1;
    for (const [name, mode, shown] of files) {
      const file = put(name, mode);
      for (const address of [`/api/rooms/${room}/open-file`, `/api/projects/${project}/open-file`]) {
        const answer = await s.post(address, { path: file });
        assert.deepEqual([answer.status, Boolean(answer.body.shown)], [200, shown], `${name} at ${address}`);
        assert.deepEqual((await opened(++n))[n - 1], shown ? ["-R", file] : [file], name);
      }
    }
    // A file can carry a note of its own that names the program it opens with: words that open in Terminal are run.
    const words = put("words.txt");
    execFileSync("/usr/bin/xattr", ["-w", "com.apple.LaunchServices.OpenWith", "made up", words]);
    assert.equal((await s.post(`/api/rooms/${room}/open-file`, { path: words })).body.shown, true);
    // A name that hides what the file is: a link to a program counts as the program.
    const program = put("real.command", 0o755);
    fs.symlinkSync(program, path.join(folder, "letter.txt"));
    assert.equal((await s.post(`/api/rooms/${room}/open-file`, { path: path.join(folder, "letter.txt") })).body.shown, true);
    // What you put on a message yourself goes by the same rule.
    const kept = (await s.upload(room, "hello.command", "echo hi")).body;
    assert.equal((await s.post(`/api/rooms/${room}/files/${kept.id}/open`)).body.shown, true);
  } finally {
    await s.stop();
    fs.rmSync(bin, { recursive: true, force: true });
  }
});
