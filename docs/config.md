# Settings and the data folder

You need no config file to start. This page is for when you want to change what the app starts from.

## Where things live

| What | Where |
| --- | --- |
| The code | The folder you cloned. Nothing of yours has to live there. |
| Your data | `~/.abracadabra`. On a Mac that ran the app under its old name it stays `~/.crosstalk` for as long as that folder exists. |
| Your choices for the app | `config.json` in the data folder. You write it by hand. It is optional. |
| Your picks per agent | `settings.json` in the data folder. The app writes it when you pick a model or an effort. |
| Which parts are on | `parts.json` in the data folder. The app writes it when you switch a part. |
| Pages you allowed | `pages-internet.json` in the data folder. The app writes it when you let a page an agent made load from the internet. |
| Your yes to **Don't ask** | `agreed.json` in the data folder. The app writes it the first time you say yes to what that setting does. |
| The secret the page's pass is made from | `pass` in the data folder. Only you can read it. Never share it. |
| Chats | `rooms/<id>/log.jsonl`, one line per message. Files you attached are in `rooms/<id>/files/`. |
| Projects | `projects/<id>/brief.md` and the lists `projects.json` and `rooms.json`. |
| About you | `about.md`. |
| Shared memory | Notes saved here are in `memory/`. |
| Logs | `logs/`, one file per agent. |
| Keys | The ones you paste are in the Mac's Keychain, not in a file. What a connected account needs is in encrypted files in `connections/`, with the key to them in the Keychain. A `KIE_API_KEY` or `AGENTMAIL_API_KEY` in the environment the app was started with is used too, and an `AGENTMAIL_API_KEY` in a file `.env` in the data folder. |

Lists and settings are written whole or not at all, so a crash in the middle leaves the file as it was. Chats are added to line by line: a crash in the middle can lose the line that was being written, and nothing before or after it.

## What the app starts from

The first that applies:

1. The file named in `ABRACADABRA_CONFIG`, whole. The word `defaults` in place of a file means: what the app comes with, whatever lies in the code folder.
2. `abracadabra.config.json` or `crosstalk.config.json` in the code folder, whole. This is how the app was set up before; a file like that still works. With both there, `abracadabra.config.json` is the one that counts.
3. What the app comes with, with `config.json` from your data folder laid over it.

`npm run doctor -- --details` says which one is in use ("Config file").

## config.json

A small JSON file. Name only what you want to change.

```json
{
  "you": "Sam",
  "port": 4811,
  "agents": [
    { "id": "grok", "off": true },
    { "id": "claude", "effort": "high" },
    { "id": "lmstudio", "name": "LM Studio", "kind": "openai", "baseUrl": "http://localhost:1234/v1" }
  ]
}
```

How it is laid over what the app comes with:

- A plain value takes the place of the app's.
- An agent entry with a known id changes that agent. Fields you do not name stay as they come.
- `"off": true` takes an agent off the list.
- An entry with a new id adds an agent, at the end.

Restart abracadabra after you change the file. A file that is not valid JSON stops the start with a message that names the file.

### Keys and their defaults

| Key | Default | What it is |
| --- | --- | --- |
| `name` | `abracadabra` | The name the page shows. |
| `you` | `You` | What agents call you. |
| `port` | `4700` | The port on `127.0.0.1`. `PORT` in the environment wins. |
| `maxHops` | `3` | How many hand-offs between agents may follow one ask, so a loop cannot burn your usage. |
| `historyLimit` | `30` | How many earlier messages an agent that starts fresh in a chat reads back. |
| `quietSeconds` | `1800` | An answer is stopped when the agent shows no sign of life for this long. The time it waits for your OK does not count. |
| `turnLimitSeconds` | `0` | A limit on a whole answer. `0` means none. |
| `maxFileMB` | `20` | How big a file on a message may be. |
| `picturesPerPrompt` | `6` | How many pictures one prompt carries. Each picture spends usage. |
| `pagesFromInternet` | `ask` | `ask`: a page an agent made loads nothing from the internet until you allow that page, with one button above the page. `always`: every such page may load scripts, fonts and pictures over `https`. Any other value keeps the guard on. A whole config file that does not name it gets `ask` too. Only a file under the app's old name (`crosstalk.config.json`, or one named through `CROSSTALK_CONFIG`) keeps what it had before this setting existed, until it names it. |
| `localAccess` | `owner` | Who the app answers on this Mac. `owner`: you only. The page opens through the Mac window or `npm run open`. `open`: every program and account on this Mac can read. Any other value means `owner`. A whole config file that does not name it gets `owner` too. Only a file under the app's old name (`crosstalk.config.json`, or one named through `CROSSTALK_CONFIG`) stays open until it names it. |
| `phone` | `narrow` | What a paired phone may change. `narrow`: it may chat and answer what an agent asks; the rest is done on the Mac. `wide`: nearly everything the page can do. Any other value keeps it narrow. A whole config file that does not name it gets `narrow` too. Only a file under the app's old name (`crosstalk.config.json`, or one named through `CROSSTALK_CONFIG`) keeps what it had before this setting existed, until it names it. |
| `studio.withoutAskingPerDay` | none | What agents may spend in the Studio per day without a card for each job, in each service's own credits, for example `{ "higgsfield": 500 }`. An order whose price is not known beforehand still asks. That is every order at kie.ai: its price list does not come with the app. Each order counts with its price, or with what the service charged where that is more. One that failed, was stopped or was taken off the wall counts too when it may have been charged for. With none, every job that spends credits waits for your yes. |
| `releases` | this project's GitHub page | Where the app looks, once a day, for a newer version. `false`: nowhere. If you put out a version of your own, name your own repository here or in `server/new-version.mjs`, or your people are told about ours. |
| `agents` | Claude, Codex, Grok, Antigravity, Hermes, Local | See below. |

