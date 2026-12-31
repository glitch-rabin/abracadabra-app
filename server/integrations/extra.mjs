// Account metadata only. Each connector makes one authenticated GET, ignoring
// profile fields, notification state, resource links and pagination URLs.
function fail(message) {
  throw Object.assign(new Error(message), { safe: true });
}

const count = n => Number.isSafeInteger(n) && n >= 0;
const caption = s => typeof s === "string"
  ? s.replace(/\p{C}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 130) : "";

function summary({ id, name, group, docs, help, field, url, denied, headers, parse }) {
  return {
    id, name, group, asset: id + ".png", docs, help,
    fields: [{ id: "token", type: "password", secret: true, label: field, placeholder: "Paste your " + field }],
    async read({ token }, { request }) {
      if (typeof token !== "string" || !/^[\x21-\x7e]{8,8192}$/.test(token))
        fail("Paste the token or key alone, without a prefix or spaces.");
      let data;
      try {
        data = await request(url, {
          method: "GET", headers: headers ? headers(token) : { Authorization: "Bearer " + token },
        });
      } catch (error) {
        if (error?.status === 429) fail(name + " reached its request limit. Try syncing later.");
        if (error?.status >= 500) fail(name + " is temporarily unavailable. Try syncing later.");
        fail(denied);
      }
      if (!data || data.error || data.errors?.length || data.success === false) fail(denied);
      const report = parse(data);
      if (!report || JSON.stringify(report).includes(token))
        fail(name + " returned an unexpected response. Check account access and retry.");
      return report;
    },
  };
}

const arena = summary({
  id: "arena", name: "Are.na", group: "Inspiration",
  docs: "https://www.are.na/developers/personal-access-tokens",
  help: "Use a personal access token with read permission. Sync saves counts of channels you own, followers and accounts you follow.",
  field: "Personal access token",
  url: "https://api.are.na/v3/me",
  denied: "Check the Are.na access token and its read permission.",
  // https://www.are.na/developers/explore/user/me
  parse({ type, counts }) {
    if (type !== "User" || !counts || ![counts.channels, counts.followers, counts.following].every(count)) return null;
    return { label: "Are.na profile", details: [
      { title: "Channels owned", detail: String(counts.channels) },
      { title: "Followers", detail: String(counts.followers) },
      { title: "Following", detail: String(counts.following) },
    ] };
  },
});

const frameio = summary({
  id: "frameio", name: "Frame.io", group: "Collaboration",
  docs: "https://developer.adobe.com/frameio/guides/Authentication/",
  help: "Use a Frame.io V4 Adobe access token. Sync lists up to ten account names and roles. Replace the token when it expires.",
  field: "Adobe access token",
  url: "https://api.frame.io/v4/accounts?page_size=10&sort=display_name_asc",
  denied: "Check Frame.io V4 access or replace the expired Adobe access token.",
  // https://developer.frame.io/platform/v4/api-reference/accounts/index
  parse({ data }) {
    if (!Array.isArray(data)) return null;
    const details = [];
    for (const account of data.slice(0, 10)) {
      const title = caption(account?.display_name);
      if (!title) return null;
      const roles = Array.isArray(account.roles) ? account.roles.map(caption).filter(Boolean) : [];
      details.push({ title, detail: roles.join(", ").slice(0, 130) || "Frame.io account" });
    }
    return { label: details.length ? "Frame.io accounts" : "No accessible accounts", details };
  },
});

const topaz = summary({
  id: "topaz", name: "Topaz Labs", group: "Photo and image",
  docs: "https://developer.topazlabs.com/reference/account/credits",
  help: "Use a Topaz developer API key to check your available credits. Sync reads the API balance without starting an enhancement job.",
  field: "API key",
  url: "https://api.topazlabs.com/account/v1/credits/balance",
  headers: token => ({ "X-API-Key": token }),
  denied: "Check the Topaz Labs developer API key and account access.",
  parse({ available_credits: available, reserved_credits: reserved, total_credits: total }) {
    if (!count(available)) return null;
    const details = [{ title: "Available credits", detail: String(available) }];
    for (const [title, value] of [["Reserved credits", reserved], ["Total credits", total]]) {
      if (value == null) continue;
      if (!count(value)) return null;
      details.push({ title, detail: String(value) });
    }
    return { label: "Topaz API balance", details };
  },
});

export const extraProviders = [arena, frameio, topaz];
