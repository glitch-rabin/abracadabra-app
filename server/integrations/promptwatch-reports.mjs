// Promptwatch v2. The caller owns credentials, project scope and the reporting window.
const monitorId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const modelId = /^[a-zA-Z0-9][a-zA-Z0-9_.:/+\-]{0,119}$/;
const monitorsError = "Promptwatch returned invalid monitor details. Try loading filters again.";
const dataError = "Promptwatch returned invalid report values. Check the report in Promptwatch.";
function check(ok, message = dataError) {
  if (!ok) throw Object.assign(new Error(message), { safe: true });
}

// https://promptwatch.com/docs/api-reference/monitors/list-monitors
export async function reportOptions(get) {
  const rows = await get("monitors");
  check(Array.isArray(rows), monitorsError);
  const seen = new Set(), names = new Map(), monitors = [];
  for (const row of rows) {
    const { id, name, models } = row || {};
    check(typeof id === "string" && monitorId.test(id) && typeof name === "string" &&
      name.trim() && Array.isArray(models) &&
      models.every(value => typeof value === "string" && modelId.test(value)), monitorsError);
    if (seen.has(id)) continue;
    seen.add(id);
    const label = name.trim().replace(/\s+/g, " ").slice(0, 150);
    names.set(label, (names.get(label) || 0) + 1);
    monitors.push({ id, label, models: [...new Set(models)] });
  }
  for (const monitor of monitors) {
    if (names.get(monitor.label) > 1) monitor.label += " · " + monitor.id;
  }
  return { monitors };
}

function metric(value, { integer = false, max = Number.MAX_SAFE_INTEGER, nullable = false } = {}) {
  if (nullable && value === null) return null;
  if (typeof value === "string" && /^\d{1,16}(?:\.\d{1,20})?$/.test(value)) value = Number(value);
  check(Number.isFinite(value) && value >= 0 && value <= max && (!integer || Number.isSafeInteger(value)));
  return value;
}

function citedPage(row) {
  // Never fetch a cited page. Keep query parameters, URL credentials and fragments out of reports.
  let url;
  try { if (typeof row?.url === "string") url = new URL(row.url); }
  catch { /* Reject below without reflecting the URL. */ }
  check(url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password,
    "Promptwatch returned an invalid page address. Check the citations in Promptwatch.");
  return {
    page: url.host + url.pathname,
    count: metric(row.count, { integer: true }),
    averageRank: metric(row.averageRank, { nullable: true }),
  };
}

function rankedPrompt(row) {
  const prompt = row?.prompt?.prompt;
  check(typeof prompt === "string" && prompt.trim(),
    "Promptwatch returned an unnamed prompt. Check the prompts in Promptwatch.");
  const counts = { integer: true, nullable: true };
  return {
    prompt: prompt.trim(),
    averageVisibility: metric(row.averageVisibility, { max: 100, nullable: true }),
    totalResponses: metric(row.totalResponses, counts),
    daysWithMentions: metric(row.daysWithMentions, counts),
    totalDays: metric(row.totalDays, counts),
  };
}

export async function readBreakdown(get, { dataset, from, to, model, monitor, limit }) {
  check(["citations", "weak-prompts", "top-prompts"].includes(dataset) &&
    [5, 10, 20, 50].includes(limit), "Choose a Promptwatch report and row limit.");
  const query = new URLSearchParams({ startDate: from, endDate: to, limit });
  if (model) query.set("models", model);
  if (monitor) query.set("llmMonitorId", monitor);
  if (dataset === "citations") {
    // https://promptwatch.com/docs/api-reference/citations/top-cited-pages
    const pages = await get("citations/top-pages?" + query);
    check(Array.isArray(pages), "Promptwatch did not return a list of cited pages.");
    return {
      label: "Promptwatch", dimension: { key: "page", label: "Page" },
      metrics: { count: "Citations", averageRank: "Average rank" },
      rows: pages.slice(0, limit).map(citedPage),
    };
  }

  // https://promptwatch.com/docs/api-reference/visibility/prompt-visibility-time-series
  // Use the ranked full-period summaries. Averaging daily scores would give quiet days equal weight.
  query.set("range", "day");
  query.set("sortDirection", dataset === "weak-prompts" ? "asc" : "desc");
  const report = await get("prompt-visibility-time-series?" + query);
  check(Array.isArray(report?.prompts), "Promptwatch did not return ranked prompt summaries.");
  return {
    label: "Promptwatch", dimension: { key: "prompt", label: "Prompt" },
    metrics: { averageVisibility: "Average visibility", totalResponses: "Responses",
      daysWithMentions: "Days with mentions", totalDays: "Total days" },
    rows: report.prompts.slice(0, limit).map(rankedPrompt),
  };
}
