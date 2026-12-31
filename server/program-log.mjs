// What an agent program writes beside its answers (its errors, its chatter), kept in <data folder>/logs/ID.log so a
// problem can be looked at. A program can print what it was started with, or an address with a key in it: what looks
// like a key, a token or a password is taken out before a line is kept. Only you can read the files.
import fs from "node:fs";
import path from "node:path";
import { redact } from "./memory.mjs";

// The names a key goes by. "tokens" is none of them: that is how many were used.
const NAMES = "api[-_ ]?key|access[-_ ]?key|auth(?:orization)?|bearer|cookie|credential|passw(?:or)?d|secret|signature";
// Behind such a name and a ":" or "=": in quotes, all of it up to the quote that closes it (or the end of the line).
// Without quotes, up to the next space.
const behind = (names, flags) => new RegExp(`((?:${names})\\\\?["']?\\s*[:=]\\s*(?:(?:bearer|basic)\\s+)?)(?:(\\\\?["'])(?:(?!\\2)(?:\\\\.|[^\\n])){6,}|[^\\s"',]{6,})`, flags);
const NAMED = behind(`(?:${NAMES})s?|token`, "gi");
// STRIPE_KEY=, GITHUB_PAT=, DB_PASS=: the names people give such a setting, whatever stands before.
const SETTING = behind("(?:\\b|_)(?:key|pat|pass|passphrase|pwd)", "gi");
// stripeKey=, privateKey: but never "monkey:". (Names that end in Token or Secret are found by NAMED.)
const CAMEL = behind("[a-z0-9]Key", "g");
// Behind a name and a space alone stand ordinary words, as in "token expired yesterday". So only what looks like a
// key: twelve or more of the characters keys are made of, a letter and a digit among them, and not the path of a file.
const LOOSE = new RegExp(`((?:${NAMES}|token)s?["']?(?:\\s*[:=]\\s*|\\s+)["']?)(?![/~])(?=[\\w.~+/-]*\\d)(?=[\\w.~+/-]*[a-z])[\\w.~+/-]{12,}=*`, "gi");
// A cookie header holds one value after the other, up to the end of its line. (One in quotes is found by NAMED.)
const COOKIES = /((?:set-)?cookie\s*[:=]\s*)(?![\s"'\\])[^\n]{6,}/gi;
const IN_QUERY = /([?&][^=&\s]*(?:key|sig|signature|secret|token|password|passphrase)=)[^&\s"']+/gi;
// Up to the last "@" before the host: a password can hold one. The name before the ":" can be empty.
const IN_ADDRESS = /([a-z][a-z0-9+.-]*:\/\/)(?:[^\s/]*:[^\s/]*|[^\s/@]{16,})@/gi;
const SLACK = /(hooks\.slack\.com\/)[^\s"']+/gi; // the address is the key
const GOOGLE = /\bAIza[0-9A-Za-z_-]{30,}/g;

/** A line of a program, without what looks like a key. */
export const withoutKeys = (text) => redact(String(text).replace(IN_ADDRESS, "$1[left out]@").replace(GOOGLE, "[left out: looks like a key]").replace(SLACK, "$1[left out]").replace(IN_QUERY, "$1[left out]").replace(COOKIES, "$1[left out]").replace(NAMED, "$1$2[left out]").replace(SETTING, "$1$2[left out]").replace(CAMEL, "$1$2[left out]").replace(LOOSE, "$1[left out]"));

const LONGEST = 16_000; // a line this long is kept in pieces
const HELD_BACK = 500; // the end of such a piece waits for the next one: a key can go on there

/**
 * Where a line that is too long can be cut: at a place where its two parts, each looked at by itself, are kept as the
 * whole would be. So nothing that is left out of the whole is let through because the cut went through it, or between
 * a name and its key. 0: there is no such place.
 */
function cutAt(line) {
  const near = line.slice(-12_000);
  const whole = withoutKeys(near);
  const places = [...near.slice(0, -HELD_BACK).matchAll(/[\s,;}](?=[^\s,;}])/g)].slice(-60).reverse();
  const found = places.find(({ index }) => withoutKeys(near.slice(0, index + 1)) + withoutKeys(near.slice(index + 1)) === whole);
  return found ? line.length - near.length + found.index + 1 : 0;
}

/**
 * `folder`: the logs folder. Gives write(id, chunk): what a program wrote, in whatever pieces it comes. With null
 * for a chunk, the program ended: its last words are kept too. They often say why it ended.
 */
export function programLogs(folder) {
  const open = new Map(); // id -> what has come of a line that is not over yet
  const skipping = new Set(); // the ones in the middle of a line that could not be cut anywhere: its rest is left out
  const file = (id) => path.join(folder, `${id}.log`);
  // Written before anything else goes on: two that are under way at once can land in the other order.
  const keep = (id, text) => {
    try {
      fs.appendFileSync(file(id), withoutKeys(text), { mode: 0o600 });
    } catch {
      // a log that cannot be written stops nothing
    }
  };
  return function write(id, chunk) {
    if (!open.has(id)) {
      // One from before this was kept for you alone is closed to others now.
      try {
        fs.chmodSync(file(id), 0o600);
      } catch {
        // there is none yet
      }
    }
    // A key can be cut in two by the way a program's words arrive. So a line is looked at when it is whole.
    const over = chunk === null;
    let text = (open.get(id) || "") + (over ? "" : chunk);
    if (skipping.has(id)) {
      const next = text.indexOf("\n");
      text = next < 0 ? "" : text.slice(next + 1);
      if (next >= 0 || over) skipping.delete(id);
    }
    const end = text.lastIndexOf("\n") + 1;
    let rest = text.slice(end);
    if (end) keep(id, text.slice(0, end));
    if (!over && rest.length > LONGEST) {
      const cut = cutAt(rest);
      keep(id, cut ? `${rest.slice(0, cut)}\n` : "[left out: a line too long to look through]\n");
      if (!cut) skipping.add(id);
      rest = cut ? rest.slice(cut) : "";
    }
    if (over && rest) keep(id, `${rest}\n`);
    open.set(id, over ? "" : rest);
  };
}
