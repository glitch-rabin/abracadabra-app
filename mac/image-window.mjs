// Lays out the window that opens with the disk image: its size, where the app and the Applications folder stand, and
// the picture behind them. Finder reads all of that from one file on the image, .DS_Store. It is written here, by
// hand: the usual way is to steer the Finder of whoever builds the release, which needs a permission and a free screen.
//
//   node mac/image-window.mjs VOLUME APP_NAME POINTER_PROGRAM      (mac/release.sh calls this)
//
// The picture is mac/image-window.png, twice the size of the window. It has to lie on the volume already, as
// .background/window.tiff.
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const WINDOW = { wide: 680, high: 430, icon: 128, app: [170, 212], folder: [510, 212] };
const TITLE_BAR = 32;

const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const utf16 = (text) => Buffer.from(text, "utf16le").swap16();
const blob = (data) => Buffer.concat([u32(data.length), data]);

/** One fact about one thing in the folder ("." is the folder itself). */
const fact = (name, id, type, value) => ({ name, id, data: Buffer.concat([u32(name.length), utf16(name), Buffer.from(id + type, "latin1"), value]) });

/** The file itself: a small store with one page of facts, sorted by name and then by what they say. */
export function storeFile(facts) {
  const low = (text) => text.toLowerCase();
  const sorted = [...facts].sort((a, b) => (low(a.name) < low(b.name) ? -1 : low(a.name) > low(b.name) ? 1 : a.id < b.id ? -1 : 1));
  const page = Buffer.concat([u32(0), u32(sorted.length), ...sorted.map((one) => one.data)]);
  if (page.length > 4096) throw new Error("The window's layout does not fit on one page.");
  // Three blocks, each at a place that is a multiple of its own size: the header (32), the facts (4096), the map (2048).
  const HEAD = { at: 32, bits: 5 }, FACTS = { at: 4096, bits: 12 }, MAP = { at: 2048, bits: 11 };
  const head = Buffer.concat([u32(2), u32(0), u32(sorted.length), u32(1), u32(4096)]);
  const places = Buffer.alloc(1024);
  [MAP, HEAD, FACTS].forEach((block, i) => places.writeUInt32BE(block.at | block.bits, i * 4));
  // What is free, by size: the room between the blocks, and everything after them.
  const free = Array.from({ length: 32 }, () => []);
  for (let bits = 6; bits < 11; bits++) free[bits].push(2 ** bits);
  for (let bits = 13; bits < 31; bits++) free[bits].push(2 ** bits);
  const map = Buffer.concat([u32(3), u32(0), places, u32(1), Buffer.from([4]), Buffer.from("DSDB"), u32(1), ...free.map((list) => Buffer.concat([u32(list.length), ...list.map(u32)]))]);
  const file = Buffer.alloc(4 + 8192);
  file.writeUInt32BE(1, 0);
  Buffer.concat([Buffer.from("Bud1"), u32(MAP.at), u32(2048), u32(MAP.at), Buffer.from("0000100c0000008700000020b0000000".slice(0, 32), "hex")]).copy(file, 4);
  head.copy(file, 4 + HEAD.at);
  map.copy(file, 4 + MAP.at);
  page.copy(file, 4 + FACTS.at);
  return file;
}

/** A property list the way Finder keeps it. `what`: words, numbers, yes or no, and data. */
function plist(what) {
  const one = (value) => (Buffer.isBuffer(value) ? `<data>${value.toString("base64")}</data>` : typeof value === "boolean" ? `<${value}/>` : typeof value === "number" ? (Number.isInteger(value) ? `<integer>${value}</integer>` : `<real>${value}</real>`) : `<string>${value}</string>`);
  const words = `<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict>${Object.entries(what).map(([key, value]) => `<key>${key}</key>${one(value)}`).join("")}</dict></plist>`;
  return execFileSync("/usr/bin/plutil", ["-convert", "binary1", "-o", "-", "-"], { input: words });
}

export function layout({ app, alias, bookmark }) {
  const spot = ([x, y]) => blob(Buffer.concat([u32(x), u32(y), u32(0xffffffff), u32(0xffff0000)]));
  const bars = { ShowStatusBar: false, ShowToolbar: false, ShowTabView: false, ShowPathbar: false, ShowSidebar: false, ContainerShowSidebar: false, PreviewPaneVisibility: false, SidebarWidth: 180 };
  const view = { viewOptionsVersion: 1, backgroundType: 2, backgroundImageAlias: alias, backgroundColorRed: 1.0, backgroundColorGreen: 1.0, backgroundColorBlue: 1.0, gridOffsetX: 0, gridOffsetY: 0, gridSpacing: 100, arrangeBy: "none", showIconPreview: false, showItemInfo: false, labelOnBottom: true, textSize: 13, iconSize: WINDOW.icon, scrollPositionX: 0, scrollPositionY: 0 };
  return storeFile([
    fact(".", "bwsp", "blob", blob(plist({ ...bars, WindowBounds: `{{300, 240}, {${WINDOW.wide}, ${WINDOW.high + TITLE_BAR}}}` }))),
    fact(".", "icvl", "type", Buffer.from("icnv")),
    fact(".", "icvp", "blob", blob(plist(view))),
    fact(".", "pBBk", "blob", blob(bookmark)),
    fact(".", "vSrn", "long", u32(1)),
    fact(app, "Iloc", "blob", spot(WINDOW.app)),
    fact("Applications", "Iloc", "blob", spot(WINDOW.folder)),
  ]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [volume, app, pointer] = process.argv.slice(2);
  if (!pointer) { console.error("Usage: node mac/image-window.mjs VOLUME APP_NAME POINTER_PROGRAM"); process.exit(1); }
  const [alias, bookmark] = execFileSync(pointer, [path.join(volume, ".background/window.tiff")], { encoding: "utf8" }).trim().split("\n").map((line) => Buffer.from(line, "base64"));
  writeFileSync(path.join(volume, ".DS_Store"), layout({ app, alias, bookmark }));
}
