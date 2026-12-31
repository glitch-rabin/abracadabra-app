// Your own things on X: your bookmarks. X hands them only to an app you signed in to, so this takes a sign-in
// with X of its own, on top of the app's token (server/feeds-x.mjs).
//
// How X is spoken to was read from its reference (docs.x.com) on 26 Nov 2026. None of it was seen from the real
// service yet: the checks speak to a stand-in (server/tests/fake-x.mjs).
// - the sign-in:    the browser opens {site}/i/oauth2/authorize?response_type=code&client_id=…&redirect_uri=…
//                   &scope=…&state=…&code_challenge=…&code_challenge_method=S256
//                   X asks you, then sends the browser to redirect_uri?state=…&code=… (or …&error=…). The
//                   address to come back to must be one the app has written down at X, letter for letter.
//                   A code is good for 30 seconds.
// - the tokens:     POST {base}/2/oauth2/token, as a form: grant_type=authorization_code, code, redirect_uri,
//                   code_verifier, client_id -> { access_token, refresh_token, expires_in (7200: two hours) }
//                   A refresh token only comes with the permission "offline.access".
// - again later:    the same address: grant_type=refresh_token, refresh_token, client_id -> a new access token
//                   AND a new refresh token: the one before stops working.
// - who signed in:  GET {base}/2/users/me -> { data: { id, username, name } }
// - your bookmarks: GET {base}/2/users/{id}/bookmarks?max_results=1..100&pagination_token=…, with the fields of
//                   a search -> the same shape as a search, newest first; meta.next_token for more.
// - signing out:    POST {base}/2/oauth2/revoke, as a form: token, client_id
// - the app:        a "Native App" needs no secret: its Client ID goes in the form. An app of another type gets
//                   its tokens only with its secret. This asks for none, and says what to change at X.
// - what it costs:  X calls reading your own things with your own app "owned reads": $0.001 for each thing that
//                   comes back. Whether the authors that come along count as such things, or as the $0.01 an
//                   author costs in a search, the price list does not say: they are counted at $0.001 here.
//                   Asking who signed in is counted as one author ($0.01).
import { createHash, randomBytes } from "node:crypto";
import { X_BOOKMARKS } from "../web/feeds-rules.js";
import { Unreachable, askX, named, postsOf } from "./feeds-x.mjs";

const failure = (status, message) => Object.assign(new Error(message), { status });

/** What the sign-in asks X for: to read posts, people and your bookmarks, and to stay signed in. Nothing that writes. */
export const SCOPES = "tweet.read users.read bookmark.read offline.access";
/** What is said when a sign-in no longer works. */
export const RAN_OUT = "Your sign-in with X ran out. Sign in again: the column shows the button.";

/** What one sign-in is told apart by (`state`), and the secret it proves itself with (`verifier`, and its `challenge`). */
export function signinSecrets() {
  const verifier = randomBytes(48).toString("base64url");
  return { state: randomBytes(32).toString("base64url"), verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

export class XUser {
  /** `base`: where X's API answers. `site`: where its sign-in page is. `client`: the app's Client ID. */
  constructor({ base, site, client }) {
    this.base = String(base || "https://api.x.com").replace(/\/+$/, "");
    this.site = String(site || "https://x.com").replace(/\/+$/, "");
    this.client = client;
  }

  /** Where the browser goes to sign in. `redirect`: where X sends it back to. */
  authorizeUrl({ redirect, state, challenge }) {
    const url = new URL(`${this.site}/i/oauth2/authorize`);
    url.search = new URLSearchParams({ response_type: "code", client_id: this.client, redirect_uri: redirect, scope: SCOPES, state, code_challenge: challenge, code_challenge_method: "S256" }).toString();
    return url.href;
  }

  /** Send a form to X. `refused`: the words for a form X does not take (a code or a token that is not good). */
  async #form(route, fields, refused) {
    let res;
    try {
      res = await fetch(this.base + route, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...fields, client_id: this.client }), redirect: "manual", signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      throw new Unreachable(`X did not answer. ${err?.cause?.code || err?.message || ""}`.trim());
    }
    const body = await res.json().catch(() => ({}));
    if (res.ok) return body;
    // An app that is not a Native App gets its tokens only with its secret.
    if (res.status === 401 || body.error === "unauthorized_client") throw failure(400, "X asks for your app's secret. In X's developer console, set the type of your app to Native App, then press Sign in with X again.");
    if (res.status === 400) throw failure(401, refused);
    throw failure(502, `X did not take this: ${body.error_description || body.error || `It answered ${res.status}.`}`);
  }

  static #pair(body) {
    if (typeof body.access_token !== "string" || !body.access_token || !(Number(body.expires_in) > 0)) throw failure(502, "X answered the sign-in with something this app cannot read.");
    return { access: body.access_token, refresh: typeof body.refresh_token === "string" ? body.refresh_token : "", seconds: Number(body.expires_in) };
  }

  /** The code the browser came back with, for tokens. Gives { access, refresh, seconds }: `seconds` is how long the access token works. */
  async tokens({ code, redirect, verifier }) {
    return XUser.#pair(await this.#form("/2/oauth2/token", { grant_type: "authorization_code", code, redirect_uri: redirect, code_verifier: verifier }, "X did not take this sign-in: it took too long, or it was used before. Press Sign in with X again."));
  }

  /** A new access token for a refresh token, and the refresh token that works from now on. */
  async renew(refresh) {
    return XUser.#pair(await this.#form("/2/oauth2/token", { grant_type: "refresh_token", refresh_token: refresh }, RAN_OUT));
  }

  /** Tell X to forget a sign-in. */
  async revoke(token) {
    await this.#form("/2/oauth2/revoke", { token }, RAN_OUT);
  }

  /** Who signed in: { id, name }. `name` is the handle, without the @. */
  async me(access) {
    const who = (await askX({ base: this.base, route: "/2/users/me", token: access, refused: RAN_OUT })).data || {};
    if (!who.id || !who.username) throw failure(502, "X did not say who signed in.");
    return { id: String(who.id), name: String(who.username) };
  }

  /**
   * What you saved, newest first. `id`: who signed in. `next`: the mark a read before this one handed back.
   * Gives { items, next, billed: { owned } }: every post and every author that came back, as your own things.
   */
  async bookmarks({ access, id, count = X_BOOKMARKS, next = "" }) {
    const body = await named(this.base, (fields) =>
      askX({
        base: this.base,
        route: `/2/users/${id}/bookmarks`,
        query: { max_results: count, pagination_token: next, expansions: "author_id,attachments.media_keys", [fields]: "created_at,public_metrics,author_id,note_tweet", "user.fields": "name,username,profile_image_url", "media.fields": "type,url,preview_image_url" },
        token: access,
        refused: RAN_OUT,
      }),
    );
    const { items, users } = postsOf(body);
    return { items, next: body.meta?.next_token || "", billed: { owned: (body.data || []).length + users } };
  }
}
