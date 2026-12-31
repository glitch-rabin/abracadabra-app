// What the Studio's box holds, and where each thing goes in a model.
//
// A model has places for the things you add: a first frame, a last frame, reference pictures, a video, a sound
// file. Its source says which places it has, how many things each takes and which ones it needs
// (server/studio-kie-menu.mjs, server/studio-higgsfield.mjs). This file decides where each added thing goes.
// The server and the page both use it, so the box shows exactly what will be ordered.
//
// A place: { id, kind: "picture" | "video" | "sound", role: "start" | "end" | "middle" | "reference", name,
//            most: how many things it takes, need: the model cannot be ordered without it }
// A thing: { kind, place: the place you put it in yourself, or "" }

export const KINDS = ["picture", "video", "sound"];

const ENDINGS = { picture: /\.(png|jpe?g|webp)$/i, video: /\.(mp4|mov|m4v|mkv|webm)$/i, sound: /\.(mp3|wav|m4a|aac|ogg|flac)$/i };
/** What a file is, by its ending: something the box can take, or "". */
export const kindOfFile = (name) => KINDS.find((kind) => ENDINGS[kind].test(String(name || ""))) || "";

const ONE = { picture: "a picture", video: "a video", sound: "a sound file" };
const WORD = { picture: "picture", video: "video", sound: "sound file" };
const MANY = { picture: "pictures", video: "videos", sound: "sound files" };
const COUNT = ["no", "one", "two", "three", "four", "five", "six"];
/** "a picture", "two pictures", "a picture and a sound file". */
export const someOf = (kinds) => {
  const parts = KINDS.filter((kind) => kinds.includes(kind)).map((kind) => {
    const n = kinds.filter((one) => one === kind).length;
    return n === 1 ? ONE[kind] : `${COUNT[n] || n} ${MANY[kind]}`;
  });
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts[0] || "";
};

/** The name of a place, by what it is for. `first`: the model calls it its first frame. */
export function placeName({ kind, role, most = 1, first = false }) {
  if (kind === "picture") {
    if (role === "end") return "Last frame";
    if (role === "middle") return "Frames in between";
    if (role === "reference") return most > 1 ? "Reference pictures" : "Reference picture";
    return first ? "First frame" : most > 1 ? "Pictures" : "Picture";
  }
  if (kind === "video") return role === "reference" ? (most > 1 ? "Reference videos" : "Reference video") : most > 1 ? "Videos" : "Video";
  return role === "reference" ? "Reference sound" : "Sound";
}

/**
 * Where each thing goes in these places. Gives { placed: the place of each thing ("" when there is no room
 * for it), missing: the places the model needs that are still empty, extra: which things found no place }.
 */
function placeIn(places, things) {
  const room = new Map(places.map((one) => [one.id, one.most]));
  const by = new Map(places.map((one) => [one.id, one]));
  const placed = things.map(() => "");
  const put = (at, into) => {
    placed[at] = into.id;
    room.set(into.id, room.get(into.id) - 1);
  };
  // What you put somewhere yourself stays there, while the model has that place and there is room in it.
  things.forEach((thing, at) => {
    const into = thing.place ? by.get(thing.place) : null;
    if (into && into.kind === thing.kind && room.get(into.id) > 0) put(at, into);
  });
  // Videos and sound first: where they go tells where the pictures belong.
  for (const kind of ["video", "sound", "picture"]) {
    const mine = places.filter((one) => one.kind === kind);
    const rest = things.map((_, at) => at).filter((at) => !placed[at] && things[at].kind === kind);
    // A place the model needs is filled first.
    for (const into of mine) if (into.need && room.get(into.id) === into.most && rest.length) put(rest.shift(), into);
    if (!rest.length) continue;
    // A model that works from references takes everything as a reference: a first frame does not go with them.
    const references = placed.some((id) => id && by.get(id).role === "reference");
    const order = (references ? ["reference", "start", "middle", "end"] : ["start", "reference", "middle", "end"]).flatMap((role) => mine.filter((one) => one.role === role));
    // What is left goes together, into the first place that holds all of it. Else one place after the other.
    const together = order.find((one) => room.get(one.id) >= rest.length);
    for (const into of together ? [together] : order) while (rest.length && room.get(into.id) > 0) put(rest.shift(), into);
  }
  return {
    placed,
    missing: places.filter((one) => one.need && room.get(one.id) === one.most),
    extra: things.map((_, at) => at).filter((at) => !placed[at]),
  };
}

