// These integrations only read summary information. No file contents, issue
// descriptions or page bodies are included in the project report.
const tokenField = label => ({
  id: "token", label, type: "password", secret: true, placeholder: "Paste your " + label.toLowerCase(),
});

function fail(message) {
  throw Object.assign(new Error(message), { safe: true });
}

function validToken(input) {
  if (typeof input !== "string" || !/^[\x21-\x7e]{8,8192}$/.test(input))
    fail("Paste the token alone, without an authorization prefix or spaces.");
  return input;
}

function caption(value, fallback = "") {
  if (typeof value !== "string") return fallback;
  return value.replace(/\p{C}+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120) || fallback;
}

function date(iso) {
  if (typeof iso !== "string" || !Number.isFinite(Date.parse(iso))) return "";
  return new Date(iso).toISOString().slice(0, 10);
}

async function read(request, url, headers, denied, query) {
  try {
    return await request(url, query ? {
      method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(query),
    } : { method: "GET", headers });
  } catch (error) {
    if (error?.status === 429) fail("The service’s request limit was reached. Try syncing later.");
    if (error?.status >= 500) fail("The service is temporarily unavailable. Try syncing later.");
    fail(denied);
  }
}

const figma = {
  id: "figma", name: "Figma", asset: "figma.svg", group: "Design",
  help: "Use a personal access token with file_content:read and access to the file. Paste the key after /design/ or /file/ in its URL. Sync reads the file name and up to ten page names.",
  docs: "https://developers.figma.com/docs/rest-api/file-endpoints/",
  fields: [
    { id: "fileKey", type: "text", label: "File key", placeholder: "Key from the Figma file URL" },
    tokenField("Personal access token"),
  ],
  async read({ token, fileKey }, { request }) {
    if (typeof fileKey !== "string" || !/^[a-zA-Z0-9_-]{6,100}$/.test(fileKey))
      fail("Paste only the Figma file key between /design/ or /file/ and the next slash.");
    const denied = "Check that the Figma file key is correct and the token can read this file.";
    const file = await read(request, "https://api.figma.com/v1/files/" + fileKey + "?depth=1",
      { "X-Figma-Token": validToken(token) }, denied);
    const label = caption(file?.name);
    if (!label || !Array.isArray(file?.document?.children) || file.err || file.error) fail(denied);
    const details = file.document.children.filter(node => node?.type === "CANVAS").slice(0, 10)
      .map((page, i) => ({ title: caption(page.name, "Untitled page"), detail: "Page " + (i + 1) }));
    return { label, details };
  },
};

const notion = {
  id: "notion", name: "Notion", asset: "notion.svg", group: "Collaboration",
  help: "Give your internal connection read access and share the pages you want with that connection in Notion. Sync reads the ten most recently edited page titles and dates.",
  docs: "https://developers.notion.com/reference/post-search",
  fields: [tokenField("Internal connection token")],
  async read({ token }, { request }) {
    const denied = "Check the Notion connection token and its Read content capability.";
    const results = await read(request, "https://api.notion.com/v1/search", {
      Authorization: "Bearer " + validToken(token), "Notion-Version": "2026-12-01",
    }, denied, {
      filter: { property: "object", value: "page" }, sort: { timestamp: "last_edited_time", direction: "descending" },
      page_size: 10,
    });
    if (!Array.isArray(results?.results) || results.object === "error") fail(denied);
    const details = results.results.filter(page => page?.object === "page" && !page.in_trash && !page.archived)
      .slice(0, 10).map(page => {
        // Database-backed pages can have a custom name for their title column.
        const property = Object.values(page.properties || {}).find(value => value?.type === "title");
        const title = Array.isArray(property?.title) ? property.title.map(part => part?.plain_text || "").join("") : "";
        const when = date(page.last_edited_time);
        return { title: caption(title, "Untitled page"), detail: when ? "Edited " + when : "Page" };
      });
    return { label: details.length ? "Recently edited pages" : "No shared pages found", details };
  },
};

const linear = {
  id: "linear", name: "Linear", asset: "linear.svg", group: "Project management",
  help: "Create a personal API key with read access to the teams you want to include. Sync reads the ten most recently updated issue titles, IDs and statuses.",
  docs: "https://linear.app/developers/graphql",
  fields: [tokenField("Personal API key")],
  async read({ token }, { request }) {
    const denied = "Check your Linear personal API key and its read access to the workspace.";
    const result = await read(request, "https://api.linear.app/graphql", { Authorization: validToken(token) }, denied, {
      query: "query RecentIssues { issues(first: 10, orderBy: updatedAt) { nodes { identifier title state { name } } } }",
    });
    // GraphQL can return a 200 with partial data and an errors collection.
    const issues = result?.data?.issues?.nodes;
    if ((result?.errors && (!Array.isArray(result.errors) || result.errors.length)) || !Array.isArray(issues)) fail(denied);
    const details = issues.slice(0, 10).map(issue => {
      const id = caption(issue?.identifier);
      const title = caption(issue?.title);
      if (!id || !title) fail("Linear returned an incomplete issue. Try syncing again.");
      return { title, detail: [id, caption(issue.state?.name)].filter(Boolean).join(" · ") };
    });
    return { label: details.length ? "Recently updated issues" : "No visible issues", details };
  },
};

