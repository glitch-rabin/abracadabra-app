// What a file is, judged by its bytes, and the names it gets. Run with: npm test
import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanName, describe, diskName } from "../files.mjs";
import { png } from "./helpers.mjs";

const u16be = (n) => [n >> 8, n & 255];
const u16le = (n) => [n & 255, n >> 8];
const u24le = (n) => [n & 255, (n >> 8) & 255, n >> 16];
const ascii = (text) => [...Buffer.from(text, "latin1")];

test("a PNG says how wide and high it is", () => {
  assert.deepEqual(describe(png(40, 30)), { kind: "picture", type: "image/png", ext: ".png", w: 40, h: 30 });
});

test("a GIF says how wide and high it is", () => {
  const gif = Buffer.from([...ascii("GIF89a"), ...u16le(320), ...u16le(200), 0, 0, 0]);
  assert.deepEqual(describe(gif), { kind: "picture", type: "image/gif", ext: ".gif", w: 320, h: 200 });
});

test("a JPEG says how wide and high it is, past the parts that come first", () => {
  const app0 = [0xff, 0xe0, ...u16be(16), ...ascii("JFIF\0"), 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const frame = [0xff, 0xc0, ...u16be(17), 8, ...u16be(600), ...u16be(800), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1];
  const jpeg = Buffer.from([0xff, 0xd8, ...app0, ...frame, 0xff, 0xd9]);
  assert.deepEqual(describe(jpeg), { kind: "picture", type: "image/jpeg", ext: ".jpg", w: 800, h: 600 });
});

test("a WebP says how wide and high it is, in each of its three forms", () => {
  const riff = (kind, body) => Buffer.from([...ascii("RIFF"), 0, 0, 0, 0, ...ascii("WEBP"), ...ascii(kind), 0, 0, 0, 0, ...body]);
  const big = riff("VP8X", [0, 0, 0, 0, ...u24le(1280 - 1), ...u24le(720 - 1)]);
  assert.deepEqual(describe(big), { kind: "picture", type: "image/webp", ext: ".webp", w: 1280, h: 720 });
  const lossy = riff("VP8 ", [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(640), ...u16le(480)]);
  assert.deepEqual({ w: describe(lossy).w, h: describe(lossy).h }, { w: 640, h: 480 });
  const bits = (100 - 1) | ((50 - 1) << 14);
  const lossless = riff("VP8L", [0x2f, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >> 24) & 255]);
  assert.deepEqual({ w: describe(lossless).w, h: describe(lossless).h }, { w: 100, h: 50 });
});

test("a picture cut short is still a picture, just without a size", () => {
  const stub = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
  assert.deepEqual(describe(stub), { kind: "picture", type: "image/jpeg", ext: ".jpg" });
});

test("text is text whatever it is called; bytes that are not text are a plain file", () => {
  assert.deepEqual(describe(Buffer.from("héllo, wörld\n"), "notes.MD"), { kind: "text", type: "text/plain", ext: ".md" });
  assert.deepEqual(describe(Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2]), "report.pdf"), { kind: "file", type: "application/pdf", ext: ".pdf" });
  assert.deepEqual(describe(Buffer.from([0xff, 0xfe, 0xfd]), "blob"), { kind: "file", type: "application/octet-stream", ext: "" });
});

test("the name you see loses folders and odd characters, and stays short", () => {
  assert.equal(cleanName("../../etc/passwd"), "passwd");
  assert.equal(cleanName("C:\\Users\\me\\shot.png"), "shot.png");
  assert.equal(cleanName("  .hidden\u0000name.txt "), "hiddenname.txt");
  assert.equal(cleanName(""), "file");
  assert.equal(cleanName(undefined), "file");
  const long = cleanName(`${"a".repeat(300)}.png`);
  assert.equal(long.length, 120);
  assert.ok(long.endsWith(".png"));
});

test("the name on disk starts with the id and uses plain characters only", () => {
  assert.equal(diskName("f0123456789abcdef", "Screenshot 2026-11-18 at 14.02.11.png", ".png"), "f0123456789abcdef-Screenshot-2026-11-18-at-14.02.11.png");
  assert.equal(diskName("f0123456789abcdef", "naïve café.txt", ".txt"), "f0123456789abcdef-nai-ve-cafe.txt");
  assert.equal(diskName("f0123456789abcdef", "写真.png", ".png"), "f0123456789abcdef.png");
  assert.equal(diskName("f0123456789abcdef", "run.sh;rm x", ".sh;rm x"), "f0123456789abcdef-run");
});
