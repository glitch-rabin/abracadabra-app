# For agents that work on this code

Read this before you change anything. Then read [ARCHITECTURE.md](ARCHITECTURE.md) for where things are, and [CONTRIBUTING.md](CONTRIBUTING.md) for what is wanted.

## What must never break

1. **The server answers this Mac only.** It binds to `127.0.0.1`, and `trusted()` in `server/index.mjs` refuses other hosts and other websites. Do not widen either.
2. **Everything needs a pass, reading too.** The page's pass (handed out for a launch link only), the phone's and each door's come from `server/pass.mjs`. A door's pass never opens the page's addresses, and a phone's opens only what `server/phone-rules.mjs` lists. Do not add an address that answers without one.
3. **An agent cannot answer for the person.** Saying yes to a question, sending a post, approving a Studio job or a tool is done on the app's own page only.
4. **Nothing personal in the code folder.** Chats, picks, parts and keys live in the data folder and the Keychain (`server/setup.mjs`). The app must start with no config file.
5. **A new Mac starts with the core only.** Parts are off until switched on (`server/parts.mjs`). A part that is off takes no change, runs nothing in the background, and its tools are neither offered to agents nor answered. New work in a part needs its place in `partsOfAddress` or `partOfDoor`, and in `partSwitched`.
6. **Checks never touch real data.** They use a temporary data folder, a stand-in home, stand-in agents and no Keychain (`server/tests/helpers.mjs`). Keep it that way.
7. **No key in a file or a log.** Keys go to the Keychain through `server/keychain.mjs`.
8. **A program gets only what it needs.** Start an agent or any helper that is not the Mac's own with `childEnv` from `server/child-env.mjs`, never with the server's environment.
9. **An agent is never looser than its project says.** A mode that is missing or refused leads to the asking mode or to no start, never to the next best one (`#hold` in `server/agents.mjs`).

## How to verify

- Write the check first and see it fail. Then write the code.
- Server change: run the check files that load the module you changed, for example `node --test server/tests/parts.test.mjs`. `npm test` runs them all.
- Page change: `node --test --test-concurrency=1 tests/page/NAME.test.mjs`. The page checks need the tool that `npm run test:mac` builds, and they are heavy: run only the files you touched, one at a time.
- Never test against a running copy that holds real chats. Start a private one: the helper `startServer` in `server/tests/helpers.mjs` does it.
- Say in your report which checks you ran and which you did not.

## Where code lives

| You want to change | Look in |
| --- | --- |
| How the app starts, the data folder, the agent list | `bin/abracadabra.mjs`, `server/setup.mjs`, `server/defaults.mjs` |
| How an agent is found, checked, started | `server/agents.mjs`, `server/acp.mjs`, `server/onmac.mjs` |
| What an agent is told | `server/prompts.mjs` |
| The tools an agent is handed | `server/memory-door.mjs`, and the door block in `server/index.mjs` |
| Addresses the page calls | the request handler in `server/index.mjs` |
| Which parts exist and what belongs to them | `server/parts.mjs` |
| The page | `web/app.js` (by its comment banners), `web/ui/` |

## House rules

- Plain Node and a plain page. No build step, no new dependency, no framework.
- Comments say why, in plain words.
- One change per pull request. No reformatting of lines you did not change.
- Use made-up names in checks and fixtures. No real handles, no real keys.
