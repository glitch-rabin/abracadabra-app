// An open page comes back in by itself after the app started again (server/pass.mjs, again).
// The pass a page carries is good for one run of the server. With its greeting the server gives the page a key. The
// page keeps it here, in its memory, and never sends it: it asks for the name of the new run and answers with that
// name marked by the key. What somebody on the port in between hears from it opens nothing.
let kept = null;

// A cookie for 127.0.0.1 also goes to other ports. These passes belong to this origin only, and expire on
// restart. The key for coming back in after a restart stays in memory alone. Remove the launch fragment before
// the page handles its chat link, including on a Mac with browser storage disabled.
let passes;
const storage = "abracadabra.origin";
const valid = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
function remember(value) {
  if (!valid(value?.page) || !valid(value?.events) || !valid(value?.media)) return false;
  passes = value;
  try { localStorage.setItem(storage, JSON.stringify(passes)); } catch {}
  return true;
}

if (typeof window !== "undefined") {
  const launch = /^#abra=([a-f0-9]{64})\.([a-f0-9]{64})\.([a-f0-9]{64})(#.*)?$/.exec(location.hash);
  if (launch) {
    history.replaceState(history.state, "", location.pathname + location.search + (launch[4] || ""));
    remember({ page: launch[1], events: launch[2], media: launch[3] });
  } else {
    try { passes = JSON.parse(localStorage.getItem(storage)); } catch {}
  }
  // The app and its uploaders all use the window's fetch. Only the owner page needs the extra header.
  if (passes?.page) {
    const original = window.fetch.bind(window);
    window.fetch = (address, options = {}) => {
      if (typeof address !== "string" || !address.startsWith("/api/") || /^\/api\/(health|again)(\?|$)/.test(address)) return original(address, options);
      const headers = new Headers(options.headers);
      headers.set("X-Abracadabra-Page", passes.page);
      return original(address, { ...options, headers, mode: "same-origin", redirect: "error" });
    };
  }
}

export const eventsURL = () => passes?.events ? `/api/events?listen=${passes.events}` : "/api/events";

/** A separate, read-only pass for the few elements which load media without using fetch. */
export function mediaURL(address) {
  if (!passes?.media || typeof address !== "string" || !address.startsWith("/api/")) return address;
  const [file, hash = ""] = address.split(/(?=#)/, 2);
  return file + (file.includes("?") ? "&" : "?") + "view=" + passes.media + hash;
}

/** The key that came with the server's greeting. A server that gives none (it asks for no sign-in) changes nothing. */
export const keep = (again) => {
  if (again?.key) kept = again;
};

const hex = (bytes) => [...new Uint8Array(bytes)].map((one) => one.toString(16).padStart(2, "0")).join("");

/** Is this page let in again? */
export async function comeBack() {
  if (!kept || !globalThis.crypto?.subtle) return false;
  try {
    const word = hex(crypto.getRandomValues(new Uint8Array(16)));
    const { made, key: secret } = kept;
    const response = await fetch(`/api/health?word=${word}&made=${made}`, { redirect: "error", cache: "no-store" });
    const { app, run, restart } = await response.json();
    if (!response.ok || app !== "abracadabra" || !/^[0-9a-f]{32}$/.test(run || "") || !valid(restart)) return false;
    const text = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    const proof = Uint8Array.from(restart.match(/../g), pair => parseInt(pair, 16));
    if (!await crypto.subtle.verify("HMAC", key, proof, text.encode(`restart\u0000${word}\u0000${run}`))) return false;
    const answer = hex(await crypto.subtle.sign("HMAC", key, text.encode(`again\u0000${run}`)));
    const res = await fetch("/api/again", { method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ made, answer }) });
    return res.ok && remember((await res.json()).browser);
  } catch {
    return false;
  }
}
