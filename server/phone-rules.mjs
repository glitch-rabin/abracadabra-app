// What a paired phone with the narrow pass may do (server/index.mjs; the link itself is server/phone.mjs).
//
// A phone is easy to lose, and on a home network its link is plain HTTP. So it gets a chat and nothing around it:
// read the chats, start one, write, attach, stop an agent, answer what an agent asks. Where agents work, what they
// always read (a project's brief, what they know about you), what they remember, keys, parts, the Studio, posts and
// files of a project stay on the Mac.
//
// Every list here says what is allowed. An address, a field or an event nobody thought of is refused.

/** The addresses, in the shape the server names them ("GET rooms/:id/messages"). */
const MAY = new Set([
  // what the page needs to come up, and to hear what happens
  "GET state", "GET events", "GET version", "GET parts", "GET plans", "GET swarms", "GET wallpaper", "GET search",
  "GET agents/:id/icon", "GET programs/:id/icon", "GET agents/:id/models", "GET projects/:id/icon",
  // chats
  "GET rooms/:id/messages", "GET rooms/:id/context", "GET rooms/:id/details", "GET rooms/:id/hive",
  "GET rooms/:id/files/:id", "GET rooms/:id/files/:id/text",
  "GET rooms/:id/artifact", // only what an answer in that chat shows: see shownIn
  "GET rooms/:id/messages/:id/page",
  "POST rooms", "POST rooms/:id", "POST rooms/:id/messages", "POST rooms/:id/stop", "POST rooms/:id/files",
  "POST rooms/:id/files/:id/remove", "POST rooms/:id/pick", "POST rooms/:id/call", "POST asks/:id",
]);

/** May the phone ask for this? The page's own files (no "api" in front) are open to a paired phone. */
export const phoneMay = (route, isApi = true) => (isApi ? MAY.has(route) : route.startsWith("GET "));

// Who answers in a chat, and how. A chat's project is not among them: another project is another folder, another
// brief and other rights.
const CREW = ["to", "one", "lead", "workers", "workerConfig", "extraSeats", "mode", "oneAgent", "compare", "swarmLead", "swarmCombo", "picks"];
const FIELDS = {
  "POST rooms": new Set(["project", ...CREW]), // a new chat starts in a project that is there
  "POST rooms/:id": new Set(["name", "task", "done", "archived", ...CREW]),
};

/** Reject the entire update if even one field, including an empty name, is outside the schema. */
export function phoneRefuses(route, body) {
  const allowed = FIELDS[route];
  return Boolean(allowed && (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !allowed.has(key))));
}

/** What the phone hears of what happens on the Mac. "parts" is told apart (see phoneParts). */
const HEARS = new Set(["hello", "page", "msg", "patch", "room", "turn", "agent", "project", "ask", "ask-changed", "ask-done", "hive", "swarms"]);
export const phoneHears = (type) => HEARS.has(type);

// Snapshots and subsequent events share the same projection. New desktop fields stay private by default.
const pick = (view, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(view, key)).map(key => [key, view[key]]));
export const phoneAgent = view => pick(view, ["id", "name", "kind", "color", "icon", "status", "program", "limits", "checked", "effort", "efforts", "extras", "pictures", "model", "modelLabel"]);
export const phoneProject = view => pick(view, ["id", "name", "hands", "icon", "iconColor"]);
export const phoneAsk = ask => Boolean(ask && !ask.studio && !ask.desktopOnly);

/** The parts as the phone is told: all off. So the page shows it chats, and asks for nothing that would be refused. */
export const phoneParts = (view) => ({ ...view, welcomed: true, parts: view.parts.map((part) => ({ ...part, on: false })) });

/** Is this one of the files an answer in this chat shows? `files`: how the answers name them, whole paths. */
export const shownIn = (room, file, whole = (name) => name) => room.messages.some((message) => (message.files || []).some((name) => whole(name) === file));
