import { test } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../../server/tests/helpers.mjs";
import { fakeZernio } from "../../server/tests/fake-zernio.mjs";
import { needsTheTool, watchPage } from "./window.mjs";

test("a compact Socials board keeps drafts whole and can reveal Delivery without a trackpad", async t => {
  needsTheTool();
  const key = "stand-in-key-0001";
  const z = await fakeZernio({ key });
  t.after(() => z.stop());
  const s = await startServer({ config: { socials: { base: z.base } }, env: { ZERNIO_API_KEY: key } });
  t.after(() => s.stop());
  const project = (await s.post("/api/projects", { name: "Studio" })).body.id;
  await s.get("/api/socials");
  const text = "Which intro would you run first?";
  const post = (await s.post("/api/socials-posts", { project, text, to: ["1001", "1002"], for: "x" })).body;
  assert.ok(post.id);

  async function check() {
    const q = selector => document.querySelector(selector);
    const wait = () => new Promise(done => setTimeout(done, 40));
    const until = async (step, find) => {
      window.step = step;
      while (!find()) await wait();
      return find();
    };
    try {
      (await until("X", () => q('#net-tabs [data-net="x"]'))).click();
      await until("draft", () => q(".draft-destinations"));
      const inside = selector => {
        const { left, right, width } = q(selector).getBoundingClientRect();
        const board = q(".deck-in").getBoundingClientRect();
        const gutter = parseFloat(getComputedStyle(q(".deck-in")).paddingInlineStart);
        return width > 0 && left >= board.left + gutter - 1 && right <= board.right - gutter + 1;
      };
      const drafts = () => ["#post-new", ".post-card", "[data-post-action=edit]", "[data-post-action=remove]"].every(inside);
      const initial = drafts() && inside(".deck-ideas");
      const names = q(".draft-destinations").textContent;
      const marks = [...document.querySelectorAll(".draft-account .net-logo")].map(node => node.dataset.brand);
      q('[data-step="right"]').click();
      await until("delivery", () => q('[data-step="right"][aria-disabled="true"]') && inside('[data-list="posted"]'));
      const paired = drafts();
      q('[data-step="left"]').click();
      await until("return", () => q('[data-step="left"][aria-disabled="true"]') && inside(".deck-ideas"));
      window.result = { initial, names, marks, paired, back: drafts() };
      window.step = "done";
    } catch (err) { window.step += " / " + String(err); }
  }

  const page = await watchPage(s.base + "/?tab=socials&project=" + project, {
    size: "970x720", dir: s.dir, open: 4400, first: "void (" + check + ")()",
    read: "({step:window.step,result:window.result})",
  });
  assert.equal(page.step, "done");
  assert.deepEqual(page.result, {
    initial: true, paired: true, back: true,
    names: "To X @sam_builds and LinkedIn Sam N.", marks: ["x", "linkedin"],
  });
  assert.equal(z.posts.size, 0);
});
