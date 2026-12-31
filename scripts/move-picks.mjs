// One move, once: older versions wrote your picks (an agent's model, its effort, its other switches, an agent you
// added) into the project's crosstalk.config.json. They belong with your data. This reads what your config file
// holds on top of the one the app comes with, and says what it would keep in <data folder>/settings.json.
// With --write it writes that file. It never changes the config file: put that back yourself afterwards
// (git restore crosstalk.config.json), or keep it; picks in settings.json lie over it either way.
//
//   node scripts/move-picks.mjs --from YOUR_CONFIG --comes-with THE_APPS_CONFIG [--home DATA_FOLDER] [--write]
//
// Do it while the app does nothing, and restart the app's server afterwards.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeWhole } from "../server/write.mjs";

const PICKS = ["model", "effort", "settings"];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Your picks: what `yours` holds on top of what the app `comesWith`. Laid over what was `kept` before, if anything. */
export function picksOf(yours, comesWith, kept = {}) {
  const known = new Map((comesWith.agents || []).map((def) => [def.id, def]));
  const agents = { ...(kept.agents || {}) };
  const added = [...(kept.added || [])];
  for (const def of yours.agents || []) {
    const start = known.get(def.id);
    if (!start) {
      if (!added.some((one) => one.id === def.id)) added.push(def);
      continue;
    }
    const picks = Object.fromEntries(PICKS.filter((key) => def[key] !== undefined && !same(def[key], start[key])).map((key) => [key, def[key]]));
    if (Object.keys(picks).length) agents[def.id] = { ...picks, ...(agents[def.id] || {}) }; // what is kept already wins: it is newer
  }
  return { agents, added };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const flag = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : "");
  const [from, comesWith] = [flag("--from"), flag("--comes-with")];
  if (!from || !comesWith) {
    console.error("usage: node scripts/move-picks.mjs --from YOUR_CONFIG --comes-with THE_APPS_CONFIG [--home DATA_FOLDER] [--write]");
    process.exit(2);
  }
  // A tool for a machine from before: its data folder is the old one unless another is named.
  const home = flag("--home") || process.env.ABRACADABRA_HOME || process.env.CROSSTALK_HOME || path.join(os.homedir(), ".crosstalk");
  const file = path.join(home, "settings.json");
  const read = (name) => JSON.parse(fs.readFileSync(name, "utf8"));
  const kept = fs.existsSync(file) ? read(file) : {};
  const next = picksOf(read(from), read(comesWith), kept);
  for (const [id, picks] of Object.entries(next.agents)) console.log(`${id}: ${Object.entries(picks).map(([key, value]) => `${key} ${JSON.stringify(value)}`).join(", ")}`);
  for (const def of next.added) console.log(`an agent you added: ${def.id} (${def.name || def.id})`);
  if (!Object.keys(next.agents).length && !next.added.length) console.log("nothing to move: your config holds nothing on top of the one the app comes with");
  if (process.argv.includes("--write")) {
    fs.mkdirSync(home, { recursive: true });
    writeWhole(file, `${JSON.stringify(next, null, 2)}\n`);
    console.log(`written to ${file}`);
  } else console.log(`(not written: add --write to keep this in ${file})`);
}
