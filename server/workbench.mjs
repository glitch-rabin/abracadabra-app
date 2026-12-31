// Workbench answers and delivery previews are local, including in the desktop
// app. This module never calls a provider, opens an app or sends a post.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { report as growthReport, money as growthMoney, number as growthNumber } from "../web/ui/growth-report.js";

const directions = ["A", "B", "C"];
const previewAgents = ["codex", "claude", "hermes", "grok"];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function check(condition, message, status = 400) {
  if (!condition) throw Object.assign(new Error(message), { status });
}
function oneOf(value, values, name) {
  check(values.includes(value), "Choose a valid " + name + ".");
  return value;
}
function words(value, limit, name, optional = false) {
  if (value === undefined && optional) return "";
  check(typeof value === "string" && (optional || value.trim()) && !value.includes("\0"), "Enter " + name + ".");
  check(value.length <= limit, "Keep " + name + " under " + (limit + 1) + " characters.");
  return value.trim();
}
function skillId(value) {
  check(typeof value === "string" && /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,99}$/.test(value), "Choose a valid skill.");
  return value;
}

function initial(projectId, sample) {
  const rows = sample ? [
    { direction: "A", adId: "MP-41", spend: 480, leads: 24, qualified: 12 },
    { direction: "B", adId: "MP-54", spend: 480, leads: 48, qualified: 6 },
  ] : [];
  return {
    projectId, version: 0, request: sample ? "new" : "dismissed", crm: true,
    rows, initialRows: structuredClone(rows), imported: false, direction: "A", brief: "", evidence: null, crew: null,
    turns: [], revisions: [], selected: null, approved: null, draft: null, receipt: null, receipts: [],
    verdict: "", finding: "", searchBrief: "", rechecked: false, skills: [], workflow: false, log: [],
  };
}

function metrics({ spend, leads, qualified }, allowMissing = false) {
  check(Number.isFinite(spend) && spend >= 0 && spend <= 1e9 && Math.round(spend * 100) / 100 === spend, "Spend must be a non-negative amount in pounds and pence.");
  check(Number.isInteger(leads) && leads >= 0 && leads <= 1e9, "Leads must be a non-negative whole number.");
  check((allowMissing && qualified === null) || (Number.isInteger(qualified) && qualified >= 0 && qualified <= leads), "Qualified leads must be between zero and total leads.");
  return { spend, leads, qualified };
}

// One row per ad for the reporting period. Identical repeats are harmless.
// Conflicting data for the same placement requires a correction at import.
function reportRows(input) {
  check(Array.isArray(input) && input.length && input.length <= 500, "Import between 1 and 500 rows.");
  const rows = new Map();
  for (const row of input) {
    check(isObject(row), "Expected an ad row.");
    const adId = words(row.adId, 100, "an ad ID");
    const direction = oneOf(row.direction, directions, "direction");
    const item = { direction, adId, ...metrics(row, true) };
    check(!rows.has(adId) || same(rows.get(adId), item), "Conflicting rows for the same ad. Resolve them before importing.", 409);
    rows.set(adId, item);
  }
  return [...rows.values()];
}

// Reconcile each saved baseline independently. Never silently substitute fresh
// counts for the numbers the creative was based on.
function reportKey(work) {
  return createHash("sha256").update(JSON.stringify([work.crm,work.rows])).digest("hex");
}

function refreshEvidence(work) {
  const rows = new Map(work.rows.map(row => [row.adId, row]));
  const key = reportKey(work);
  for (const t of work.turns) if (t.reportKey) t.stale = t.reportKey !== key;
  for (const { evidence } of [work, ...work.revisions]) {
    if (evidence) evidence.stale = work.crm !== evidence.crm || !same(rows.get(evidence.row.adId), evidence.row);
  }
}

