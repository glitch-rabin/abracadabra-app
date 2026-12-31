import test from "node:test";
import assert from "node:assert/strict";
import { visibilityProviders } from "../integrations/visibility.mjs";

const [promptwatch] = visibilityProviders;
const token = "fixture-only-key";
const projectId = "6ba7b810-9dad-11d1-80b4-00c04fd430c8";
const from = "2026-02-01", to = "2026-02-28";
function fixture(result) {
  const calls = [];
  return { from, to, calls, async request(url, options) {
    calls.push({ url: new URL(url), ...options });
    if (result instanceof Error) throw result;
    return result;
  } };
}

test("Promptwatch queries one daily v2 series with a secret project key and optional organization context", async () => {
  assert.equal(promptwatch.id, "promptwatch");
  assert.equal(promptwatch.fields.find(f => f.id === "token").secret, true);
  assert.equal(promptwatch.fields.find(f => f.id === "projectId").optional, true);
  for (const params of [{ token }, { token, projectId: "" }, { token, projectId }]) {
    const remote = fixture([{ date: from, value: 41.25 }]);
    const report = await promptwatch.read(params, remote);
    assert.equal(remote.calls.length, 1);
    const { url, method, headers, body } = remote.calls[0];
    assert.equal(method, "GET");
    assert.equal(body, undefined);
    assert.equal(url.origin + url.pathname, "https://server.promptwatch.com/api/v2/visibility-time-series");
    assert.deepEqual(Object.fromEntries(url.searchParams), { range: "day", startDate: from, endDate: to });
    assert.deepEqual(headers, params.projectId ? { "X-API-Key": token, "X-Project-Id": projectId } : { "X-API-Key": token });
    assert.doesNotMatch(JSON.stringify(report), /fixture-only-key|18c8cfca/);
  }
});

test("Visibility retains 0–100 scores, skips missing responses and finds the latest measured day", async () => {
  const remote = fixture([
    { date: to, value: null }, { date: "2026-02-13", value: 0 },
    { date: "2026-02-25", value: 43.8 }, { date: from, value: 100 },
  ]);
  const report = await promptwatch.read({ token }, remote);
  assert.deepEqual(report.metrics, { visibility: "Visibility score" });
  assert.deepEqual(report.days, [
    { date: from, visibility: 100 }, { date: "2026-02-13", visibility: 0 }, { date: "2026-02-25", visibility: 43.8 },
  ]);
  assert.deepEqual(report.details, [{ title: "Latest score · 2026-02-25", detail: "43.8 / 100" }]);
  for (const empty of [[], [{ date: from, value: null }]]) {
    assert.deepEqual((await promptwatch.read({ token }, fixture(empty))).days, []);
  }
});

test("The daily adapter accepts one unambiguous series, provider midnights, decimal strings and matching duplicates", async () => {
  const rows = [
    { date: "2026-01-31", value: 99 }, { date: "2026-03-01", value: 29 },
    { date: from + "T00:00:00Z", value: "0" }, { date: from, value: 0 },
    { date: to + "T00:00:00.000Z", value: "42.50" }, { date: to, value: 42.5 },
    { date: "2026-02-04T00:00:00+02:00", value: 1 }, { date: "2026-02-05", value: null },
  ];
  for (const payload of [rows, { data: rows }, { series: rows }, { timeSeries: rows }]) {
    const report = await promptwatch.read({ token }, fixture(payload));
    assert.deepEqual(report.days, [
      { date: from, visibility: 0 }, { date: "2026-02-04", visibility: 1 }, { date: to, visibility: 42.5 },
    ]);
  }
});

test("A full 92-day window supports all measurements, ignores padding and preserves filters", async () => {
  const start = "2026-03-01", end = "2026-05-31";
  const points = Array.from({ length: 92 }, (_, i) => ({
    date: new Date(Date.parse(start) + i * 86400000).toISOString().slice(0, 10), value: i,
  }));
  const remote = fixture([{ date: to, value: 2 }, ...points, { date: "2026-06-01", value: 20 }]);
  const report = await promptwatch.read({ token }, {
    ...remote, from: start, to: end, config: { model: "openai/gpt-4.1", monitor: projectId },
  });
  assert.equal(report.days.length, 92);
  assert.deepEqual(report.days.at(-1), { date: end, visibility: 91 });
  assert.deepEqual(Object.fromEntries(remote.calls[0].url.searchParams), {
    range: "day", startDate: start, endDate: end, models: "openai/gpt-4.1", llmMonitorId: projectId,
  });
});

