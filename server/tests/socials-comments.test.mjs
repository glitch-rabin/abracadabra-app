// Comments written by agents, for the LinkedIn desk (server/socials-writers.mjs): a comment on someone's post, to
// post under it yourself on LinkedIn.
// - It is asked like a draft: in the "Drafts" chat, as a message of yours for one agent.
// - The answer is a comment, kept by the post's address: no draft comes of it, and nothing is posted.
// - Another take replaces it. It stays when the app starts again.
// - Your receipts: true things from your work, one a line, that an agent may use for facts about you (a starter
//   stands in until you keep your own). An answer in the three kinds of before 8 Dec 2026 (receipt, step, question)
//   is still kept as three choices. What is asked now, your voice and the check for giveaways of generated text
//   have their own checks: server/tests/socials-voice.test.mjs.
// Checked on a private server with free stand-in agents and a stand-in for ScrapeCreators on this Mac: nothing goes
// online, nothing is billed, nothing is posted.
// Run with: npm test
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { startServer, fakeAgent } from "./helpers.mjs";
import { fakeScrapeCreators, LINKEDIN } from "./fake-scrapecreators.mjs";
import { RECEIPTS_STARTER } from "../voice.mjs";

const SC_KEY = "stand-in-key-0001";
const COMMENT = "same surprise here, the handoffs were the slow part for us and we fixed the queue before we touched the model.";
const KINDS = { receipt: "we had the same surprise: our pilot cut first replies from 4 hours to 9 minutes, and the team only trusted it after week two.", step: "the step most pilots skip: name one person who owns the handoffs before the agent goes live.", question: "what changed for the humans on the team after week six: fewer tickets, or different ones?" };
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let sc;
let s;
let log;
let column;
let items;

before(async () => {
  sc = await fakeScrapeCreators({ key: SC_KEY });
  s = await startServer({
    config: { feeds: { scrapecreators: { base: sc.base } } },
    env: { SCRAPECREATORS_API_KEY: SC_KEY },
    agents: (dir) => {
      log = (id) => path.join(dir, `${id}.jsonl`);
      return [
        fakeAgent("claude", log("claude"), { says: `Here it is.\n\n\`\`\`\n${COMMENT}\n\`\`\`` }),
        // One that answers the way it is asked: three kinds, as JSON in a code block.
        fakeAgent("kinds", log("kinds"), { says: "Three takes.\n\n```json\n" + JSON.stringify(KINDS) + "\n```" }),
        fakeAgent("nofit", log("nofit"), { says: "```json\n" + JSON.stringify({ ...KINDS, receipt: "" }) + "\n```" }),
        fakeAgent("codex", log("codex"), { says: "```\nanother angle: what did the pilot cost per ticket?\n```" }),
        fakeAgent("empty", log("empty"), { says: "```\n```" }),
      ];
    },
  });
  column = (await s.post("/api/feeds-columns", { kind: "linkedin-search", query: "ai agents" })).body.column.id;
  assert.equal((await s.post(`/api/feeds-columns/${column}/refresh`)).status, 200);
  items = (await s.get("/api/feeds")).body.columns.find((one) => one.id === column).items;
});
after(async () => {
  await s?.stop();
  await sc?.stop();
});

const desk = async () => (await s.get("/api/socials-writers")).body;
const ask = (fields) => s.post("/api/socials-writers", fields);
const told = (id) => s.prompts(log(id)).map((blocks) => blocks.filter((block) => block.type === "text").map((block) => block.text).join("\n")).at(-1) || "";
/** Wait until a request is over: gone (its comment is there) or failed. Gives the failed one back. */
async function over(id, ms = 8000) {
  for (const from = Date.now(); Date.now() - from < ms; ) {
    const request = (await desk()).requests.find((one) => one.id === id);
    if (!request) return null;
    if (request.state === "failed") return request;
    await sleep(25);
  }
  throw new Error(`the request did not end in time: ${JSON.stringify((await desk()).requests)}`);
}