function recordResult(work, payload) {
  const entry = work.receipts.find(item => item.id === payload.receipt);
  check(entry && entry.id === work.receipt?.id && entry.revision === work.selected, "Choose the delivered revision for this result.", 409);
  const placement = words(payload.placement, 100, "a placement ID");
  const { days } = payload;
  check(Number.isInteger(days) && days >= 1 && days <= 365, "Use a reporting window of 1 to 365 whole days.");
  const counts = metrics(payload);
  const previous = entry.result;
  if (previous && same({ placement, ...counts, days, needsReview: previous.needsReview }, previous)) return;
  if (placement !== previous?.placement) {
    const baseline = work.revisions.find(r => r.id === entry.revision)?.evidence;
    check(baseline?.row.adId !== placement && !work.rows.some(row => row.adId === placement), "Enter the new placement ID, separate from the baseline report.", 409);
    check(!work.receipts.some(r => r !== entry && (r.result?.placement === placement || r.pastPlacements?.includes(placement))), "This placement belongs to another receipt.", 409);
    if (previous) entry.pastPlacements = [...new Set([...(entry.pastPlacements || []), previous.placement])];
  }
  entry.result = { placement, ...counts, days, needsReview: Boolean(entry.verdict) };
  work.receipt = entry;
  return previous ? "Corrected the manually entered placement result" : "Added a manually entered placement result";
}

const money = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP", minimumFractionDigits: 0, maximumFractionDigits: 2 });
function compareReport(work, sample) {
  if (!work.rows.length) return [
    "There are no placements in this project yet. Import spend and lead counts for the same period in Growth.",
    "Choose a qualifying event and a measurement window before comparing designs.",
    "Keep the current design as a control and record the placement ID of each test.",
  ];
  const groups = directions.map((id) => {
    const rows = work.rows.filter((r) => r.direction === id);
    const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
    const cost = sum("spend");
    const leads = sum("leads");
    const qualified = work.crm && rows.every((r) => r.qualified !== null) ? sum("qualified") : null;
    return {
      name: sample ? ({ A: "Editorial", B: "Transit route", C: "Sketch ticket" })[id] : "Direction " + id,
      cost, leads, qualified, cpl: leads ? cost / leads : null, cpq: qualified ? cost / qualified : null, count: rows.length,
    };
  }).filter((g) => g.count);
  const facts = groups.map((g) => g.name + " spent " + money.format(g.cost) + " for " + g.leads + " leads" +
    (g.cpl === null ? "" : " (" + money.format(g.cpl) + " each)") +
    (g.qualified === null ? "." : ", with " + g.qualified + " qualified" + (g.cpq === null ? "." : " at " + money.format(g.cpq) + " each."))).join(" ");
  const sorted = groups.slice().sort((a, b) => a.cpq - b.cpq);
  const uncertain = groups.some((g) => g.qualified === null) ? "Qualification data is incomplete. Hold the decision until the matching CRM results are available."
    : groups.length < 2 ? "Only one direction has data. Add another comparable placement before selecting a control."
    : groups.some((g) => !g.qualified) ? "At least one direction has no qualified leads. Confirm the reporting window before comparing unit costs."
    : sorted[0].cpq === sorted[1].cpq ? "The lowest qualified costs are tied. Collect more evidence before choosing a control." : "";
  const recommendation = uncertain || sorted[0].name + " has the lowest observed cost per qualified lead. Keep it as the control for a headline test.";
  return [
    facts + " " + recommendation,
    "Check the audience mix, tracking coverage and time allowed for leads to qualify. " + (uncertain || "These placements differ in several ways, so the results alone cannot explain which creative choice caused the difference."),
    uncertain || "Keep the offer, audience, destination and call to action fixed. Try one new headline against " + sorted[0].name + " and measure cost per qualified lead after both groups mature.",
  ];
}

// A Growth handoff compares individual ads. Keep the same denominator, fallback
// and peer as the current report, even when multiple ads share one direction.
function compareAd(model) {
  const { selected, peer, metric, unit, label, rate, reading, warning } = model;
  const facts = (row) => {
    const count = row[metric];
    const cost = count ? " at " + growthMoney(rate(row)) + " per " + unit : "";
    return label(row) + " spent " + growthMoney(row.spend) + " for " + growthNumber(count) + " " + unit + (count === 1 ? "" : "s") + cost + ".";
  };
  const guidance = model.quality ? "Check the CRM match rate and time allowed for leads to qualify." :
    "Check qualification rates before moving budget. Cheaper leads may convert less often.";
  const next = peer && selected[metric] ? "Test one new headline at equal spend with the same audience, offer and destination." :
    "Collect results for two comparable ads in the same reporting window before choosing a control.";
  return [
    [warning, facts(selected), peer && facts(peer), reading, guidance].filter(Boolean).join(" "),
    label(selected) + " · Compare cost per " + unit + " across matched audiences and tracking windows. " + guidance,
    label(selected) + " · Measure cost per " + unit + ". " + next,
  ];
}

