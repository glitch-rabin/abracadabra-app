// Read-only reports. Hosts, filters and requested columns are fixed here. The
// shared transport handles timeouts, redirect rejection and response limits.
import { setTimeout as pause } from "node:timers/promises";

const day = 86400000;
const tokenField = (label) => ({id:"token", label, type:"password", secret:true, placeholder:"Paste your " + label.toLowerCase()});
const incomplete = "The provider returned an incomplete report. Sync again.";
function requireValue(ok, message = incomplete) {
  if (!ok) throw Object.assign(new Error(message), {safe:true});
}
function iso(stamp) { return new Date(stamp).toISOString().slice(0,10); }
function start(date) {
  const ms = Date.parse(date + "T00:00:00Z");
  requireValue(typeof date === "string" && Number.isFinite(ms) && iso(ms) === date);
  return ms;
}
function period(from, to) {
  const first = start(from), end = start(to) + day;
  requireValue(end > first && end - first <= day * 31);
  return {first, end};
}
function numeric(raw, decimal = false) {
  requireValue(typeof raw === "number" || (typeof raw === "string" && /^\d+(?:\.\d+)?$/.test(raw)));
  const n = Number(raw);
  requireValue(Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER && (decimal || Number.isInteger(n)));
  return n;
}
// Some APIs omit days with no activity. Fill only gaps in a complete result.
// Never combine repeated rows or treat malformed counts as zeros.
function daily(from, to, metrics, rows) {
  const {first, end} = period(from, to);
  const dates = new Map();
  const keys = Object.keys(metrics);
  for (let t=first; t<end; t+=day) dates.set(iso(t), {date:iso(t),...Object.fromEntries(keys.map(k=>[k,0]))});
  const seen = new Set();
  for (const [date, ...values] of rows) {
    requireValue(dates.has(date) && !seen.has(date) && values.length === keys.length);
    seen.add(date);
    keys.forEach((key,i)=>{ dates.get(date)[key] = numeric(values[i], key === "spend"); });
  }
  return [...dates.values()];
}
async function fetchReport(request, url, token, denied, payload) {
  requireValue(typeof token === "string" && /^[\x21-\x7e]{8,8192}$/.test(token), "Enter a valid token without spaces or line breaks.");
  const headers = {Authorization:"Bearer " + token};
  let result;
  try {
    result = await request(url, payload ? {
      method:"POST", headers:{...headers,"Content-Type":"application/json"}, body:JSON.stringify(payload),
    } : {method:"GET", headers});
  } catch (error) {
    if (error?.status === 429) requireValue(false, "The provider has reached its request limit. Try again later.");
    if (error?.status >= 400 && error?.status < 500) requireValue(false, denied);
    requireValue(false, "Couldn’t reach the reporting service. Try again later.");
  }
  requireValue(result && typeof result === "object" && !result.error && !result.errors?.length);
  return result;
}

const posthog = {
  id:"posthog", name:"PostHog", asset:"posthog.svg", group:"Growth",
  docs:"https://posthog.com/docs/sql#query-api",
  help:"Use a personal API key with Query read access to this project. Event and pageview totals use UTC.",
  fields:[
    {id:"region",label:"Cloud region",type:"text",options:["US","EU"],placeholder:"US"},
    {id:"projectId",label:"Project ID",type:"text",placeholder:"12345"},
    tokenField("Personal API key"),
  ],
  async read({region,projectId,token},{request,from,to}) {
    requireValue(["US","EU"].includes(region), "Choose US or EU for your PostHog region.");
    requireValue(typeof projectId === "string" && /^[1-9]\d{0,17}$/.test(projectId), "Enter your numeric PostHog project ID.");
    const {end} = period(from,to);
    // No user-supplied SQL. Both dates are validated before interpolation.
    const sql = [
      "SELECT toString(toDate(toTimeZone(timestamp, 'UTC'))) AS event_day,",
      "count(), countIf(event = '$pageview') FROM events",
      "WHERE timestamp >= toDateTime('" + from + " 00:00:00', 'UTC')",
      "AND timestamp < toDateTime('" + iso(end) + " 00:00:00', 'UTC')",
      "GROUP BY event_day ORDER BY event_day LIMIT 32",
    ].join(" ");
    const raw = await fetchReport(request,"https://" + region.toLowerCase() + ".posthog.com/api/projects/" + projectId + "/query/",token,
      "Check the PostHog region, project ID and Query read permission.",{query:{kind:"HogQLQuery",query:sql}});
    requireValue(Array.isArray(raw.results) && raw.results.every(Array.isArray) && !raw.hasMore);
    const metrics = {events:"Events", pageviews:"Pageviews"};
    return {label:"Project " + projectId + " · " + region,metrics,days:daily(from,to,metrics,raw.results)};
  },
};

