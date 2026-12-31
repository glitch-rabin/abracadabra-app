# How the code is laid out

abracadabra is a plain Node server and a plain web page. There is no build step: the files you edit are the files that run. The server imports no package; the two packages in `package.json` are the adapters it starts as programs.

## One picture

```
  the Mac window (optional)        your browser
  mac/App.swift, mac/Shell.swift        |
                 \                      /
                  web/index.html + web/app.js        the page
                               |
                 http on 127.0.0.1, events as a stream
                               |
                      server/index.mjs               the server
                       /       |        \
          server/store.mjs  server/agents.mjs  the parts (Studio, Socials, ...)
          plain files in    server/acp.mjs
          your data folder        |
                          agent programs on this Mac
                (Claude Code, Codex, Grok, Antigravity, Hermes, Ollama)
```

## Words the code uses

The code says some things differently from the screen.

| In the code | On the screen |
| --- | --- |
| room | a chat (the API says `/api/rooms`) |
| member | an agent |
| door | the small tool server every agent is handed for one chat |
| pass | what a caller must show to be answered |
| launch link | the address that opens the page as its owner, once |
| place | where an agent left off in a chat, so it can pick the chat back up |
| hive | Swarm |
| deck, board | the Socials tab |
| box | the prompt box |
| check | a test |
| stand-in | a fake agent or service used by the checks |
| crosstalk | the app's old code name. A Mac that ran the app under it keeps its data folder (`~/.crosstalk`), its config file and its setting names: `server/setup.mjs` takes them over, and the page reads what a window saved under it. `server/tests/old-name.test.mjs` lists the few places it may stand. |

## Where state lives

| What | File |
| --- | --- |
| Which data folder, and what the app starts from | `server/setup.mjs` |
| What the app comes with (the agents) | `server/defaults.mjs` |
| Projects, chats, messages, briefs | `server/store.mjs`, as plain files in the data folder |
| Your picks per agent (model, effort) | `server/settings.mjs`, `settings.json` |
| Which parts are on, and whether the welcome was seen | `server/parts.mjs`, `parts.json` |
| Whether a page an agent made may load from the internet | `server/made-pages.mjs`, `pages-internet.json` |
| Where each agent is in each chat | `server/places.mjs`, `places.json` |
| Writing a file whole or not at all | `server/write.mjs` |
| Keys | `server/keychain.mjs`, in the Mac's Keychain |

See [docs/config.md](docs/config.md) for the data folder and the environment names.

## One message, end to end

1. The page posts your message to `POST /api/rooms/ID/messages`.
2. `server/index.mjs` adds it to the chat (`server/store.mjs`) and starts a turn for each agent you picked (`startTurn`).
3. `server/prompts.mjs` builds what the agent is told: the rules, the brief, About you, and what is new in the chat. `server/files.mjs` decides how a picture or a file reaches it.
4. `server/agents.mjs` hands the prompt to the agent. An agent program is driven over the Agent Client Protocol (`server/acp.mjs`); a chat model server is asked over HTTP.
5. While the agent works, the server sends events on `GET /api/events`. The page hears them in the part of `web/app.js` headed "live events" and draws the answer as it grows.
6. When the agent asks for an OK, the server holds the question (`POST /api/asks/ID` answers it) and the page shows a card.

## The server

`server/index.mjs` builds everything at start and holds one request handler that matches addresses by name.

| Area | Files |
| --- | --- |
| Core | `index.mjs`, `store.mjs`, `agents.mjs`, `acp.mjs`, `prompts.mjs`, `files.mjs`, `pass.mjs`, `settings.mjs`, `setup.mjs`, `defaults.mjs`, `parts.mjs`, `places.mjs`, `child-env.mjs` (what a program is started with), `program-log.mjs`, `keychain.mjs`, `write.mjs` |
| Agents on this Mac | `onmac.mjs` (programs known by name), `own-sign-in.mjs`, `codex-models.mjs`, `icon-of.js` |
| Shared memory | `memory.mjs` (notes, folders, search), `memory-door.mjs` (the tools agents get) |
| Swarm | `hive.mjs`, `seats.mjs`, `crew.mjs` |
| Connectors your programs already have | `connectors.mjs` |
| Find my projects | `finder.mjs` |
| Studio | `studio.mjs`, `studio-door.mjs`, `studio-kie.mjs`, `studio-kie-menu.mjs`, `studio-kie-prices.mjs`, `studio-higgsfield.mjs`, `studio-apps.mjs`, `studio-review.mjs`, `video-editor.mjs`, `thumbnails.mjs` |
| Socials | `socials.mjs` and the file beside it that speaks to the posting service, `socials-writers.mjs`, `feeds.mjs`, `feeds-x.mjs`, `feeds-x-user.mjs`, `feeds-scrapecreators.mjs`, `voice.mjs` |
| Analytics, Team inbox, Connections, Mac control | `workbench.mjs`, `growth-sources.mjs`, and `server/integrations/` |
| Tools | `tools.mjs`, `tool-sandbox.mjs`, `draft-schedules.mjs` |
| Phone | `phone.mjs` (the link), `phone-rules.mjs` (what a paired phone may do), `qr.mjs` |