// Deliberately bounded, deterministic local previews. No user-provided
// instructions become a command, a permission change or a provider request.
function turn(work, payload, sample, agents) {
  const question = words(payload.question, 6000, "a question");
  const mode = oneOf(payload.mode, ["one", "compare", "swarm"], "mode");
  const lead = oneOf(payload.agent, agents, "lead agent");
  const workerCount = { one: 0, compare: 1, swarm: 2 }[mode];
  const workers = payload.workers === undefined
    ? agents.filter((id) => id !== lead).slice(0, workerCount)
    : payload.workers;
  check(Array.isArray(workers) && workers.length === workerCount, "Choose the right number of agents for this mode.");
  for (const worker of workers) oneOf(worker, agents, "worker");
  const people = [lead, ...workers];
  check(new Set(people).size === people.length, "Choose different agents for each role.");
  const skill = payload.skill === "" || payload.skill == null ? "" : skillId(payload.skill);
  check(!work.skills.includes(skill), "Enable this skill in the current project first.", 409);
  const direction = oneOf(payload.direction ?? work.direction, directions, "direction");
  let focus = null;
  if (payload.adId != null) {
    focus = work.rows.find(r => r.adId === payload.adId && r.direction === direction);
    check(focus, "The selected ad has changed. Open the latest report in Growth.", 409);
  }
  let comparison;
  if (payload.metric != null) {
    const metric = oneOf(payload.metric, ["leads", "qualified"], "performance metric");
    check(focus, "Choose an ad before comparing a performance metric.");
    comparison = growthReport(work, sample, { ad: focus.adId, leads: metric === "leads" });
  }
  // An explicit playbook determines the task even if the question quotes copy
  // from an earlier report or a different playbook.
  const topic = ["headline","visibility","linkedin","performance","follow-up"].includes(skill) ? skill :
    comparison ? "performance" : question;
  const notes = comparison ? compareAd(comparison) : compareReport(work, sample && !work.imported);
  if (work.receipt && work.verdict && /\b(previous decision|follow-up)\b/i.test(topic)) {
    const next = {
      Repeat: "Use the same copy for a second audience. Compare costs across matched periods.",
      Change: "Revise one element while keeping the original as a control.",
      Retire: "Keep this result in the project history and explore another direction.",
      Inconclusive: "Collect matched placement and CRM data before making a decision.",
    }[work.verdict];
    notes[0] = "Your decision for the " + work.receipt.network + " draft was “" + work.verdict + "”. " + next;
    notes[1] = work.finding ? "Check this finding against new evidence — “" + work.finding + "”" : "Keep a note of the data supporting this decision.";
    const result = work.receipt.result;
    notes[2] = result
      ? "The manually entered placement recorded " + result.leads + " leads over " + result.days + " days. Confirm the link to this creative before drawing conclusions."
      : "The simulated post has no attributed performance. Record a separate placement ID for the next test.";
    if (result?.needsReview) notes[0] = "The recorded results changed after your last decision. Review the finding before planning a follow-up.";
  } else if (/\b(seo|geo|search|queries|citation[s]?|visibility|rankings?|who ships)\b/i.test(topic)) {
    const guidance = sample ? (work.rechecked
      ? "The second sample cites Margin Press in both completed answers. Check referral quality before crediting the page update."
      : "Paperworks appears in the London shipping answer. Verify minimum quantities and delivery dates before updating the team order page.")
      : "Compare one landing page across matched dates, devices and regions. Keep Search Console results separate from sampled AI answers.";
    notes[0] = guidance + (work.searchBrief ? " " + work.searchBrief : "");
    notes[1] = "Inspect the cited source behind each answer. A brand mention is different from a citation or a verified referral.";
    notes[2] = "Draft a factual answer to a missing buyer question. Record its URL after publication and repeat the same sample later.";
  } else if (/\b(headline|copy|social|linkedin|script|draft|ugc|hook|rewrite|poster)s?\b/i.test(topic)) {
    const chosen = work.revisions.find((revision) => revision.id === work.selected);
    const basis = chosen ? "Use “" + chosen.headline + "” as the control." : "Keep the selected design as the control.";
    const proposal = sample ? "Try “A notebook for every desk.” Keep “Pocket the idea.” as the call to action." : "Describe one concrete benefit for the buyer and keep the call to action fixed.";
    notes[0] = basis + " " + proposal;
    notes[1] = "Try one concrete use case in the opening line. Keep the same audience and proof so the next comparison has a clear variable.";
    notes[2] = "Compare the revised headline side by side with the control. Review the exact export and destination before preparing a post.";
  }
  const answers = people.map((agent, i) => ({
    agent, text: (mode === "swarm" ? ["Analysis · ", "Review · ", "Next step · "][i] : "") + notes[i],
  }));
  const tracked = Boolean(focus) || !/\b(seo|geo|search|visibility|headline|copy|linkedin|draft|social|follow-up)\b/i.test(topic);
  return { id: randomUUID(), simulated: true, question, mode, skill, answers, chosen: null, direction,
    adId: focus?.adId ?? null, ...(comparison && { metric: comparison.metric }),
    evidenceVersion: work.version, reportKey: tracked ? reportKey(work) : null, stale: false };
}