const plausible = {
  id:"plausible", name:"Plausible", asset:"plausible.png", group:"Growth",
  docs:"https://plausible.io/docs/stats-api",
  help:"Use a Stats API key for the team that owns this site. Daily totals use your site’s timezone.",
  fields:[{id:"site",label:"Site domain",type:"text",placeholder:"example.com"},tokenField("Stats API key")],
  async read({site,token},{request,from,to}) {
    period(from,to);
    requireValue(typeof site === "string" && site.length<=253 && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(site),
      "Enter a domain such as example.com, without a URL path.");
    site = site.toLowerCase();
    const metrics = {visits:"Visits",pageviews:"Pageviews"};
    const raw = await fetchReport(request,"https://plausible.io/api/v2/query",token,"Check the Plausible site domain and the team’s Stats API access.",
      {site_id:site,date_range:[from,to],metrics:Object.keys(metrics),dimensions:["time:day"]});
    requireValue(Array.isArray(raw.results));
    const rows = raw.results.map(r=>{
      requireValue(Array.isArray(r?.dimensions) && r.dimensions.length===1 && Array.isArray(r.metrics));
      return [r.dimensions[0],...r.metrics];
    });
    return {label:site,metrics,days:daily(from,to,metrics,rows)};
  },
};

const hubspot = {
  id:"hubspot", name:"HubSpot", asset:"hubspot.png", group:"Sales and CRM",
  docs:"https://developers.hubspot.com/docs/api-reference/search/guide",
  help:"Use a private app token with crm.objects.contacts.read. Counts new contacts by creation date in UTC, up to 5,000 per sync.",
  fields:[tokenField("Private app token")],
  async read({token},{request,from,to}) {
    const {first,end} = period(from,to);
    const url = "https://api.hubapi.com/crm/v3/objects/contacts/search";
    const filterGroups = [{filters:[
      {propertyName:"createdate",operator:"GTE",value:String(first)},
      {propertyName:"createdate",operator:"LT",value:String(end)},
    ]}];
    const counts = new Map(), seen = new Set();
    let total, after;
    // Read only the creation time and use transient record IDs to detect
    // unstable pagination. No contact records cross the provider boundary.
    for (let page=0; page<25; page++) {
      if (page) await pause(220); // CRM Search allows up to five requests per second.
      const raw = await fetchReport(request,url,token,"Check your HubSpot private app token and Contacts read scope.",
        {filterGroups,properties:["createdate"],limit:200,...(after && {after})});
      const n = numeric(raw.total);
      requireValue(n<=5000, "This project has over 5,000 new contacts in the reporting period. No partial count was saved.");
      total ??= n;
      requireValue(total === n && Array.isArray(raw.results) && raw.results.length<=200);
      for (const record of raw.results) {
        requireValue(typeof record?.id === "string" && record.id && !seen.has(record.id));
        seen.add(record.id);
        const stamp = record.properties?.createdate;
        requireValue(typeof stamp === "string" && /^\d{4}-\d\d-\d\dT/.test(stamp));
        const ms = Date.parse(stamp);
        requireValue(ms>=first && ms<end);
        counts.set(iso(ms),(counts.get(iso(ms)) || 0)+1);
      }
      const cursor = raw.paging?.next?.after;
      if (cursor == null) break;
      requireValue(seen.size < total && raw.results.length && numeric(cursor)>Number(after || 0));
      after = String(cursor);
    }
    requireValue(seen.size===total);
    const metrics={contacts:"New contacts"};
    return {label:"Contacts · UTC",metrics,days:daily(from,to,metrics,counts)};
  },
};

const meta = {
  id:"meta-ads", name:"Meta Ads", asset:"meta.webp", group:"Growth",
  docs:"https://developers.facebook.com/docs/marketing-api/insights/",
  help:"Use an access token with ads_read for this ad account. Reporting uses the account’s currency and timezone.",
  fields:[{id:"accountId",label:"Ad account ID",type:"text",placeholder:"act_123456789"},tokenField("Access token")],
  async read({accountId,token},{request,from,to}) {
    period(from,to);
    requireValue(typeof accountId==="string" && /^(?:act_)?[1-9]\d{0,23}$/.test(accountId), "Enter a numeric Meta ad account ID.");
    const id=accountId.replace(/^act_/,"");
    const query = new URLSearchParams({
      level:"account",time_increment:"1",time_range:JSON.stringify({since:from,until:to}),
      fields:"account_currency,date_start,date_stop,spend,impressions,clicks",limit:"100",
    });
    const url="https://graph.facebook.com/v27.0/act_" + id;
    const denied="Check your ad account ID, token expiry and ads_read permission.";
    const raw=await fetchReport(request,url+"/insights?"+query,token,denied);
    requireValue(Array.isArray(raw.data) && !raw.paging?.next);
    const currency=raw.data.length ? raw.data[0]?.account_currency : (await fetchReport(request,url+"?fields=currency",token,denied)).currency;
    requireValue(typeof currency==="string" && /^[A-Z]{3}$/.test(currency));
    const rows = raw.data.map(item=>{
      requireValue(item?.date_start===item?.date_stop && item?.account_currency===currency);
      return [item.date_start,item.spend,item.impressions,item.clicks];
    });
    const metrics = {spend:"Ad spend",impressions:"Impressions",clicks:"Clicks"};
    const days=daily(from,to,metrics,rows);
    const details=[];
    const sum = key=>days.reduce((n,d)=>n+d[key],0);
    const clicks = sum("clicks"), impressions = sum("impressions");
    if (impressions) details.push({title:"Click-through rate",detail:(clicks*100/impressions).toFixed(2)+"%"});
    if (clicks) details.push({title:"Cost per click",detail:currency+" "+(sum("spend")/clicks).toFixed(2)});
    return {label:"Ad account · "+id.slice(-4),metrics,days,currency,details};
  },
};

export const directProviders = [posthog, plausible, meta, hubspot];
