// A provider declares what it can read. A saved query belongs to one
// connection, never to the global tool catalog or the active chat.
const day = 86400000;
const date = ms => new Date(ms).toISOString().slice(0,10);
const validDay = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) && date(Date.parse(s))===s;
const check=(ok,message)=>{if(!ok)throw Object.assign(new Error(message),{safe:true,status:400})};
const daily = {maxDays:28,datasets:[{id:"daily",title:"Daily metrics",kind:"series"}]};
export function reportSpec(provider,report) {
  return provider.reportSpec ?? (report?.metrics || ["search-console","analytics"].includes(provider.id) ? daily : null);
}
export function planReport(spec, input, now) {
  const raw = input === undefined ? {} : input;
  check(spec && raw && typeof raw==="object" && !Array.isArray(raw),"Choose a report for this source.");
  const dataset = spec.datasets.find(d=>d.id===(raw.dataset ?? spec.datasets[0].id));
  check(dataset,"Choose a supported dataset.");
  const config={dataset:dataset.id};
  let from,to;
  if (raw.from!==undefined || raw.to!==undefined) {
    from=raw.from;to=raw.to;
    check(raw.days===undefined && validDay(from) && validDay(to) && from<=to &&
      to<date(now) && Date.parse(to)-Date.parse(from)<spec.maxDays*day,
      "Choose up to "+spec.maxDays+" complete UTC days ending yesterday or earlier.");
    Object.assign(config,{from,to});
  } else {
    const days=raw.days ?? Math.min(28,spec.maxDays);
    check(Number.isInteger(days) && days>=1 && days<=spec.maxDays,"Choose a supported number of days.");
    config.days=days;
    to=date(now-day);from=date(now-days*day);
  }
  if (raw.monitor) {
    check(spec.filters && typeof raw.monitor==="string" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(raw.monitor),"Choose a valid monitor.");
    config.monitor=raw.monitor;
  }
  if (raw.model) {
    check(spec.filters && typeof raw.model==="string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:/+\-]{0,119}$/.test(raw.model),"Choose a valid model.");
    config.model=raw.model;
  }
  if (dataset.kind==="list") {
    config.limit=raw.limit ?? 10;
    check(spec.limits.includes(config.limit),"Choose a supported row limit.");
  }
  config.view=raw.view ?? (dataset.kind==="list"?"table":"chart");
  check(config.view==="table" || dataset.kind==="series" && config.view==="chart","Choose a supported view.");
  check(Object.keys(raw).every(key=>Object.hasOwn(config,key)),"Remove unsupported report settings.");
  return {config,dataset,from,to};
}
