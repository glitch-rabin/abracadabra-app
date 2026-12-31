import assert from "node:assert/strict";
import { lstatSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { catalog, columns, sampleConnected, sampleInstalled } from "../web/ui/tool-catalog.js";

const byId = new Map(catalog.map(tool => [tool.id, tool]));

test("catalog groups and tools have unique labels and complete workflows", () => {
  const groups = columns.flat();
  assert.equal(new Set(groups.map(group => group.title)).size, groups.length);
  for (const { title, tools } of groups) {
    assert.match(title, /\S/);
    if (title !== "Custom") assert.ok(tools.length, title);
  }
  assert.deepEqual(catalog, groups.flatMap(group => group.tools));
  assert.equal(byId.size, catalog.length, "duplicate tool ID");
  assert.equal(new Set(catalog.map(tool => tool.name)).size, catalog.length, "duplicate name");
  for (const tool of catalog) {
    assert.match(tool.id, /^[a-z0-9_-]+$/);
    for (const field of ["name", "route", "read", "action"]) {
      assert.match(tool[field], /\S/, `${tool.id} needs ${field}`);
    }
    assert.notEqual(tool.read, tool.action, tool.id);
  }
});

test("preview fixtures only reference known tools and connected Mac apps are installed", () => {
  for (const ids of [sampleInstalled, sampleConnected]) {
    assert.equal(new Set(ids).size, ids.length, "duplicate fixture ID");
    for (const id of ids) assert.ok(byId.has(id), id);
  }
  for (const id of sampleInstalled) assert.equal(byId.get(id).route, "Mac app", id);
  for (const id of sampleConnected) {
    if (byId.get(id).route === "Mac app") assert.ok(sampleInstalled.includes(id), id);
    assert.notEqual(id, "computer", "computer use requires explicit opt-in");
  }
});

test("brand assets resolve locally and SVGs contain no active content or external references", () => {
  for (const { id, asset } of catalog) {
    if (id === "computer" && !asset) continue; // Built-in control uses a UI glyph.
    assert.match(asset, /^[a-z0-9_-]+\.(svg|png|webp|ico)$/, id);
    const file = new URL(`../web/icons/tools/${asset}`, import.meta.url);
    const stat = lstatSync(file);
    assert.ok(stat.isFile() && stat.size > 0, asset);
    if (!asset.endsWith(".svg")) continue;
    const svg = readFileSync(file, "utf8");
    assert.match(svg, /<svg\b/i, asset);
    assert.doesNotMatch(svg, /<(?:[\w-]+:)?(?:script|foreignObject)\b|\son\w+\s*=|javascript:|<!ENTITY|<\?xml-stylesheet|@import/i, asset);
    // Gradients and masks may link to an element inside the same SVG.
    assert.doesNotMatch(svg, /\b(?:href|src)\s*=(?!\s*["']#)|\burl\((?!\s*["']?#)/i, asset);
  }
});
