# Contributing

abracadabra has one maintainer, who builds it for daily use. That decides what gets merged. Forks are welcome and expected: if you want it to work another way, change your copy.

## What is welcome

| | |
| --- | --- |
| A small bug fix | With a check that fails before your fix and passes after. |
| A docs fix | A wrong command, a missing step, an unclear sentence. |
| A correction to an agent's entry | The list in `server/defaults.mjs`: a sign-in line that changed, a mode name, a check that no longer matches. Say which version of the program you tried. |

## What will not be merged

- New parts, new tabs, new providers or new agents in the default list.
- Rewrites: another language, a framework, a bundler, a build step.
- Whole-file reformatting.
- New dependencies. There are two today.
- Anything that can only be checked with the maintainer's own accounts.
- Anything that loosens who may change things: the page's pass, the agents' door, the locked frame that pages made by agents run in, or the bind to `127.0.0.1`.
- Telemetry of any kind.

A pull request that does one of these may be closed without a long answer. That is not a judgment of the idea. Build it in your fork.

For a feature idea, open an issue with the **Idea** form and describe the problem first. Do not start with the code.

## Before you open a pull request

1. One change per pull request.
2. Run the checks that cover what you touched (below) and say in the pull request which ones you ran.
3. For anything you can see on the page, add a picture of before and after.
4. No keys and no personal data in fixtures. Use made-up names and handles.

## The checks

You need a Mac and Node 22 or newer.

| Command | What it checks | What it needs |
| --- | --- | --- |
| `npm test` | The server, with free stand-in agents. | Node. One check builds two short clips, so `ffmpeg` must be on your path. |
| `npm run test:mac` | The Mac window. It also builds the tool the page checks use. | Apple's Swift compiler. |
| `npm run test:page` | The page itself, in the engine the Mac window uses, in a window that never shows. | The tool that `npm run test:mac` builds. |

Good to know:

- The checks never touch your real data folder or your Keychain. Each one starts a private copy of the server in a temporary folder, with stand-in agents that cost nothing.
- The page checks are slow and heavy. While you work, run only the files your change touches, one at a time: `node --test --test-concurrency=1 tests/page/NAME.test.mjs`.
- A server check file runs alone the same way: `node --test server/tests/NAME.test.mjs`.

## How the code is written

- Plain Node and a plain web page. No build step: what you edit is what runs.
- Comments say why, in plain words.
- A check is written before the code it covers, and it must fail first.
- Read [ARCHITECTURE.md](ARCHITECTURE.md) before a larger change. If you work with an agent, give it [AGENTS.md](AGENTS.md).

## Security problems

Do not open a public issue. See [SECURITY.md](SECURITY.md).