/**
 * How a model is made with these things in the box. `modes`: what the model takes when it is made from words
 * alone (`words`) and with things added (`picture`), each null when it is not made that way.
 * Gives { way, mode, placed, missing, extra, decided }. `mode` is null when what the model takes is not known.
 * `decided`: the picture it starts from decides the shape, so `mode` has no shapes to pick.
 */
export function fitOf(modes, things = []) {
  let best = null;
  // The way that takes what is in the box is used: the one that leaves nothing over and misses nothing, else
  // the one that comes closest. Where both do, a picture in the box means the way that starts from a picture;
  // without one the model is made from its words, with whatever else it takes that way (a sound file, say).
  for (const way of things.some((thing) => thing.kind === "picture") ? ["picture", "words"] : ["words", "picture"]) {
    const mode = modes?.[way];
    if (!mode) continue;
    const tried = { way, mode, ...placeIn(mode.places || [], things) };
    const worse = (one) => one.extra.length * 1000 + one.missing.length;
    if (!best || worse(tried) < worse(best)) best = tried;
  }
  if (!best) return { way: things.length ? "picture" : "words", mode: null, placed: things.map(() => ""), missing: [], extra: [], decided: false };
  // A picture in the place a video starts from decides the shape, where the model says so: no shape is picked then.
  const starts = best.placed.some((id, at) => id && things[at].kind === "picture" && best.mode.places.find((one) => one.id === id).role === "start");
  const decided = Boolean(best.mode.decides && starts);
  return { ...best, mode: decided ? { ...best.mode, shapes: [], shape: "" } : best.mode, decided };
}

/** Why the model cannot be ordered with what is in the box, in plain words. "" when it can. */
export function problemOf(fit, name, things = []) {
  if (!fit?.mode) return "";
  if (fit.extra.length) {
    const kind = things[fit.extra[0]].kind;
    const most = (fit.mode.places || []).filter((one) => one.kind === kind).reduce((sum, one) => sum + one.most, 0);
    if (!most) return kind === "picture" ? `${name} does not start from a picture. Pick another model, or take the picture away.` : `${name} takes no ${WORD[kind]}. Pick another model, or take the ${WORD[kind]} away.`;
    return `${name} takes at most ${most} ${most === 1 ? WORD[kind] : MANY[kind]}. Take ${fit.extra.filter((at) => things[at].kind === kind).length === 1 ? "one" : "some"} away.`;
  }
  if (fit.missing.length) {
    const needed = fit.missing.map((one) => one.kind);
    const it = needed.length === 1 ? "one" : "them";
    return things.length ? `${name} also needs ${someOf(needed)}. Add ${it} with the paperclip.` : `${name} starts from ${someOf(needed)}. Add ${it} with the paperclip, or pick another model.`;
  }
  return "";
}

/** Whether a line of the model list has room for everything in the box (it may still need more). Not known: yes. */
export const takesAll = (line, things = []) => !line?.takes || KINDS.every((kind) => things.filter((thing) => thing.kind === kind).length <= (line.takes[kind] || 0));

/**
 * Why a line of the model list does not fit what is in the box, in a few words: "Needs a picture", "Takes no
 * video". `line.takes` and `line.needs` say how many things of each kind it can take and cannot do without.
 * "" when it fits, and when the line does not say what it takes (a source that tells it when the model is picked).
 */
export function lineProblem(line, things = []) {
  if (!line?.takes) return "";
  const have = (kind) => things.filter((thing) => thing.kind === kind).length;
  for (const kind of KINDS) {
    const most = line.takes[kind] || 0;
    if (have(kind) <= most) continue;
    if (!most) return kind === "picture" ? "Not from a picture" : `Takes no ${WORD[kind]}`;
    return most === 1 ? `Takes one ${WORD[kind]}` : `Takes at most ${most} ${MANY[kind]}`;
  }
  const missing = KINDS.flatMap((kind) => Array.from({ length: Math.max(0, (line.needs?.[kind] || 0) - have(kind)) }, () => kind));
  return missing.length ? `${things.length ? "Also needs" : "Needs"} ${someOf(missing)}` : "";
}
