// Find my projects: the folders on this Mac that look like projects.
// It only reads the names of folders and files and when they were last changed, never what is in a file.
// Documents is looked through by default, and the folders in your home where code is often kept. Desktop and Downloads only when asked for,
// because macOS asks you before a program may look in each of those places.
import fs from "node:fs/promises";
import path from "node:path";

export const PLACES = [
  { id: "code", name: "Code folders", folders: ["Developer", "Projects", "Code", "src", "dev", "repos", "Sites", "workspace"] },
  { id: "documents", name: "Documents" },
  { id: "desktop", name: "Desktop" },
  { id: "downloads", name: "Downloads" },
];

/** Signs that a folder is a project, and how each one reads in plain words. */
const SIGNS = [
  [["package.json"], "Node"],
  [["pyproject.toml", "requirements.txt", "setup.py"], "Python"],
  [["Cargo.toml"], "Rust"],
  [["go.mod"], "Go"],
  [["Gemfile"], "Ruby"],
  [["composer.json"], "PHP"],
  [["Package.swift"], "Swift"],
  [["pom.xml", "build.gradle", "build.gradle.kts"], "Java"],
  [["CLAUDE.md", "AGENTS.md", "GEMINI.md", ".claude"], "Notes for agents"],
];
/** Folders that belong to a project or to the Mac, never projects themselves. */
const NOT_LOOKED_IN = new Set(["node_modules", "vendor", "dist", "build", "out", "target", "venv", "env", "__pycache__", "Library", "Applications", "Pictures", "Movies", "Music"]);
/** Folders that the Finder shows as one file (an app, a photo library, an Xcode project). */
const PACKAGE = /\.(app|bundle|framework|photoslibrary|xcodeproj|xcworkspace|playground|lproj|rtfd|key|pages|numbers|sketch|logicx|band|fcpbundle|imovielibrary|musiclibrary|tvlibrary|lrcat|lrdata)$/i;
/** How many folders deep to look, counted from the place itself, and how many folders to open at most. */
const DEEPEST = 3;
const MOST = 5000;

const when = async (file) => {
  try {
    return (await fs.stat(file)).mtimeMs;
  } catch {
    return 0;
  }
};

/**
 * Look through the named places of a home folder.
 * Gives back the places (looked in or not, and whether macOS said no) and the folders that look like projects, newest first.
 */
export async function findProjects({ userHome, places = ["code", "documents"] }) {
  const wanted = new Set(places);
  const budget = { left: MOST };
  const hits = [];

  /** `inside`: this folder sits inside a Git project. */
  async function inspect(dir, depth, inside = false) {
    if (budget.left-- <= 0) return;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      return; // a folder that cannot be read is passed over
    }
    const names = new Set(entries.map((entry) => entry.name));
    const git = entries.find((entry) => entry.name === ".git");
    const why = [];
    // A second working copy of a Git project keeps a small file called .git where the project itself has a folder.
    if (git) why.push(git.isDirectory() ? "Git" : "A second copy of a Git project");
    for (const [files, label] of SIGNS) if (files.some((file) => names.has(file))) why.push(label);
    if (entries.some((entry) => /\.(xcodeproj|xcworkspace)$/i.test(entry.name))) why.push("Xcode");
    // What is inside a Git project belongs to it, unless it is a Git project of its own:
    // a workspace folder is often a Git project that holds other projects.
    if (why.length && (!inside || git)) hits.push({ folder: dir, why, copy: Boolean(git && !git.isDirectory()), isGit: Boolean(git?.isDirectory()) });
    if (depth >= DEEPEST) return;
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || NOT_LOOKED_IN.has(entry.name) || PACKAGE.test(entry.name)) continue;
      await inspect(path.join(dir, entry.name), depth + 1, inside || Boolean(git));
    }
  }

  const looked = [];
  for (const { folders, ...place } of PLACES) {
    if (!wanted.has(place.id)) {
      looked.push({ ...place, looked: false, denied: false });
      continue;
    }
    let [denied, read] = [false, false];
    for (const name of folders || [place.name]) {
      const root = path.join(userHome, name);
      let entries = [];
      try {
        // One that only leads to another folder is passed over: what is in there is found where it lies.
        if (folders && !(await fs.lstat(root)).isDirectory()) continue;
        entries = await fs.readdir(root, { withFileTypes: true });
        read = true;
      } catch (err) {
        denied ||= err?.code === "EPERM" || err?.code === "EACCES"; // macOS said no. A place that is not there at all is just empty.
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith(".") || NOT_LOOKED_IN.has(entry.name) || PACKAGE.test(entry.name)) continue;
        await inspect(path.join(root, entry.name), 1);
      }
    }
    looked.push({ ...place, looked: true, denied: denied && !read });
  }

  const found = [];
  for (const hit of hits) {
    // Claude Code keeps a folder for every place it worked in, named after the path with every other character turned into a dash.
    const worked = await when(path.join(userHome, ".claude/projects", hit.folder.replace(/[^A-Za-z0-9]/g, "-")));
    const last = Math.max(await when(hit.folder), hit.isGit ? await when(path.join(hit.folder, ".git")) : 0, worked);
    found.push({
      folder: hit.folder,
      name: path.basename(hit.folder),
      where: hit.folder.startsWith(`${userHome}/`) ? `~${hit.folder.slice(userHome.length)}` : hit.folder,
      why: worked ? [...hit.why, "Claude Code worked here"] : hit.why,
      copy: hit.copy,
      lastUsed: new Date(last).toISOString(),
    });
  }
  found.sort((a, b) => (a.lastUsed < b.lastUsed ? 1 : a.lastUsed > b.lastUsed ? -1 : a.name.localeCompare(b.name)));
  return { places: looked, found, cut: budget.left <= 0 };
}