function selectRevision(work, revision) {
  const id = revision?.id ?? null;
  if (id === work.selected) return;
  work.selected = id;
  if (revision) {
    work.direction = revision.direction;
    work.brief = revision.brief ?? "";
    work.evidence = structuredClone(revision.evidence ?? null);
  }
  work.approved = null;
  work.draft = null;
  work.receipt = work.receipts.find((r) => r.revision === id) || null;
  work.verdict = work.receipt?.verdict ?? "";
  work.finding = work.receipt?.finding ?? "";
}

function apply(work, type, p, at, sample, agents) {
  switch (type) {
    case "request":
      work.request = oneOf(p.status, ["new", "accepted", "dismissed", "snoozed", "done"], "request status");
      return "Request " + work.request;
    case "crm":
    case "workflow":
      check(typeof p.enabled === "boolean", "Choose an enabled state.");
      work[type] = p.enabled;
      return type === "crm" ? (p.enabled ? "Included CRM results" : "Excluded CRM results") : (p.enabled ? "Saved the workflow" : "Unpinned the workflow");
    case "crew":
      if (p.agents === null) {
        work.crew = null;
        return "Forgot the saved crew";
      }
      check(Array.isArray(p.agents) && p.agents.length === 3 && new Set(p.agents).size === 3, "Choose three different agents.");
      for (const agent of p.agents) oneOf(agent, agents, "crew member");
      work.crew = [...p.agents];
      return "Saved the project crew";
    case "skills":
      check(Array.isArray(p.disabled) && p.disabled.length <= 100, "Choose skills to disable.");
      work.skills = [...new Set(p.disabled.map(skillId))].sort();
      return "Updated project skills";
    case "import": {
      const rows = reportRows(p.rows);
      if (rows.length === work.rows.length && rows.every((r) => work.rows.some((current) => same(r, current)))) return;
      work.rows = rows;
      work.imported = true;
      return "Imported " + rows.length + " placements";
    }
    case "restore":
      work.rows = work.initialRows;
      work.imported = false;
      return "Restored the original report";
    case "brief": {
      const direction = oneOf(p.direction, directions, "direction");
      const text = words(p.text, 6000, "a brief");
      if (p.turn != null) {
        const origin = work.turns.find(t=>t.id===p.turn);
        check(origin?.answers[origin.chosen]?.text.slice(0,6000).trim()===text && (origin.direction ?? direction)===direction &&
          (origin.adId ?? null)===(p.adId ?? null), "Choose an answer from this project.", 409);
        check(!origin.stale, "The report changed. Ask again using the current figures.", 409);
      }
      let evidence = null;
      if (p.adId != null) {
        const adId = words(p.adId, 100, "an ad ID");
        const row = work.rows.find(r => r.adId === adId && r.direction === direction);
        check(row, "Choose an ad in this direction from the current report.", 409);
        if (work.brief === text && work.evidence && !work.evidence.stale && same(work.evidence.row, row)) return;
        evidence = { row: { ...row }, crm: work.crm, version: work.version, stale: false };
      }
      if (work.direction !== direction) selectRevision(work, null);
      work.direction = direction;
      work.brief = text;
      work.evidence = evidence;
      return "Updated the brief for direction " + direction;
    }
    case "search":
      work.searchBrief = words(p.text, 6000, "a search brief");
      work.rechecked = false;
      return "Prepared a search brief";
    case "recheck":
      check(work.searchBrief, "Prepare a search brief first.", 409);
      work.rechecked = true;
      return "Recorded a simulated search recheck";
    case "turn":
      work.turns.push(turn(work, p, sample, agents));
      return { one: "Previewed a local answer", compare: "Compared two local previews", swarm: "Simulated a swarm locally" }[p.mode];
    case "choose": {
      const answer = work.turns.find((t) => t.id === p.turn);
      check(answer && Number.isInteger(p.index) && answer.answers[p.index], "Choose an answer in this project.");
      answer.chosen = p.index;
      return "Chose the " + answer.answers[p.index].agent + " answer";
    }
    case "revise": {
      const direction = oneOf(p.direction, directions, "direction");
      const headline = words(p.headline, 240, "a headline");
      const note = words(p.note, 2000, "a note", true);
      const shape = oneOf(p.shape, ["4:5", "1:1", "9:16"], "shape");
      const parent = p.parent ?? null;
      const previous = work.revisions.find(r => r.id === parent && r.direction === direction);
      check(parent === null || previous, "Choose a parent revision in this direction.");
      const source = work.direction === direction ? work : previous;
      const revision = { id: randomUUID(), direction, headline, note, shape, parent, createdAt: at,
        brief: source?.brief ?? "", evidence: structuredClone(source?.evidence ?? null) };
      work.revisions.push(revision);
      selectRevision(work, revision);
      return "Created revision " + work.revisions.length + " of the project";
    }
    case "select": {
      const revision = work.revisions.find((r) => r.id === p.id);
      check(revision, "Select a revision in this project.");
      selectRevision(work, revision);
      return "Selected direction " + revision.direction;
    }
    case "approve":
      check(work.selected && work.selected === p.id, "Only the selected revision can be approved.", 409);
      work.approved = work.selected;
      return "Approved direction " + work.direction + " for drafting";
    case "draft":
    case "publish": {
      const network = oneOf(p.network, ["linkedin", "x", "instagram", "tiktok"], "network");
      const revision = p.revision;
      check(revision && revision === work.selected && revision === work.approved, "Approve this exact revision before continuing.", 409);
      const text = words(p.text, 10000, "post copy");
      const draft = { revision, network, text };
      if (work.receipt) {
        check(work.receipt.network === network && work.receipt.text === text, "This revision already has a receipt. Create a new revision first.", 409);
        return;
      }
      if (type === "draft") {
        work.draft = draft;
        return "Saved a " + network + " draft";
      }
      check(same(work.draft, draft), "Review and save the current draft before recording a delivery.", 409);
      work.receipt = { ...draft, id: randomUUID(), createdAt: at, simulated: true };
      work.receipts.push(work.receipt);
      return "Simulated delivery to " + network + " locally";
    }
    case "result":
      return recordResult(work, p);
    case "verdict": {
      check(work.receipt && work.receipt.revision === work.selected, "Record a simulated delivery first.", 409);
      work.verdict = oneOf(p.verdict, ["Repeat", "Change", "Retire", "Inconclusive"], "verdict");
      work.finding = words(p.finding, 4000, "a finding", true);
      const entry = work.receipts.find((item) => item.id === work.receipt.id);
      Object.assign(entry, { verdict: work.verdict, finding: work.finding });
      if (entry.result) entry.result.needsReview = false;
      work.receipt = entry;
      return "Recorded the decision “" + work.verdict + "”";
    }
    default:
      check(false, "Unknown workbench action.");
  }
}