test("Bad credentials, invalid date ranges and malformed project identifiers never reach Promptwatch", async () => {
  const remote = fixture([]);
  for (const bad of [{ token: "" }, { token: "hidden\nheader" }, { token, projectId: "not-a-project" },
    { token, projectId: projectId + "\r\n" }, { token, projectId: null }]) {
    await assert.rejects(promptwatch.read(bad, remote), { safe: true });
  }
  for (const invalid of [{ from: "2026-03-01", to: "2026-06-01" }, { to: "2026-02-29" }, { from: to, to: from }, { to: to + "&other=1" }]) {
    await assert.rejects(promptwatch.read({ token }, { ...remote, ...invalid }), { safe: true });
  }
  assert.equal(remote.calls.length, 0);
});

test("Malformed points and provider errors fail closed without disclosing upstream data", async () => {
  for (const bad of [
    {}, { error: token }, null, [null], [{ date: from }], [{ date: from, value: null }, { date: from, value: 25 }],
    [{ date: "2026-01-31", value: 10 }], [{ date: "2026-02-29", value: null }],
    ...["T12:00:00Z", "T00:00:00", "T00:00:00.001Z", "T00:00:00+99:00"].map(time => [{ date: from + time, value: 5 }]),
    ...[-1, 101, NaN, Infinity, "", " ", "1e1", "101", "0x10", false, true, token].map(value => [{ date: from, value }]),
    ...[401, 403, 429, 503].map(status => Object.assign(new Error(token), { status })),
  ]) {
    await assert.rejects(promptwatch.read({ token }, fixture(bad)), error => error.safe && !error.message.includes(token));
  }
});

test("Ambiguous, partial and conflicting reports explain the failure without echoing provider fields", async () => {
  const data = [{ date: from, value: 3 }];
  for (const [bad, reason] of [
    [{ data, timeSeries: data }, /list/], [{ data, hasMore: true }, /unfinished/],
    [{ data, nextCursor: token }, /unfinished/], [{ data, error: token }, /error/],
    [{ data, success: false }, /error/], [{ data, errors: [token] }, /error/],
    [[...data, { date: from, value: "4" }], /conflicting/],
    [[{ date: from, visibility: 3 }], /date and a value/], [[{ date: token, value: 1 }], /day/],
    [Array(185).fill(data[0]), /too many/], [[{ date: "2026-01-31", value: 1 }], /outside/],
  ]) {
    await assert.rejects(promptwatch.read({ token }, fixture(bad)),
      error => error.safe && error.status === 422 && reason.test(error.message) && !error.message.includes(token));
  }
});

test("Brand performance uses only this brand, preserving counts separately from scores",async()=>{
  const point={date:from,brand:{relation:"SELF"},mentionCount:0,totalResponses:32,averageVisibility:19.8,visibilityPercentage:64};
  const other={...point,brand:{relation:"DIRECT_COMPETITOR"},mentionCount:7};
  const remote=fixture([other,point]);
  const config={dataset:"brand",monitor:projectId,model:"example"};
  const report=await promptwatch.read({token},{...remote,config});
  assert.equal(remote.calls[0].url.pathname,"/api/v2/analytics/brands/visibility-over-time");
  assert.deepEqual(Object.fromEntries(remote.calls[0].url.searchParams),{
    startDate:from,endDate:to,range:"daily",limit:"1",llmMonitorId:projectId,models:"example",
  });
  assert.deepEqual(report.days,[{date:from,visibility:19.8,mentions:0,responses:32}]);
  for(const bad of [[other],[point,{...point,totalResponses:0}],[{...point,mentionCount:null}]]){
    await assert.rejects(promptwatch.read({token},{...fixture(bad),config}),{safe:true});
  }
});
