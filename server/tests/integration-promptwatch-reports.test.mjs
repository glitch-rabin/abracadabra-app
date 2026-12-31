import test from "node:test";
import assert from "node:assert/strict";
import { readBreakdown, reportOptions } from "../integrations/promptwatch-reports.mjs";

const monitor = "6ba7b818-9dad-11d1-80b4-00c04fd430c8";
const other = "6ba7b819-9dad-11d1-80b4-00c04fd430c8";
const model = "openai/gpt-4.1";
const hidden = "private-metadata";
const params = { from: "2026-02-01", to: "2026-02-28", limit: 5, dataset: "citations" };
const page = { url: "https://www.example.com/guide?ref=" + hidden + "#" + hidden, count: 3, averageRank: 1.6 };
const prompt = { prompt: { prompt: "What can I use?", id: hidden }, averageVisibility: 0,
  totalResponses: 4, daysWithMentions: 0, totalDays: 28 };
const safeError = error => error.safe === true && !error.message.includes(hidden);

test("Promptwatch report filters use project monitors, keep monitor-specific models and exclude private details", async () => {
  const row = { id: monitor, name: "  North America ", models: [model, model], personaName: hidden, locationName: hidden };
  const options = await reportOptions(async path => {
    assert.equal(path, "monitors");
    return [row, row, { id: other, name: "EU", models: ["anthropic/claude-sonnet-4-20250514"] }];
  });
  assert.deepEqual(options, { monitors: [
    { id: monitor, label: "North America", models: [model] },
    { id: other, label: "EU", models: ["anthropic/claude-sonnet-4-20250514"] },
  ] });
  const sameName = await reportOptions(async () => [row, { ...row, id: other }]);
  assert.notEqual(sameName.monitors[0].label, sameName.monitors[1].label);
  assert.deepEqual(await reportOptions(async () => []), { monitors: [] });
  for (const invalid of [{ error: hidden }, [null], [{ ...row, id: hidden }],
    [{ ...row, models: [model + "&other=" + hidden] }], [{ ...row, name: " " }]]) {
    await assert.rejects(reportOptions(async () => invalid), safeError);
  }
});

test("Top citations pass the exact selected scope and show page paths without URL secrets or synthetic ranks", async () => {
  const report = await readBreakdown(async path => {
    const [endpoint, filters] = path.split("?");
    assert.equal(endpoint, "citations/top-pages");
    assert.deepEqual(Object.fromEntries(new URLSearchParams(filters)), {
      startDate: params.from, endDate: params.to, limit: "5", models: model, llmMonitorId: monitor,
    });
    return [page, { url: "https://docs.example.com", count: "0", averageRank: null, details: hidden }];
  }, { ...params, monitor, model });
  assert.deepEqual(report, {
    label: "Promptwatch", dimension: { key: "page", label: "Page" },
    metrics: { count: "Citations", averageRank: "Average rank" },
    rows: [
      { page: "www.example.com/guide", count: 3, averageRank: 1.6 },
      { page: "docs.example.com/", count: 0, averageRank: null },
    ],
  });
});

test("Prompt rankings use provider summaries and preserve zero and null independently of daily series", async () => {
  for (const [dataset, sortDirection] of [["top-prompts", "desc"], ["weak-prompts", "asc"]]) {
    const report = await readBreakdown(async path => {
      const [endpoint, filters] = path.split("?");
      assert.equal(endpoint, "prompt-visibility-time-series");
      assert.deepEqual(Object.fromEntries(new URLSearchParams(filters)), {
        startDate: params.from, endDate: params.to, limit: "10", range: "day", sortDirection,
      });
      return {
        timeSeries: [{ averageVisibility: 100, mentionCount: 50, details: hidden }],
        prompts: [prompt, { ...prompt, prompt: { prompt: "No answers" }, averageVisibility: null,
          totalResponses: 0, daysWithMentions: null }],
      };
    }, { ...params, dataset, limit: 10 });
    assert.deepEqual(report.dimension, { key: "prompt", label: "Prompt" });
    assert.deepEqual(report.rows, [
      { prompt: "What can I use?", averageVisibility: 0, totalResponses: 4, daysWithMentions: 0, totalDays: 28 },
      { prompt: "No answers", averageVisibility: null, totalResponses: 0, daysWithMentions: null, totalDays: 28 },
    ]);
    assert.doesNotMatch(JSON.stringify(report), /private-metadata/);
  }
});

test("Reports keep empty results distinct from malformed data and apply row limits locally", async () => {
  assert.deepEqual((await readBreakdown(async () => [], params)).rows, []);
  assert.deepEqual((await readBreakdown(async () => ({ prompts: [] }), { ...params, dataset: "top-prompts" })).rows, []);
  for (const limit of [5, 10, 20, 50]) {
    const report = await readBreakdown(async () => Array(limit + 1).fill(page), { ...params, limit });
    assert.equal(report.rows.length, limit);
  }
  for (const bad of [{ error: hidden }, [null], [{ ...page, url: "javascript:" + hidden }],
    [{ ...page, url: "https://user:" + hidden + "@example.com" }], [{ ...page, count: 1.1 }],
    [{ ...page, averageRank: undefined }], [{ ...page, averageRank: true }]]) {
    await assert.rejects(readBreakdown(async () => bad, params), safeError);
  }
  for (const bad of [{ error: hidden }, { timeSeries: [prompt] }, { prompts: [null] },
    { prompts: [{ ...prompt, averageVisibility: 101 }] }, { prompts: [{ ...prompt, daysWithMentions: -1 }] }]) {
    await assert.rejects(readBreakdown(async () => bad, { ...params, dataset: "weak-prompts" }), safeError);
  }
  for (const invalid of [{ dataset: "auth/validate" }, { limit: 200 }]) {
    await assert.rejects(readBreakdown(async () => assert.fail("unexpected request"), { ...params, ...invalid }), safeError);
  }
});
