// What an agent program writes beside its answers is kept in logs/ID.log (server/program-log.mjs).
// - Its last words are kept too, when it ends without a line end: they often say why it ended.
// - What looks like a key is left out. The ordinary words you open a log for stay.
// (A key that arrives in two pieces, and who can read the file: held-agents.test.mjs.)
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { programLogs, withoutKeys } from "../program-log.mjs";
import { AcpAgent } from "../acp.mjs";

const until = async (what, ms = 3000) => {
  for (const end = Date.now() + ms; Date.now() < end; await new Promise((done) => setTimeout(done, 15))) if (what()) return true;
  return false;
};

test("a program's last words reach its log when it ends without a line end", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-last-"));
  const text = () => (fs.existsSync(path.join(dir, "a.log")) ? fs.readFileSync(path.join(dir, "a.log"), "utf8") : "");
  try {
    const write = programLogs(dir);
    write("a", "starting\nfatal: no settings, password: corr");
    write("a", "ect-horse");
    write("a", null); // it ended
    assert.ok(await until(() => /fatal/.test(text())), "they are there");
    assert.equal(text(), "starting\nfatal: no settings, password: [left out]\n", "looked at as one whole line, as every other");
    // Started again: its first line stands by itself. An end with nothing left to say adds nothing.
    write("a", "starting again\n");
    write("a", null);
    write("a", null);
    write("b", null);
    assert.ok(await until(() => /again/.test(text())));
    await new Promise((done) => setTimeout(done, 60));
    assert.equal(text(), "starting\nfatal: no settings, password: [left out]\nstarting again\n");
    assert.deepEqual(fs.readdirSync(dir), ["a.log"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("what a program writes in quick pieces is kept in the order it came", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-order-"));
  try {
    const write = programLogs(dir);
    const lines = Array.from({ length: 60 }, (_, at) => `line ${at}`);
    for (const line of lines) write("a", `${line}\n`);
    const text = () => (fs.existsSync(path.join(dir, "a.log")) ? fs.readFileSync(path.join(dir, "a.log"), "utf8") : "");
    assert.ok(await until(() => text().split("\n").length > lines.length));
    assert.equal(text(), `${lines.join("\n")}\n`);
    // A folder that is gone stops nothing.
    programLogs(path.join(dir, "gone"))("a", "a line\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a real program that dies in the middle of a line: why it died is in its log", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-dies-"));
  try {
    const write = programLogs(dir);
    const program = new AcpAgent({ command: process.execPath, args: ["-e", 'process.stderr.write("starting\\nfatal: no settings"); process.exitCode = 3;'], env: { PATH: process.env.PATH }, cwd: dir, onLog: (chunk) => write("one", chunk) });
    await assert.rejects(program.start(), /exit code 3/);
    assert.ok(await until(() => fs.existsSync(path.join(dir, "one.log")) && /fatal: no settings\n$/.test(fs.readFileSync(path.join(dir, "one.log"), "utf8"))));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the words you open a log for stay whole", () => {
  for (const line of [
    "auth failed: login again",
    "token expired yesterday",
    "Unexpected token identifier",
    "tokens: 200000",
    "input_tokens=1234567 output_tokens=880000",
    '{"usage":{"input_tokens":1234567,"cacheReadTokens":1200000}}',
    "used tokens 200000/1000000 in this session",
    "tokens: input=200000 output=300000",
    "monkey: banana",
    "hotkey: Control",
    "bypass: enabled",
    "Signature verification failed",
    "password prompt was shown",
    "looking for credentials /Users/you/app2/settings.json",
    "asked for a token https://example.com/v1/oauth2/start",
    "no cookie user1@example.com",
  ]) assert.equal(withoutKeys(line), line);
});

test("what stands behind a name such as key, token or password is left out", () => {
  const SLACK = ["https://hooks.slack.com", "services", "T0", "B0", "hunter22hunter"].join("/");
  for (const [line, left] of [
    ["stripeKey=hunter22hunter", "stripeKey=[left out]"],
    ["privateKey: hunter22hunter", "privateKey: [left out]"],
    ['"clientSecret":"hunter22hunter","next":1', '"clientSecret":"[left out]","next":1'],
    ["accessToken = hunter22hunter", "accessToken = [left out]"],
    ["SIGNATURE=hunter22hunter", "SIGNATURE=[left out]"],
    ["signature: hunter22hunter", "signature: [left out]"],
    // Behind a space alone only what looks like a key.
    ["using token hunter22hunter now", "using token [left out] now"],
    ["Bearer hunter22hunter", "Bearer [left out]"],
    ['{"tokens":"hunter22hunter"}', '{"tokens":"[left out]"}'],
    // A quoted value goes up to the quote that closes it, or to the end of the line.
    ['password="correct horse battery staple" user=lee', 'password="[left out]" user=lee'],
    ["passphrase: 'correct horse, battery; staple'", "passphrase: '[left out]'"],
    ['"password": "correct \\"horse\\" battery", "user": "lee"', '"password": "[left out]", "user": "lee"'],
    ['"Authorization": "Bearer correct-horse-battery"', '"Authorization": "[left out]"'],
    ['password: "correct horse battery\nnext line', 'password: "[left out]\nnext line'],
    // A program that prints JSON inside a text.
    ['{\\"access_token\\":\\"hunter22hunter\\",\\"next\\":1}', '{\\"access_token\\":\\"[left out]\\",\\"next\\":1}'],
    ["DB_PASS=ho;hunter22hunter", "DB_PASS=[left out]"],
    [`posting to ${SLACK} failed`, "posting to https://hooks.slack.com/[left out] failed"],
  ]) assert.equal(withoutKeys(line), left);
});

test("a cookie line is left out whole, not only its first value", () => {
  for (const line of ["> Cookie: _ga=GA1.2.3; session=hunter22hunter22", "cookie: a=1; b=2; sid=hunter22hunter22", "< set-cookie: sid=hunter22hunter22; Path=/; HttpOnly", '{"cookie":"a=1; sid=hunter22hunter22"}', "curl -H 'Cookie: a=1; sid=hunter22hunter22' https://h.example/"]) {
    assert.doesNotMatch(withoutKeys(line), /hunter22|GA1/, line);
  }
  for (const line of ["cookies are off in this browser", "the cookie jar was read (12 entries)"]) assert.equal(withoutKeys(line), line);
});

test("a very long line is kept in pieces, and no key gets through where it is cut", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abra-long-"));
  const read = (id) => fs.readFileSync(path.join(dir, `${id}.log`), "utf8");
  const LETTERS = "Zz9Yy8Xx7Ww6Vv5Uu4Tt3Ss2Rr1Qq0";
  const words = (length) => "ordinary words about nothing, ".repeat(Math.ceil(length / 30)).slice(0, length);
  try {
    const write = programLogs(dir);
    let at = 0;
    // The program writes 64 KB at a time. Its key lies across the end of the first piece, further in each time, and
    // the 500 letters before it too.
    for (const secret of [`api_key=${LETTERS}`, `"password": "${LETTERS} ${LETTERS}"`, `Authorization: Bearer ${LETTERS}`, `Cookie: a=1; b=${LETTERS}`]) {
      for (let before = 0; before <= secret.length + 20; before += 7) {
        for (const further of [0, 480, 520]) {
          const line = `${words(65_536 - before - further)} ${secret}${words(900)} the end\n`;
          const id = `a${at++}`;
          write(id, line.slice(0, 65_536));
          write(id, line.slice(65_536));
          const kept = read(id);
          for (let part = 0; part + 8 <= LETTERS.length; part++) assert.ok(!kept.includes(LETTERS.slice(part, part + 8)), `${secret.slice(0, 12)} ${before} ${further}`);
          assert.ok(kept.startsWith("ordinary words about nothing, ordinary") && kept.length > 60_000);
        }
      }
    }
    // One with no place to cut it: its rest is left out, and the next line is kept again.
    write("b", `picture ${"aGVsbG8gd29ybGQ".repeat(1500)}`);
    write("b", `${"aGVsbG8gd29ybGQ".repeat(1500)}`);
    write("b", "aGVs\nthe next line\n");
    assert.equal(read("b").split("\n").slice(-2)[0], "the next line");
    assert.ok(read("b").length < 200, "what cannot be looked through is not kept");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
