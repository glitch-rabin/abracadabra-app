// Opens a page in the Mac test tool's window and reads from it. That window uses the engine
// the Mac app uses (WebKit) and never shows on screen.
// The tool is build/shell-tests: `npm run test:mac` builds it.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { asOwner, root } from "../../server/tests/helpers.mjs";

export const tool = path.join(root, "build/shell-tests");

// The old page (web/classic) is not part of every copy of the app. Where it is absent, the few checks that open
// it are skipped and the rest of their file runs.
export const hasClassic = fs.existsSync(path.join(root, "web/classic/index.html"));
export const NO_CLASSIC = !hasClassic && "the old page is not part of this copy of the app";

// A check must never be heard. The window never shows, but it plays what a page plays out loud, like any window.
// So before a page's steps run, everything it will play is turned down to nothing: a player that starts by itself
// (it is caught when it begins to load) and every call to play. Nothing else about playing changes.
const SILENT = `document.addEventListener("loadstart", (event) => { event.target.volume = 0; }, true); { const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { this.volume = 0; return play.call(this); }; } void 0;`;

/** Stops with a plain message when the tool has not been built yet. */
export function needsTheTool() {
  assert.ok(fs.existsSync(tool), "build the Mac test tool first: npm run test:mac");
}

/**
 * Open `address` in the window, run `first` in the page, keep the page open for `open` ms,
 * then give back what the expression `read` says. `dir`: a folder for the picture the tool saves.
 */
export async function watchPage(address, options) {
  return (await watchWindow(address, options)).read;
}

/**
 * The same, and also what happened to the window around the page.
 * `press`: a press of the mouse button, as a real one, before the wait: on the middle of the part of the
 * page a selector names ("#brief-open"), or at a point ("800,26": from the left, from the top); "|2" at
 * the end makes it a double press.
 * `inkIn`: parts of the page (selectors) to measure in the picture that is taken at the end.
 * Gives back { read, asked, looks, ink, mac }: `asked` is what the page asked of the window ("move": follow the
 * pointer; "double click": what a title bar does), `looks` is "dark", "light" or "as the Mac", and `ink`
 * says for each part in `inkIn` how much of it is really drawn: the share of its points that stand out
 * from its background (0: nothing is drawn there, or something lies over it).
 * The window only reaches this Mac (127.0.0.1 and localhost): what a page asks of any other address does not
 * come, and is never asked for, so a check reads nothing from a real network. `outside: true` lifts that, for a
 * look at a page that is not a check's own.
 * The page itself is always told that it is out of sight (`document.hidden`), until a check tells it otherwise:
 * what the Mac counted the window as at the end, "in sight" or "out of sight", is in `mac`, and no check
 * should depend on it.
 */
export function watchWindow(address, { first = "", open = 500, read, dir, size = "1180x800", press = "", inkIn = [], outside = false }) {
  const shot = path.join(dir, `page-${Math.random().toString(36).slice(2, 8)}.png`);
  return new Promise((resolve, reject) => {
    // A page of a check's own server is opened the way the app opens it: through a launch link, as its owner.
    execFile(tool, ["look", asOwner(address), shot, size, `${SILENT} ${first}`, String(open), `JSON.stringify(${read})`], { timeout: 60_000, env: { ...process.env, PRESS: press, INK_IN: inkIn.join("|"), LOOK_OUTSIDE: outside ? "1" : "" } }, (err, stdout) => {
      if (err) return reject(new Error(`the page could not be opened: ${err.message}\n${stdout}`));
      try {
        // A tool that was built before the window was kept on this Mac says nothing about it: it lets a page reach anything.
        assert.equal(/^the window reaches: (.*)$/m.exec(stdout)?.[1], outside ? "other addresses too" : "this Mac only", "the window of a check only reaches this Mac. Build the Mac test tool again: npm run test:mac");
        assert.equal(/^page errors: (.*)$/m.exec(stdout)?.[1], "[]", "the page ran without errors");
        resolve({
          read: JSON.parse(/^after the wait: (.*)$/m.exec(stdout)?.[1]),
          asked: JSON.parse(/^the window was asked: (.*)$/m.exec(stdout)?.[1] || "[]"),
          looks: /^the window looks: (.*)$/m.exec(stdout)?.[1] || "",
          mac: /^the Mac counted the window as: (.*)$/m.exec(stdout)?.[1] || "",
          ink: Object.fromEntries(inkIn.map((part) => [part, Number(new RegExp(`^ink in ${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: (.*)$`, "m").exec(stdout)?.[1])])),
        });
      } catch (problem) {
        reject(new Error(`${problem.message}\n${stdout}`));
      }
    });
  });
}