// A private, single-use file alongside the destination keeps replacement atomic.
// The shared writer defaults to 0644, which is unsuitable for this project data.
function savePrivate(file, text) {
  const temporary = file + "." + randomUUID() + ".tmp";
  const fd = fs.openSync(temporary, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, text);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}

function decode(text, projectId, live) {
  // Reject incomplete or foreign data instead of starting over and overwriting it.
  const invalid = "Invalid workbench storage.";
  let work;
  try { work = JSON.parse(text); } catch { check(false, invalid, 500); }
  check(work?.projectId === projectId && Number.isSafeInteger(work.version) && work.version >= 0 &&
    ["log", "rows", "initialRows", "turns", "revisions", "receipts", "skills"].every(key => Array.isArray(work[key])) &&
    work.version === work.log.length && directions.includes(work.direction) &&
    typeof work.crm === "boolean" && typeof work.imported === "boolean" && typeof work.brief === "string", invalid, 500);
  if (live) {
    check(work.schemaVersion === 1 && work.localOnly === true && work.request === "dismissed" &&
      !work.initialRows.length && work.imported === Boolean(work.rows.length) &&
      work.turns.every(t => t?.simulated === true && Array.isArray(t.answers)) &&
      work.receipts.every(r => r?.simulated === true) &&
      (work.receipt === null || work.receipts.some(r => same(r, work.receipt))), invalid, 500);
    if (work.rows.length) {
      try { check(same(reportRows(work.rows), work.rows), invalid, 500); }
      catch { check(false, invalid, 500); }
    }
  }
  work.crew ??= null;
  work.evidence ??= null;
  return work;
}

