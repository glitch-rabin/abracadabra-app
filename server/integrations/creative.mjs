// Fixed GET endpoints for account metadata, catalog summaries and API usage.
// Never download media, generate assets, crawl sites or read CRM records here.
function fail(message) {
  throw Object.assign(new Error(message), { safe: true });
}

function text(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  return value.replace(/\p{C}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 130) || fallback;
}

function amount(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function list(rows, label, fallback, item) {
  if (!Array.isArray(rows)) return null;
  const details = rows.slice(0, 10).map(item);
  if (details.some(row => !row?.title || !row.detail)) return null;
  return { label: details.length ? label : fallback, details };
}

function provider({ id, name, asset, group, docs, help, field = "API key", url, auth, denied, summarize }) {
  return {
    id, name, asset, group, docs, help,
    fields: [{ id: "token", type: "password", secret: true, label: field, placeholder: "Paste your " + field.toLowerCase() }],
    async read({ token }, { request }) {
      if (typeof token !== "string" || !/^[\x21-\x7e]{8,8192}$/.test(token))
        fail("Paste the key or token alone, without a prefix or spaces.");
      const headers = auth ? auth(token) : { Authorization: "Bearer " + token };
      let data;
      try {
        data = await request(url, { method: "GET", headers });
      } catch (error) {
        if (error?.status === 429) fail(name + " reached its request limit. Try syncing later.");
        if (error?.status >= 500) fail(name + " is temporarily unavailable. Try syncing later.");
        fail(denied);
      }
      if (!data || data.error || data.success === false) fail(denied);
      const report = summarize(data);
      if (!report) fail(name + " returned an incomplete response. Check access and try syncing again.");
      return report;
    },
  };
}

const elevenlabs = provider({
  id: "elevenlabs", name: "ElevenLabs", asset: "elevenlabs.png", group: "Audio and voice",
  docs: "https://elevenlabs.io/docs/api-reference/voices/search",
  help: "Allow read access to Voices. Sync lists up to ten available voices and categories without creating audio.",
  url: "https://api.elevenlabs.io/v2/voices?page_size=10",
  auth: token => ({ "xi-api-key": token }),
  denied: "Check the ElevenLabs key and its Voices read permission.",
  summarize: data => list(data.voices, "Available voices", "No voices available", voice => ({
    title: text(voice?.name), detail: text(voice?.category, "Voice"),
  })),
});

const runway = provider({
  id: "runway", name: "Runway", asset: "runway.png", group: "Video and motion",
  docs: "https://docs.dev.runwayml.com/api/",
  help: "Use a Runway developer key to see the API credit balance and monthly credit limit for its organization.",
  url: "https://api.dev.runwayml.com/v1/organization",
  auth: token => ({ Authorization: "Bearer " + token, "X-Runway-Version": "2024-11-06" }),
  denied: "Check the Runway developer key and its API organization access.",
  summarize(data) {
    if (!amount(data.creditBalance)) return null;
    const details = [{ title: "Available credits", detail: String(data.creditBalance) }];
    if (amount(data.tier?.maxMonthlyCreditSpend))
      details.push({ title: "Monthly credit limit", detail: String(data.tier.maxMonthlyCreditSpend) });
    return { label: "Runway API organization", details };
  },
});

const firecrawl = provider({
  id: "firecrawl", name: "Firecrawl", asset: "firecrawl.svg", group: "Research and enrichment",
  docs: "https://docs.firecrawl.dev/api-reference/endpoint/credit-usage",
  help: "Read the team’s remaining credits and plan allowance. This connection never starts a crawl or search.",
  url: "https://api.firecrawl.dev/v2/team/credit-usage",
  denied: "Check that the Firecrawl API key belongs to a team with credit usage access.",
  summarize({ data }) {
    if (!amount(data?.remainingCredits)) return null;
    const details = [{ title: "Remaining credits", detail: String(data.remainingCredits) }];
    if (amount(data.planCredits)) details.push({ title: "Plan credits", detail: String(data.planCredits) });
    return { label: "Team credit usage", details };
  },
});

const attio = provider({
  id: "attio", name: "Attio", asset: "attio.svg", group: "Sales and CRM",
  field: "Access token", docs: "https://docs.attio.com/rest-api/endpoint-reference/objects/list-objects",
  help: "Use a token with object_configuration:read to list up to ten workspace object types. No contacts or deals are downloaded.",
  url: "https://api.attio.com/v2/objects",
  denied: "Check the Attio token and its object_configuration:read scope.",
  summarize: result => list(result.data, "Workspace object types", "No object types found", object => ({
    title: text(object?.plural_noun), detail: text(object?.api_slug, "Object"),
  })),
});

const fal = provider({
  id: "fal", name: "fal", asset: "fal.png", group: "Image and video generation",
  docs: "https://fal.ai/docs/platform-apis/v1/models/usage", field: "Billing API key",
  help: "Use a BILLING key to list up to ten model usage estimates from the past 24 hours. Each row is an estimate for an individual model and day.",
  url: "https://api.fal.ai/v1/models/usage?limit=10&timeframe=day&bound_to_timeframe=false",
  auth: token => ({ Authorization: "Key " + token }),
  denied: "Check the fal key. The BILLING preset includes usage, key and user read permissions.",
  summarize(data) {
    if (!Array.isArray(data.time_series)) return null;
    const details = [];
    for (const series of data.time_series) {
      if (!Array.isArray(series?.results) || typeof series.bucket !== "string" || !/^\d{4}-\d\d-\d\d/.test(series.bucket)) return null;
      for (const row of series.results) {
        const title = text(row?.endpoint_id);
        const total = row?.cost_total ?? row?.cost;
        if (!title || !amount(total) || !/^[A-Z]{3}$/.test(row?.currency)) return null;
        details.push({ title, detail: series.bucket.slice(0,10) + " · " + String(total) + " " + row.currency });
        if (details.length === 10) break;
      }
      if (details.length === 10) break;
    }
    return { label: details.length ? "Estimated usage by model" : "No usage in this period", details };
  },
});

const vimeo = provider({
  id: "vimeo", name: "Vimeo", asset: "vimeo.png", group: "Video and motion",
  field: "Access token", docs: "https://developer.vimeo.com/api/libraries/examples",
  help: "Use an authenticated personal access token to list up to ten videos and their durations. Video files stay on Vimeo.",
  url: "https://api.vimeo.com/me/videos?per_page=10&fields=name,duration",
  denied: "Check that your Vimeo token is authenticated for the account you want to read.",
  summarize: result => list(result.data, "Account videos", "No videos found", video => ({
    title: text(video?.name), detail: amount(video?.duration) ? String(video.duration) + " seconds" : "Video",
  })),
});

export const creativeProviders = [elevenlabs, runway, firecrawl, attio, fal, vimeo];