## Agents

Two kinds:

| Kind | Use it for | Needs |
| --- | --- | --- |
| `acp` | An agent program on this Mac that speaks the Agent Client Protocol | `command`, optional `args` and `env` |
| `openai` | Any OpenAI-style chat server, such as Ollama or LM Studio | `baseUrl`, optional `model` and `apiKeyEnv` (the name of an environment variable; never put a key in the file) |

Fields of an agent:

| Field | What it is |
| --- | --- |
| `id` | A short name without spaces. It is how a chat remembers the agent. |
| `name`, `color`, `about` | What the page shows: the name, the dot's colour, one line about it. |
| `command`, `args`, `env` | For `acp`: the program, the words it is started with, and extra environment values. A `command` or `env` value that starts with `node_modules/` is found inside the app's own packages. |
| `baseUrl`, `model` | For `openai`: where the server answers, and which model to ask. Without `model` the app takes one the server lists. |
| `passEnv` | For `acp`: names of environment values this agent may take from the shell you started the app in, for example `["GITHUB_TOKEN"]`. By itself an agent gets the Mac's basics and the network settings, and nothing else you exported. |
| `signIn` | The line that signs you in. The **Sign in** button runs it in a Terminal window. |
| `setUp` | The line that sets its program up (`hermes setup`). It is shown when the program is there and cannot start its first chat. |
| `signInCheck` | A free command that tells whether you are signed in: `{ "command": "...", "ok": "text that means yes" }` or `{ "command": "...", "fail": "text that means no" }`. |
| `permissions` | `ask` (show a card in the chat), `always` or `never`. |
| `modes` | Which of the program's own modes to use when a project says **Ask first** (`ask`) and when it says **Change freely** (`edit`). Name one and the other stays as the app has it. A mode the program does not have, or refuses, is never swapped for a looser one: the agent uses `ask`, or does not start in that chat and says why. An agent of your own with no `modes` is not held to any: it asks when it wants to. |
| `effort` | How hard the agent thinks unless a chat picks otherwise, for example `low`, `medium` or `high`. Each program has its own levels; the picker in a chat shows them. |
| `pictures` | For `openai`: `true` when the model can see pictures. |

To see a full entry, read `server/defaults.mjs`: it is the list the app comes with.

### Add an agent

An agent program that speaks the Agent Client Protocol:

```json
{
  "agents": [
    {
      "id": "mine",
      "name": "Mine",
      "kind": "acp",
      "command": "my-agent",
      "args": ["acp"],
      "permissions": "ask"
    }
  ]
}
```

Put it in `config.json`, restart, and check it with `npm run doctor`. A program that is not found shows as not installed.

## Environment names

| Name | What it does |
| --- | --- |
| `ABRACADABRA_HOME` | Another data folder. One server at a time runs on a data folder: a second one, also on another port, says where the first one is and stops. |
| `ABRACADABRA_CONFIG` | A config file to start from, whole. Or the word `defaults`. |
| `PORT` | The port, over what the config says. |
| `ABRACADABRA_PARTS` | Which parts are on: `all`, `none`, or a list such as `studio,phone`. It wins over what you switched, and skips the welcome. Meant for scripts and checks. |

The app's own checks use a few more names to stand in for parts of the Mac: `ABRACADABRA_KEYCHAIN`, `ABRACADABRA_KEY_TOOL` and `ABRACADABRA_KEYCHAIN_FILE` (where keys are kept), `ABRACADABRA_USER_HOME`, `ABRACADABRA_APPS_DIRS` and `ABRACADABRA_BIN_DIRS` (where notes, apps and programs are looked for), `ABRACADABRA_WEB_DIR` (which page is served), `ABRACADABRA_KIE_PRICES` (a list of prices for kie.ai), `ABRACADABRA_TEST_LOOPBACK` and `ABRACADABRA_PHONE_PORT` (the phone's link). `ABRACADABRA_PROGRAMS` is set by the Mac app itself: the folder it keeps the Claude and Codex programs in. `ABRACADABRA_PACKAGE_SERVICE` is where its checks fetch them from in place of npm. Do not set them for daily use: the first three move your keys out of the Keychain.

A Mac set up before the rename may still say the older `CROSSTALK_` prefix (`CROSSTALK_HOME`, `CROSSTALK_PARTS`): those are taken over at the start. When both forms of one name are set, the app's own name wins.