export function createWorkbench({ home, store, live = false, agentIds = previewAgents }) {
  const root = path.join(home, live ? "desktop-workbench" : "workbench");
  const file = (id) => path.join(root, id + ".json");
  const sample = (projectId) => !live && store.projects.get(projectId).name.startsWith("Margin Press");
  function read(projectId) {
    const project = store.projects.get(projectId);
    check(project && typeof projectId === "string" && /^[a-zA-Z0-9_-]+$/.test(projectId), "No such project.", 404);
    try {
      const dir = fs.lstatSync(root);
      check(dir.isDirectory() && (!live || !(dir.mode & 0o077)), "Expected private workbench storage.", 500);
      const source = file(projectId);
      const entry = fs.lstatSync(source);
      check(entry.isFile() && entry.nlink === 1 && (!live || !(entry.mode & 0o077)), "Invalid workbench file.", 500);
      const fd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
      try { return decode(fs.readFileSync(fd, "utf8"), projectId, live); }
      finally { fs.closeSync(fd); }
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      const work = initial(projectId, sample(projectId));
      return live ? { ...work, schemaVersion: 1, localOnly: true } : work;
    }
  }

  // A single local process owns this directory. Read, compare and commit without
  // yielding. Conflicts never overwrite a newer review from another open tab.
  function act(projectId, body) {
    const work = read(projectId);
    check(isObject(body) && Number.isSafeInteger(body.version), "A workspace version is required.");
    check(body.version === work.version, "This project changed in another tab. Refresh and try again.", 409);
    const { type, payload = {} } = body;
    check(isObject(payload), "Invalid action data.");
    const before = JSON.stringify(work);
    const at = new Date().toISOString();
    check(!live || !["request", "recheck"].includes(type), "This sample action is unavailable on desktop.", 400);
    const label = apply(work, type, payload, at, sample(projectId), agentIds);
    if (["crm", "import", "restore"].includes(type)) refreshEvidence(work);
    if (JSON.stringify(work) === before) return work;
    work.log.push({ type, label, at });
    work.version++;
    const serialized = JSON.stringify(work);
    check(Buffer.byteLength(serialized) <= 8 * 1024 * 1024, "This project has reached its local workbench storage limit.", 413);
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    savePrivate(file(projectId), serialized);
    return work;
  }
  return { read, act };
}
