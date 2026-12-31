// The window that opens with the disk image (mac/image-window.mjs): the file Finder reads is written by hand, so it
// is read back here the way Finder does it: from the header to the map, from the map to the page of facts.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { layout, WINDOW } from "../../mac/image-window.mjs";

function read(file) {
  const body = file.subarray(4), long = (at) => body.readUInt32BE(at);
  assert.equal(file.readUInt32BE(0), 1);
  assert.equal(body.toString("latin1", 0, 4), "Bud1");
  assert.equal(long(4), long(12), "the map's place is written twice");
  const map = long(4), block = (n) => long(map + 8 + n * 4) & ~31;
  assert.equal(body.toString("latin1", map + 8 + 1024 + 5, map + 8 + 1024 + 9), "DSDB");
  const page = block(long(block(long(map + 8 + 1024 + 9))));
  const facts = {};
  let at = page + 8;
  for (let n = long(page + 4); n > 0; n--) {
    const chars = long(at), name = Buffer.from(body.subarray(at + 4, at + 4 + chars * 2)).swap16().toString("utf16le");
    at += 4 + chars * 2;
    const id = body.toString("latin1", at, at + 4), type = body.toString("latin1", at + 4, at + 8);
    at += 8;
    const size = type === "blob" ? long(at) : 4;
    if (type === "blob") at += 4;
    facts[`${name} ${id}`] = body.subarray(at, at + size);
    at += size;
  }
  return facts;
}

test("the install window: Finder finds the app, the folder and the picture where they belong", { skip: !existsSync("/usr/bin/plutil") }, () => {
  const facts = read(layout({ app: "abracadabra.app", alias: Buffer.from("the alias"), bookmark: Buffer.from("the bookmark") }));
  assert.deepEqual(Object.keys(facts), [". bwsp", ". icvl", ". icvp", ". pBBk", ". vSrn", "abracadabra.app Iloc", "Applications Iloc"], "in the order Finder looks things up");
  const spot = (fact) => [fact.readUInt32BE(0), fact.readUInt32BE(4)];
  assert.deepEqual(spot(facts["abracadabra.app Iloc"]), WINDOW.app);
  assert.deepEqual(spot(facts["Applications Iloc"]), WINDOW.folder);
  assert.equal(facts[". pBBk"].toString(), "the bookmark");
  assert.ok(facts[". icvp"].includes("the alias"));
});

test("the picture behind it is twice the size of the window", () => {
  const png = readFileSync(new URL("../../mac/image-window.png", import.meta.url));
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [WINDOW.wide * 2, WINDOW.high * 2]);
});
