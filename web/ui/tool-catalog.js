// Example workflows for the isolated vNext catalog. No service endpoints or credentials.
function app(asset, name, read, action, route = "Account") {
  return { id: asset.split(".")[0], asset, name, read, action, route };
}
const desktop = (file, name, read, action) => app(file, name, read, action, "Mac app");
const accountOrKey = ["Account via MCP", "API key"];
const provider = (asset, name, routes, read, action, setup) => ({
  ...app(asset, name, read, action, Array.isArray(routes) ? routes[0] : routes),
  routes: Array.isArray(routes) ? routes : null, setup,
});

// Order within a column is intentional. Studio's creative tools and the sales stack
// sit side by side, with short groups distributed between the longer ones.
export const columns = [
  [
    { title: "Design", tools: [
      app("figma.svg", "Figma", "Read selected frames, styles and components", "Export a frame to a Studio board"),
      app("canva.svg", "Canva", "Browse designs and brand templates", "Create a campaign variant from a template"),
      app("framer.png", "Framer", "Read pages and CMS collections", "Prepare a landing page draft"),
      desktop("affinity.png", "Affinity", "Open a selected design", "Edit a working copy and return a proof"),
      desktop("illustrator.svg", "Illustrator", "Inspect artboards and vector layers", "Export an artboard as SVG"),
      desktop("indesign.svg", "InDesign", "Read pages and linked artwork", "Export a PDF for review"),
    ] },
    { title: "Sales and CRM", tools: [
      app("hubspot.png", "HubSpot", "Look up contacts, companies and deals", "Add a note to a deal"),
      app("attio.svg", "Attio", "Find accounts, people and lists", "Update a pipeline record"),
      app("salesforce.svg", "Salesforce", "Read accounts, leads and opportunities", "Log an activity on an opportunity"),
    ] },
    { title: "Inspiration", tools: [
      app("arena.png", "Are.na", "Browse reference channels and blocks", "Collect a reference on a moodboard"),
      app("mobbin.png", "Mobbin", "Find product screens and user flows", "Save a screen reference to Studio"),
      app("savee.png", "Savee", "Browse saved images and collections", "Add references to a Studio board"),
    ] },
    { title: "Research and enrichment", tools: [
      app("clay.png", "Clay", "Read selected prospect lists", "Enrich a company in a table", "API key"),
      app("apollo.png", "Apollo", "Search for companies and people", "Add prospects to a list", "API key"),
      app("firecrawl.svg", "Firecrawl", "Read a public website", "Collect product pages for a research brief", "API key"),
    ] },
    { title: "Collaboration", tools: [
      app("drive.svg", "Google Drive", "Browse selected files and folders", "Save an asset to a shared folder"),
      app("slack.svg", "Slack", "Read selected channels and threads", "Post a message for review"),
      app("notion.svg", "Notion", "Read shared pages and databases", "Create a project brief"),
      app("dropbox.svg", "Dropbox", "Browse a selected folder", "Upload an export"),
      app("frameio.png", "Frame.io", "Read timecoded review comments", "Upload a new video version"),
      app("granola.png", "Granola", "Read selected meeting notes", "Add decisions to a campaign brief"),
    ] },
    { title: "Automation", tools: [
      app("n8n.svg", "n8n", "Inspect available workflows", "Run a workflow with approved inputs", "API key"),
      app("zapier.ico", "Zapier", "List available actions", "Trigger a connected workflow"),
    ] },
    { title: "3D", tools: [
      desktop("blender.svg", "Blender", "Read objects, cameras and render settings", "Render a frame from a scene copy"),
      desktop("unity.svg", "Unity", "Read a selected scene", "Capture a preview from the editor"),
    ] },
    { title: "Computer use", tools: [
      { id: "computer", name: "Use this Mac", route: "Computer use", read: "View a window you choose", action: "Click and type in the approved window" },
    ] },
  ],
  [
    { title: "Custom", tools: [] },
    { title: "Video and motion", tools: [
      desktop("premiere.svg", "Premiere Pro", "Read the active sequence and timeline markers", "Add review markers to a sequence copy"),
      desktop("aftereffects.svg", "After Effects", "Read compositions and layers", "Render a motion graphics preview"),
      desktop("resolve.png", "DaVinci Resolve Studio", "Inspect the active timeline", "Export a review cut to Studio"),
      app("jitter.png", "Jitter", "Browse animations and templates", "Export a motion clip"),
      app("remotion.png", "Remotion", "Read compositions in a selected project", "Render a video with campaign data", "Local project"),
      app("vimeo.png", "Vimeo", "Find videos in a library", "Upload a private review link"),
    ] },
    { title: "Image and video generation", providerGroup: "generation", tools: [
      provider("flora.png", "FLORA", accountOrKey, "List workspaces, canvases and model estimates", "Create images or videos on a selected canvas",
        "Choose the FLORA workspace and canvas. Review the quote in US dollars before submitting."),
      provider("higgsfield.png", "Higgsfield", "API key", "Check generation options", "Generate a shot from a reference image",
        "Choose the account that will fund each shot. Check the input image and motion settings before rendering."),
      provider("kie.webp", "KIE", "API key", "Check available models", "Generate an image or video for Studio",
        "Choose a KIE account for this project. Check the model and credit estimate before submitting."),
      provider("magnific.png", "Magnific", accountOrKey, "Review image and video generation options", "Create a visual or upscale a selected image",
        "Create images and video or enhance existing artwork. Review each paid job first."),
      provider("fal.png", "fal", accountOrKey, "Review image and video model inputs", "Queue an image or video render",
        "Select a model endpoint and confirm the files it will receive. The connected fal account pays for rendering."),
      provider("runway.png", "Runway", accountOrKey, "Review a video task’s progress", "Animate a still image into a video clip",
        "Select the approved first frame, duration and model. Check the cost before generating the clip."),
    ] },
    { title: "Photo and image", providerGroup: "photo", tools: [
      desktop("photoshop.svg", "Photoshop", "Inspect layers and linked assets", "Retouch a copy and return a PNG"),
      desktop("pixelmator.png", "Pixelmator Pro", "Open a selected image", "Export a resized variant"),
      provider("photoroom.png", "Photoroom", accountOrKey, "Inspect the selected product image", "Remove the background and prepare a product cutout",
        "Review the source photo before uploading it. Save the cutout as a new Studio asset."),
      provider("recraft.png", "Recraft", accountOrKey, "Review the selected raster image", "Vectorize an illustration and return an SVG",
        "Select a logo or illustration to convert into editable vector artwork. Keep the original alongside the result."),
      provider("topaz.png", "Topaz Labs", "API key", "Review the source resolution and output size", "Upscale a photo for a larger placement",
        "This preview uses the cloud enhancement route. Review the image and output size before upload."),
    ] },
    { title: "Audio and voice", tools: [
      app("elevenlabs.png", "ElevenLabs", "Browse available voices", "Generate narration for a Studio cut", "API key"),
    ] },
    { title: "Publishing and outreach", tools: [
      app("gmail.svg", "Gmail", "Read selected email threads", "Prepare a reply in Drafts"),
      app("linkedin.svg", "LinkedIn", "Read a company page", "Publish an approved company post"),
      app("tiktok.svg", "TikTok", "Review video performance", "Upload a vertical video draft"),
    ] },
    { title: "Sheets and data", tools: [
      app("sheets.svg", "Google Sheets", "Read a selected spreadsheet range", "Append rows to a campaign report"),
      app("airtable.svg", "Airtable", "Find records in a selected base", "Update a campaign tracker"),
    ] },
    { title: "Presentations", tools: [
      app("slides.svg", "Google Slides", "Read a presentation and its layouts", "Create a deck from a project brief"),
      desktop("keynote.png", "Keynote", "Read the selected presentation", "Export a slide deck to PDF"),
    ] },
    { title: "AI search visibility", tools: [
      app("promptwatch.png", "Promptwatch", "Read prompt visibility and citations", "Review changes in brand mentions"),
      app("searchable.png", "Searchable", "Check answer visibility and cited sources", "Compare brands across AI answers"),
      app("profound.png", "Profound", "Review visibility and citation share", "Find which sources influence answers"),
    ] },
    { title: "Analytics", tools: [
      app("analytics.svg", "Google Analytics", "Read traffic and conversion data", "Build a campaign performance report"),
      app("posthog.svg", "PostHog", "Read events and funnels", "Create an activation report", "API key"),
    ] },
    { title: "Project management", tools: [
      app("linear.svg", "Linear", "Read issues and project milestones", "Create a task from review notes"),
      app("asana.svg", "Asana", "Read project tasks and due dates", "Assign a campaign task"),
      app("github.svg", "GitHub", "Read selected repositories and pull requests", "Open an issue with reproduction steps"),
      app("vercel.svg", "Vercel", "Read deployments and preview links", "Create a preview deployment"),
    ] },
  ],
];
export const catalog = columns.flat().flatMap(group => group.tools);
export const sampleInstalled = ["premiere", "blender", "unity"];
export const sampleConnected = ["figma", "hubspot", "mobbin", "drive", "blender", "slack", "slides"];

