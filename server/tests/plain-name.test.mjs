// The app never names the service it posts through: not on a screen, and not in a message of its own.
// (A link once said "Zernio: 2 accounts".) It is "the posting service" where a sentence needs someone who does the thing, and left out where
// it does not. The name stays where no one reads it on a screen: file names, the class, the Keychain item, the
// service's own addresses, and what is written for whoever works on the app.
// Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { root } from "./helpers.mjs";

const NAME = /zernio/i;
// A text for people has the name as a word of its own, or stands in a sentence. An address, a file, a class or a
// Keychain item has neither: "https://zernio.com/dashboard", "./socials-zernio.mjs", "abracadabra.zernio".
const forPeople = (text) => /\bZernio\b/.test(text) || (NAME.test(text) && /\s/.test(text));
const QUOTED = /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\\n]|\\.)*`/g;

/** The quoted texts of a file's own code that name the service, each with its line. Notes for whoever works on the app are left out. */
function named(file) {
  const found = [];
  for (const [at, line] of fs.readFileSync(path.join(root, file), "utf8").split("\n").entries()) {
    if (/^\s*(\/\/|\/\*|\*)/.test(line)) continue;
    const code = line.replace(/(^|\s)\/\/(\s.*)?$/, "");
    for (const text of code.match(QUOTED) || []) if (forPeople(text)) found.push(`${file}:${at + 1} ${text.slice(0, 120)}`);
  }
  return found;
}

const scripts = (folder, ending) => fs.readdirSync(path.join(root, folder)).filter((name) => name.endsWith(ending)).map((name) => `${folder}/${name}`);

test("no text of the page names the posting service", () => {
  assert.equal(NAME.test(fs.readFileSync(path.join(root, "web/index.html"), "utf8")), false, "web/index.html");
  assert.deepEqual(scripts("web", ".js").flatMap(named), []);
});

test("no message of the server names the posting service", () => {
  assert.deepEqual(scripts("server", ".mjs").flatMap(named), []);
});

test("the check itself finds a name in a text, and leaves an address, a file and a note alone", () => {
  assert.equal(forPeople('"Open Zernio"'), true);
  assert.equal(forPeople("`Zernio asks to wait: ${words}`"), true);
  assert.equal(forPeople('"look at zernio first"'), true);
  for (const technical of ['"https://zernio.com/dashboard/api-keys"', '"./socials-zernio.mjs"', '"abracadabra.zernio"', '"zernio-more"', '"ZERNIO_API_KEY"']) assert.equal(forPeople(technical), false, technical);
});
