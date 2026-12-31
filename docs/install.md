# Install and start

abracadabra is a small server on your Mac and a page in your browser. The quickest way is the [Mac app](https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg): open the file and drag abracadabra to Applications. It is for Apple silicon and macOS 14 or newer, and it needs nothing else. The rest of this page is about running it from the code. There is nothing on npm yet.

## What you need

| | |
| --- | --- |
| A Mac | macOS 14 or newer. Windows and Linux are not supported. |
| Node | 22 or newer. Check with `node --version`. |
| Git | To get the code. |
| One agent, signed in | See [Agents](#agents) below. |

## Get it

```sh
git clone https://github.com/glitch-rabin/abracadabra-app.git
cd abracadabra-app
npm install
```

`npm install` brings the two adapters the app drives Claude and Codex with. They carry the Claude Code and Codex programs, so the download is large (about 800 MB).

## Start it

| How | What it does |
| --- | --- |
| `npm run open` | Starts abracadabra and opens it in your browser. If it is already running, it only opens the page. `npm start` does the same. |
| `node bin/abracadabra.mjs --port 4800` | The same as `npm run open`, on another port. |
| `node bin/abracadabra.mjs --no-open` | Starts it and leaves the browser alone. |

Keep the Terminal window open. Ctrl+C stops abracadabra and its agents.

A one-line start is planned. Until this page names it, there is none: do not run a package from npm under a name that looks like this app's.

The first start on a new Mac shows a welcome: connect one agent, pick the parts you want, pick a project folder. After that it opens on your chats.

### The Mac app

The [download](https://github.com/glitch-rabin/abracadabra-app/releases/latest) is a real Mac app that carries everything, so it needs no Terminal and no Node. You can make the same app from the code:

```sh
zsh mac/release.sh out
```

It needs Xcode's command line tools, and Node as [nodejs.org](https://nodejs.org) hands it out. Open `out/abracadabra.dmg` and drag abracadabra to Applications. Opened straight from the disk image, it offers to move itself there.

| | |
| --- | --- |
| Claude and Codex | Not in the app. Press "Get Claude" or "Get Codex" and it fetches that one from npm, where its maker publishes it: about 190 MB for Claude, 150 MB for Codex. It checks every file's fingerprint and runs no install script. Then you sign in. |
| Closing the window | The app goes on, and so do your agents. |
| Quitting the app | Everything stops: the server and every agent. |
| Your data | In `~/.abracadabra`, the same place as when you run it from the code. If abracadabra already runs from the code, the app shows that one. |
| Other people's Macs | They refuse an app you made this way until Apple has checked it. The top of `mac/release.sh` says how that is done. |

## Agents

An agent is a program on your Mac that abracadabra starts and talks to. Each one uses its own sign-in. abracadabra never asks for a password.

| Agent | What it is | How to get it | How to sign in |
| --- | --- | --- | --- |
| Claude | Claude Code, on your Claude sign-in | Comes with the app | `claude auth login` |
| Codex | Codex CLI, on your ChatGPT sign-in | Comes with the app | `codex login` |
| Grok | Grok CLI, on your Grok sign-in | Install the `grok` program from xAI | `grok login` |
| Antigravity | Google's agent, answers with Gemini models | Install the `agy` program from Google. The agent's card offers Google's own install line. | `agy acp --login` |
| Hermes | Hermes agent, on its own model | Install the `hermes` program from Nous Research | Run `hermes setup` in Terminal once |
| Local | A model on this Mac, free and private | Install Ollama and pull a model | None |

You do not have to type the sign-in lines. Press **Sign in** on an agent's card and abracadabra opens a Terminal window that runs the line for you. You say yes in the browser, and the card turns ready by itself.

Good to know:

- Your own `claude` or `codex`, if you have one, is used for the sign-in. If you have none, the one that came with the app is used. Your Terminal does not know that one by its short name: `npm run doctor -- --details` prints the line that works.
- An agent whose program is not on this Mac shows as not installed. The others still work.
- Local answers with whatever model your Ollama has. It looks for Ollama at `http://localhost:11434`.
- To change the list, see [config.md](config.md).

## Doctor

```sh
npm run doctor
```

It says how the app and your agents stand, and it is made to be pasted into a bug report. It holds fixed words and versions only:

| It says | It never says |
| --- | --- |
| The abracadabra, Node and macOS versions, and whose chip the Mac has | A folder, an address or a port |
| Whether your data folder is in the usual place and whether a config file is used | Which file |
| Whether abracadabra is running | What else runs |
| One word per agent the app comes with: ready, not signed in, not installed, not answering, paused | A command, an account, a model or an error text |
| How many other agents you added | Their names |

"Installed, sign-in not checked" means that the program is there and has no way to say whether you are signed in to it.

It asks each program the same free question the app asks at start. Nothing is sent to a model.

For yourself there is a longer one:

```sh
npm run doctor -- --details
```

It adds your folders, the programs and addresses in use, error text, and the one step that is left for each agent. It is for you alone: do not paste it in public.

## The Mac window (optional)

The browser is the default. If you want abracadabra in a window of its own that starts when you log in:

```sh
zsh scripts/install-mac.sh
```

| What it does | |
| --- | --- |
| A login item | macOS starts the server when you log in, and starts it again if it stops. |
| An app | `abracadabra` in `~/Applications`: one window, a number on the Dock icon for answers you missed, Mac notifications. |

It needs Apple's Swift compiler. The script looks for it with `xcrun --find swiftc`. Without it no app is built, the login item is still set up, and `npm run open` opens the page in your browser.

It looks before it changes anything. It stops, changes nothing and says what it found when:

- something else answers on the port, or abracadabra already runs from a Terminal window, there or on another port with the same data folder
- another copy of abracadabra is installed that uses the same port, data folder or app
- the shell sets anything else the app reads, besides the three settings below. The login item would lose it at your next login. A key goes on its card in the app.

Three settings are taken over from the shell and written into the login item: `PORT`, `ABRACADABRA_HOME` and `ABRACADABRA_CONFIG`. Run it again, for example after an update, and what the login item already holds stays, unless this shell names it anew. That goes for the port too: once the login item has one, the port in `config.json` is not read. To change it: `PORT=4800 zsh scripts/install-mac.sh`.

Undo it with `zsh scripts/uninstall-mac.sh`. The login item and the app go to the Trash. If the login item had a data folder, a config file or a port of its own, it prints the line that installs again with the same ones. It leaves alone what another copy installed, and says so. Your chats are not touched.

## Update

When a new version is out, the app says so under the top bar, with the steps. It never replaces itself. The switch is in Settings, under General.

**The downloaded app:** get the new file, quit abracadabra, then drag the new one to Applications and pick Replace.

**From the code:**

```sh
git pull
npm install
```

Then start it again. Your chats, notes and choices live in your data folder, not in the code, so an update does not touch them.

## Remove

1. If you ran the Mac window install: `zsh scripts/uninstall-mac.sh`.
2. Delete the code folder.
3. Delete your data folder: `~/.abracadabra` (or `~/.crosstalk` on a Mac that used the app under its old name). This deletes your chats, notes and settings for good.
4. Keys you pasted into the app are in the Mac's Keychain, in items whose names start with `abracadabra.` or `abra.`. Remove them in the Keychain Access app.

Files that agents made are in the project folders you gave them. Removing abracadabra does not delete those.