// Only destinations backed by the desktop app belong here. A catalog entry
// opens the existing setup UI. That UI owns actual connection state and access.
const native = (id, name, hint, target, symbol, keywords = "") => ({id, name, hint, target, symbol, keywords});
const branded = (id, hint, target, destination = id) => {
  const { name, asset } = catalog.find(tool => tool.id === id);
  return { id, name, asset, hint, target, destination };
};
export const desktopColumns = [
  [
    { title: "Workspace", tools: [
      native("agents", "Agents", "Models and sign-in", "agents", "chat", "codex chatgpt claude hermes grok"),
      native("tools", "Personal tools", "Build or manage your own tools", "tools", "grid", "custom local scripts apps"),
      native("phone", "Phone", "Pair a device or review access", "phone", "fetch", "qr wifi mobile"),
    ] },
    { title: "Studio providers", tools: [
      branded("higgsfield", "Desktop sign-in", "studio"),
      branded("kie", "API keys and accounts", "studio"),
    ] },
  ],
  [
    { title: "Mac apps", tools: [
      native("preview", "Preview", "Open a working copy", "classic", "image", "apple jpeg png presets"),
      branded("photoshop", "Project file exchange", "classic"),
      branded("pixelmator", "Project file exchange", "classic", "pixelmator-pro"),
    ] },
    { title: "Publishing", tools: [
      branded("linkedin", "Accounts in Socials", "socials"),
      branded("tiktok", "Accounts in Socials", "socials"),
      native("socials", "All social accounts", "Includes X and Instagram", "socials", "share", "twitter zernio"),
    ] },
  ],
];