test("your receipts: one true thing a line, kept as you wrote them, without empty lines or the same one twice", async () => {
  assert.deepEqual((await s.get("/api/socials-receipts")).body, { receipts: RECEIPTS_STARTER, starter: true }, "the starter, until you keep your own");
  const long = "x".repeat(400);
  const saved = await s.post("/api/socials-receipts", { receipts: "  Cut onboarding from 3 days to 4 hours with one agent.  \n\nRan GTM for a seed startup to its first 40 customers.\nCut onboarding from 3 days to 4 hours with one agent.\n" + long });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { receipts: ["Cut onboarding from 3 days to 4 hours with one agent.", "Ran GTM for a seed startup to its first 40 customers.", "x".repeat(300)], starter: false });
  assert.deepEqual((await s.post("/api/socials-receipts", { receipts: Array.from({ length: 50 }, (_, n) => `Receipt ${n}`) })).body.receipts.length, 40, "forty at the most");
  assert.equal((await s.post("/api/socials-receipts", { receipts: 7 })).status, 400);
  await s.post("/api/socials-receipts", { receipts: ["Cut onboarding from 3 days to 4 hours with one agent."] });
});

test("an answer with the three kinds is kept as three choices, the receipt first; one with no fitting receipt leaves it out", async () => {
  const asked = await ask({ agent: "kinds", for: "linkedin", column, item: items[1].id, as: "comment" });
  assert.equal(await over(asked.body.request.id), null);
  assert.match(told("kinds"), /My receipts, true things from my work\. These are the only facts about me you may use:\n- Cut onboarding from 3 days to 4 hours with one agent\./);
  let comment = (await desk()).comments.find((one) => one.key === items[1].url);
  assert.deepEqual(comment.options, [{ kind: "receipt", text: KINDS.receipt }, { kind: "step", text: KINDS.step }, { kind: "question", text: KINDS.question }]);
  assert.equal(comment.text, KINDS.receipt, "the first choice is the comment's words");
  const nofit = await ask({ agent: "nofit", for: "linkedin", column, item: items[1].id, as: "comment" });
  assert.equal(await over(nofit.body.request.id), null);
  comment = (await desk()).comments.find((one) => one.key === items[1].url);
  assert.deepEqual(comment.options.map((one) => one.kind), ["step", "question"]);
});

test("a comment is asked in the Drafts chat; the answer is kept by the post's address, and no draft comes of it", async () => {
  const before = (await s.get("/api/socials")).body.posts.length;
  const item = items[0];
  const asked = await ask({ agent: "claude", for: "linkedin", column, item: item.id, as: "comment" });
  assert.equal(asked.status, 200);
  assert.equal(asked.body.request.as, "comment");
  assert.equal(await over(asked.body.request.id), null);
  assert.match(told("claude"), /Draft a comment for me on this post on LinkedIn\. I post it under the post myself\./);
  assert.match(told("claude"), new RegExp(`> ${item.text.split("\n")[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  const { comments } = await desk();
  const mine = comments.filter((one) => one.key === item.url);
  assert.equal(mine.length, 1);
  const { at, made, ...rest } = mine[0];
  // An answer without the three kinds is one comment.
  assert.deepEqual(rest, { key: item.url, text: COMMENT, options: [{ kind: "comment", text: COMMENT }], by: "claude", for: "linkedin", about: { network: "linkedin", kind: "post", url: item.url, text: item.text, author: { name: item.author.name, handle: "" } } });
  assert.ok(Date.parse(at) > Date.now() - 60_000);
  assert.ok(made.room && made.message, "it says where it was written");
  assert.equal((await s.get("/api/socials")).body.posts.length, before, "no draft, nothing posted");
});

test("another take replaces the comment, an answer without one fails with why, and comments stay when the app starts again", async () => {
  const item = items[0];
  const again = await ask({ agent: "codex", for: "linkedin", column, item: item.id, as: "comment" });
  assert.equal(await over(again.body.request.id), null);
  let { comments } = await desk();
  assert.deepEqual(comments.filter((one) => one.key === item.url).map((one) => [one.key, one.by, one.text]), [[item.url, "codex", "another angle: what did the pilot cost per ticket?"]]);
  const empty = await ask({ agent: "empty", for: "linkedin", column, item: items[1].id, as: "comment" });
  const failed = await over(empty.body.request.id);
  assert.equal(failed.error, "Empty wrote nothing that could be a comment. Open the chat, or ask again.");
  await s.restart();
  ({ comments } = await desk());
  assert.deepEqual(comments.filter((one) => one.key === item.url).map((one) => [one.key, one.text]), [[item.url, "another angle: what did the pilot cost per ticket?"]]);
  assert.deepEqual((await s.get("/api/socials-receipts")).body, { receipts: ["Cut onboarding from 3 days to 4 hours with one agent."], starter: false }, "your receipts stay too");
});
