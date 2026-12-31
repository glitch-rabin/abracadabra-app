// A stand-in for the Mac's Keychain tool (/usr/bin/security), for the checks. It keeps its items in a file in
// its own folder, so no check ever touches a real Keychain. It knows what the app uses:
//   find-generic-password -s ITEM -w     prints the item's key, or ends with 44 when there is none
//   delete-generic-password -s ITEM      takes the item away (44 when there is none)
//   -i                                   interactive mode: one command per line on its input, and there also
//                                        add-generic-password -U -a WHO -s ITEM -w KEY
// Every start is written down with the words it was started with ("asked.txt"). What is typed into interactive
// mode is written down too ("typed.txt") with the key itself left out, so a check can see that a key only ever
// came in on the tool's input, never as part of a command.
// A file "broken" in its folder makes it keep nothing, like a Keychain that refuses to save.
import fs from "node:fs";
import path from "node:path";

const [dir, ...words] = process.argv.slice(2);
const file = path.join(dir, "items.json");
const items = () => JSON.parse(fs.readFileSync(file, "utf8"));
const keep = (all) => fs.writeFileSync(file, JSON.stringify(all));
fs.appendFileSync(path.join(dir, "asked.txt"), `${words.join(" ")}\n`);

/** The value after a flag. */
const after = (list, flag) => (list.includes(flag) ? list[list.indexOf(flag) + 1] : undefined);

/** Run one command. Gives the number the real tool would end with. */
function run(list) {
  const [command] = list;
  const item = after(list, "-s");
  if (command === "find-generic-password") {
    const key = items()[item];
    if (!key) return 44;
    if (list.includes("-w")) process.stdout.write(`${key}\n`);
    return 0;
  }
  if (command === "delete-generic-password") {
    const all = items();
    if (!(item in all)) return 44;
    delete all[item];
    keep(all);
    return 0;
  }
  if (command === "add-generic-password") {
    if (fs.existsSync(path.join(dir, "broken"))) return 1;
    const all = items();
    if (item in all && !list.includes("-U")) return 45; // it is there already, and "-U" was not said
    all[item] = after(list, "-w");
    keep(all);
    return 0;
  }
  return 2;
}

/** One line of interactive mode, split the way the tool does: by spaces, with "..." keeping a value together. */
const split = (line) => [...line.matchAll(/"((?:[^"\\]|\\.)*)"|(\S+)/g)].map((found) => (found[1] !== undefined ? found[1].replace(/\\(.)/g, "$1") : found[2]));

if (words[0] === "-i") {
  let text = "";
  process.stdin.setEncoding("utf8");
  process.stdin.on("data", (chunk) => (text += chunk));
  process.stdin.on("end", () => {
    for (const line of text.split("\n").filter((one) => one.trim())) {
      const list = split(line);
      const shown = list.map((word, at) => (list[at - 1] === "-w" ? "(the key)" : word));
      fs.appendFileSync(path.join(dir, "typed.txt"), `${shown.join(" ")}\n`);
      run(list);
    }
    process.exit(0); // like the real one: interactive mode ends well whatever its commands did
  });
} else {
  process.exit(run(words));
}