The server also imports a few rule files from `web/` (`web/socials-rules.js`, `web/feeds-rules.js`, `web/slide-rules.js`, `web/studio-fit.js`, `web/studio-price.js`): rules that the page and the server must agree on live there once.

## The page

| File | What it is |
| --- | --- |
| `web/index.html` | The frame: the list, the chat, the Studio, Socials, Settings. |
| `web/app.js` | Most of the page. It is split by comment banners: sidebar, top bar, thread, the inbox, desk, side panel, settings and find, live events, the Studio. |
| `web/hive.js` | Swarm, the look, notes, tools and phone panels. |
| `web/socials.js` and `web/socials-*.js` | The Socials tab. |
| `web/ui/*.js` | Smaller pieces, each a function that is handed what it needs: `box.js` (the prompt box), `crew.js` and `crew-picker.js` (who answers), `inline.js` (safe text to HTML), `keys.js` (shortcuts), `workbench.js` and what it loads (Analytics, the project inbox). |
| `web/styles.css`, `web/hive.css`, `web/ui/*.css` | The look. |

## Who may change things

| Guard | Where |
| --- | --- |
| Only this Mac, only the app's own page | `trusted()` in `server/index.mjs`, and the bind to `127.0.0.1` |
| The page's pass, the launch link that hands it out, the phone's pass and each door's pass | `server/pass.mjs`, and the gate at the top of the request handler in `server/index.mjs` |
| What a paired phone may ask, send and hear | `server/phone-rules.mjs` |
| What a program is started with | `childEnv` in `server/child-env.mjs` |
| A mode a program does not have | `#hold` in `server/agents.mjs`: never a looser one |
| What an agent's door may ask | the block for `/api/door/` in `server/index.mjs`, the tool list in `server/memory-door.mjs`, and `DOOR_TOOLS` in `server/agents.mjs` |
| A part that is off | `partsOfAddress` and `partOfDoor` in `server/parts.mjs`; `partSwitched` in `server/index.mjs` stops what was under way |
| Pages made by agents | `PAGE_RULES` in `server/index.mjs` |
| Scripts written by agents | `server/tool-sandbox.mjs` |
| Mac control | `server/integrations/app-control.mjs`, `server/integrations/app-door.mjs` |

[SECURITY.md](SECURITY.md) says what these guards do not stop.

## Mac helpers

| Built by | What | From |
| --- | --- | --- |
| `mac/build.sh` | The Mac window | `mac/App.swift`, `mac/Shell.swift`, `mac/OwnServer.swift`, `mac/Dictation.swift`, `mac/Alerts.swift` |
| `mac/release.sh` | The app people download: the window with the server and Node inside it, in a disk image | all of the above, `bin/in-app.mjs`, and `server/programs.mjs`, which fetches Claude's and Codex's programs |
| `mac/build.sh` | `build/app-control`, for Mac control | `server/integrations/AppControl.swift` |
| `mac/build-thumbnail.sh` | `build/thumbnail`, for small pictures | `server/Thumbnail.swift` |

`scripts/install-mac.sh` calls `mac/build.sh` (its steps are in `scripts/install-rules.mjs`). Without these helpers the app still runs in a browser, without the window, small pictures and Mac control.

## The checks

| Suite | Command | Where | What it uses |
| --- | --- | --- | --- |
| Server | `npm test` | `server/tests/*.test.mjs` | `server/tests/helpers.mjs` starts a private server in a temporary folder. `server/tests/fake-agent.mjs` is a stand-in agent that speaks the real protocol. Stand-in services sit beside it (`fake-*.mjs`). |
| Page | `npm run test:page` | `tests/page/*.test.mjs` | `tests/page/window.mjs` opens the page in a window that never shows, through the tool `build/shell-tests`. |
| Mac window | `npm run test:mac` | `mac/tests/` | Builds and checks the window, and builds `build/shell-tests`. |

No check reads your real data folder, your Keychain or a real network.

## How to add things

| To add | Do this |
| --- | --- |
| An agent for yourself | An entry in `config.json` in your data folder. See [docs/config.md](docs/config.md). |
| An agent for everyone | An entry in `server/defaults.mjs`, and its program in `KNOWN` in `server/onmac.mjs`. |
| A tool at the agents' door | The tool in `server/memory-door.mjs`, its name in `DOOR_TOOLS` in `server/agents.mjs`, its address in the door block of `server/index.mjs`, and its part in `server/parts.mjs` and `partOfTool` in `server/memory-door.mjs`. |
| A part | An entry in `PARTS` and its addresses in `server/parts.mjs`. |