// Each catalog uses its documented read endpoint and projects just a name and
// short description. For example, Vercel can also return project configuration,
// and Slack can include a channel's topic. Neither is saved.
function catalog({ id, name, group, help, docs, tokenLabel, fields = [], url, body, denied, list, include, subtitle, label }) {
  return {
    id, name, asset: id + ".svg", group, help, docs, fields: [...fields, tokenField(tokenLabel)],
    async read(values, { request }) {
      const target = typeof url === "function" ? url(values) : url;
      const response = await read(request, target, { Authorization: "Bearer " + validToken(values.token) }, denied, body);
      const rows = response?.[list];
      if (!Array.isArray(rows) || response.error || response.ok === false || (id === "slack" && !response.ok)) fail(denied);
      const details = rows.filter(row => row && (!include || include(row))).slice(0, 10).map(row => {
        const title = caption(row.name);
        if (!title) fail(name + " returned an incomplete list. Try syncing again.");
        return { title: id === "slack" ? "#" + title : title, detail: subtitle(row) };
      });
      return { label: details.length ? label : "No " + label.toLowerCase() + " found", details };
    },
  };
}

const airtable = catalog({
  id: "airtable", name: "Airtable", group: "Collaboration", tokenLabel: "Personal access token",
  help: "Give your token schema.bases:read access only to the bases you want to include. Sync lists up to ten base names and permission levels.",
  docs: "https://airtable.com/developers/web/api/list-bases",
  url: "https://api.airtable.com/v0/meta/bases", list: "bases", label: "Accessible bases",
  denied: "Check the Airtable token, schema.bases:read scope and selected bases.",
  subtitle: base => caption(base.permissionLevel, "Base"),
});

const asana = catalog({
  id: "asana", name: "Asana", group: "Project management", tokenLabel: "Personal access token",
  help: "Use a token with workspaces:read access to list up to ten workspace and organization names.",
  docs: "https://developers.asana.com/reference/getworkspaces",
  url: "https://app.asana.com/api/1.0/workspaces?limit=10&opt_fields=name,is_organization", list: "data", label: "Workspaces",
  denied: "Check your Asana token and its workspaces:read permission.",
  subtitle: workspace => workspace.is_organization ? "Organization" : "Workspace",
});

const slack = catalog({
  id: "slack", name: "Slack", group: "Collaboration", tokenLabel: "Workspace access token",
  help: "Use a bot or user token with channels:read. Sync lists up to ten public channel names without reading messages or private channels.",
  docs: "https://docs.slack.dev/reference/methods/conversations.list/",
  url: "https://slack.com/api/conversations.list?types=public_channel&exclude_archived=true&limit=50",
  list: "channels", label: "Public channels",
  denied: "Check that the Slack app is installed and its token has channels:read access.",
  include: c => !c.is_archived && !c.is_private && !c.is_im && !c.is_mpim,
  subtitle: () => "Public channel",
});

const dropbox = catalog({
  id: "dropbox", name: "Dropbox", group: "Collaboration", tokenLabel: "Access token",
  help: "Use a token with files.metadata.read. Sync lists up to ten top-level files and folders visible to the app. Replace short-lived tokens when they expire.",
  docs: "https://developers.dropbox.com/dbx-file-access-guide",
  url: "https://api.dropboxapi.com/2/files/list_folder",
  body: { path: "", recursive: false, include_deleted: false, limit: 10 }, list: "entries", label: "Top-level items",
  denied: "Check the Dropbox token, its expiry and the files.metadata.read scope.",
  include: row => row[".tag"] === "file" || row[".tag"] === "folder",
  subtitle: row => row[".tag"] === "folder" ? "Folder" : "File",
});

const vercel = catalog({
  id: "vercel", name: "Vercel", group: "Project management", tokenLabel: "Access token",
  help: "Use a token scoped to the team you want to read. Sync lists up to ten project names and frameworks. Leave the team ID blank to use the token’s default scope.",
  docs: "https://vercel.com/docs/rest-api/projects/retrieve-a-list-of-projects",
  fields: [{ id: "teamId", type: "text", label: "Team ID (optional)", optional: true, placeholder: "team_…" }],
  url: ({ teamId }) => {
    if (teamId && !/^team_[a-z0-9_-]{1,80}$/i.test(teamId)) fail("Paste a Vercel team ID beginning with team_ or leave it blank.");
    return "https://api.vercel.com/v10/projects?limit=10" + (teamId ? "&teamId=" + teamId : "");
  },
  list: "projects", label: "Projects",
  denied: "Check the Vercel access token and team ID.",
  subtitle: project => caption(project.framework, "Project"),
});

export const workspaceProviders = [figma, notion, linear, airtable, asana, slack, dropbox, vercel];
