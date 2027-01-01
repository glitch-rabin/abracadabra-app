<p align="center">
  <picture>
    <source srcset=".github/readme/banner-still.webp" media="(prefers-reduced-motion: reduce)">
    <img src=".github/readme/banner.webp" width="100%" alt="abracadabra, struck letter by letter out of blue paint">
  </picture>
</p>

<h3 align="center">Every AI you already pay for. On one desk.</h3>

<p align="center">
  <a href="https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg"><strong>Download for Mac</strong></a> ·
  <a href="https://abracadabra.codes/?utm_source=github&utm_medium=referral&utm_campaign=abracadabra&utm_content=readme">Website</a> ·
  <a href="docs/README.md">Docs</a> ·
  <a href="docs/faq.md">Questions</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  English · <a href="README.zh-CN.md">简体中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

You pay for a bunch of AI tools. One does the work, and the rest wait until you copy something over.

abracadabra puts Claude, Codex, Grok, Gemini, Hermes and your local models on the same job, in one window on your Mac. They share one memory, check each other and pass the work on. Each one runs as its own program, on the sign-in you already have.

It is free and open source. It has no account and no server of its own, and it never asks for a password.

## Ask once. Keep the best answer.

<img src=".github/readme/compare.webp" width="100%" alt="Sign-ups doubled, revenue didn't: the answers of Claude, Codex and Grok next to each other">

**Compare** puts one question to several agents and lays the answers next to each other. Pick one, or combine them.

## Each one brings its own tools.

<img src=".github/readme/tools.webp" width="100%" alt="Six agents, each under the tools it has: Notion, GitHub, Figma, HubSpot, Slack and more">

Codex has your GitHub, Claude has your Notion. Put them on one desk and it all comes along, skills too.

What one has, they can all use: one switch shares a connector between your agents. Every project keeps its own files and tools.

## Bring the chat you're already in.

<img src=".github/readme/bring.webp" width="100%" alt="A chat that picks up a Codex conversation by its ID: Claude argues against the plan and tags Codex, Codex agrees and tags Grok">

Halfway through something in Codex or Claude Code? Ask that chat for its conversation ID and paste it here. An agent looks it up on your Mac and picks up where you were.

Then tell them to argue. An agent that writes `@Codex` in its answer starts Codex. After three turns in a row the app stops and waits for you.

## Send a swarm when the job is big.

<img src=".github/readme/swarm.webp" width="100%" alt="Claude splits a launch into four tasks and hands them to Codex, Grok and Antigravity">

**Swarm** lets one agent lead. The others take a part each, and you watch the board. The lead can use another model for each job.

Or chain them yourself: Claude plans it, Codex builds it, Grok picks it apart.

## Max out every plan.

<picture>
  <source srcset=".github/readme/maxout-still.webp" media="(prefers-reduced-motion: reduce)">
  <img src=".github/readme/maxout.webp" width="100%" alt="The agents fill up Higgsfield, FLORA, Kie.ai, Magnific, Runway and fal, one after the other">
</picture>

Higgsfield, FLORA, Kie.ai, Magnific, whatever you pay for. You okay the cost, your agents put the credits to work, and it all lands in one **Studio**.

## Tell them once.

<img src=".github/readme/memory.webp" width="100%" alt="The shared memory: notes that every agent in the project reads">

One shared memory and one brief per project. Every agent reads the same notes, so you stop explaining the project again to each of them.

## Install

**[Download for Mac](https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg)** (Apple silicon, macOS 14 or newer). Open the file and drag abracadabra to Applications. It is signed, and Apple has checked it.

### Or run it from the code

You need a Mac with macOS 14 or newer, [Node](https://nodejs.org) 22 or newer, and Git.

```sh
git clone https://github.com/glitch-rabin/abracadabra-app.git
cd abracadabra-app
npm install
npm run open
```

It opens in your browser, signed in as you. Keep the Terminal window open: Ctrl+C stops the app and its agents. The download is about 800 MB, because the Claude Code and Codex programs come with it.

> [!NOTE]
> There is nothing on npm. Do not run a package under a name that looks like this one. On an Intel Mac, run it from the code. To make the Mac app yourself, see [the Mac app](docs/install.md#the-mac-app).

### The first five minutes

1. **Sign in to one agent.** Press **Sign in** on its card. A Terminal window runs that agent's own sign-in, and you say yes in the browser.
2. **Pick your parts.** Or skip it: chats work without any.
3. **Add a project.** **Find my projects** lists the folders on this Mac that look like projects.
4. **Ask.** Type and press Return. Then switch the box to **Compare** and tick a second agent.

Something not working? `npm run doctor` says what it found on this Mac.

## The agents

| Agent | Runs on | What you do |
| --- | --- | --- |
| Claude | Claude Code, your Claude plan | Sign in |
| Codex | Codex CLI, your ChatGPT plan | Sign in |
| Grok | xAI's Grok CLI, your Grok plan | Install it, then sign in |
| Gemini | Google's Antigravity | Install it, then sign in |
| Hermes | Hermes from Nous Research | Install it, then set it up |
| Local | Any model in Ollama, on this Mac | Install Ollama and pull a model |

**Bring your own.** An agent that speaks the open [Agent Client Protocol](https://agentclientprotocol.com) can join with a [short entry in the settings file](docs/config.md#add-an-agent). OpenCode, Cursor, GitHub Copilot CLI and Goose all speak it. They have not been tried here yet, so tell us how it goes.

**Already on T3 Code or OpenCode?** Keep them, and mix them with this. [Here is how they fit together](docs/faq.md#how-is-it-different-from-t3-code-or-opencode).

## Start small. Add parts when you want them.

<img src=".github/readme/parts.webp" width="100%" alt="The welcome: pick your parts, each with a switch">

Chats, your agents and the shared memory are always there. On a new Mac everything else is off until you switch it on. Missing one? Fork it and build your own.

| Part | What it does |
| --- | --- |
| Studio | Make pictures, video and sound with your agents. |
| Socials | Read your feeds, draft posts, and send them when you say so. |
| Analytics | Reports from your own numbers: search, ads and campaigns. |
| Team inbox | Requests from teammates and other tools arrive as tasks. |
| Connections | A catalog of tools to connect. |
| Tools | Small tools you or your agents build, run with one click. |
| Phone | Reach the chats on this Mac from your phone. |
| Mac control | Let agents bring forward and drive apps on this Mac. |

What each one needs: [docs/parts.md](docs/parts.md).

## What it can do with your rights

> [!IMPORTANT]
> Agents run as you. They can read, change and delete what you can. Read this before you point one at files that matter.

| | |
| --- | --- |
| Who it answers | You, on this Mac only (`127.0.0.1`). Other accounts and other websites get nothing. The Phone part, only once you switch it on, opens a second server to your network. |
| Ask first | A project with a folder starts here: an agent asks before it changes a file or runs a command. Grok decides by itself when to ask. |
| Don't ask | The app says yes for you to every question, commands included. It asks you once before you switch this on. |
| Pages agents make | Shown in a locked frame. A page loads nothing from the internet until you allow that page. |
| Keys | Kept in the Mac's Keychain, or encrypted with a key that is. Any program that runs as you, an agent included, can read them there. |
| Posting and spending | A post goes out only when you send it. A Studio job that costs credits waits for your yes, unless you set a daily allowance. |

The long version, with the known gaps: [SECURITY.md](SECURITY.md).

**What leaves your Mac:** what you ask, and what an agent reads to answer, goes to that agent's lab, the same as when you use its program by itself. Parts talk to the services you set up for them. If you dictate in a browser, that browser may send the sound to its maker; the Mac window does it on your Mac. Once a day the app asks GitHub if there is a newer version; you can switch that off in Settings, under General. Nothing goes to the maker of abracadabra.

## What are you selling me?

Nothing. There is no paid tier. You pay for the plans you already have, and asking three agents spends on three plans. Each lab's terms decide how its plan may be used, so read them for yours.

## Documentation

| For using it | For changing it |
| --- | --- |
| [Install and start](docs/install.md) | [How the code is laid out](ARCHITECTURE.md) |
| [Parts](docs/parts.md) | [Contributing](CONTRIBUTING.md) |
| [Settings and the data folder](docs/config.md) | [For agents that work on this code](AGENTS.md) |
| [Questions](docs/faq.md) | [Security](SECURITY.md) |

## Contributing

Small bug fixes and docs fixes are welcome. New features start as an idea, not as code. Read [CONTRIBUTING.md](CONTRIBUTING.md) first: one person reviews everything.

## Why it's here

abracadabra is just how I work. A lot of people kept asking me for it, so I decided to share it. My own version is a bit different, but this one is a good starting point for many.

It's not finished, far from it. I'll keep updating it and push to the repo as we go.

Change anything you like. If you put your own version out there, give it your own name.

[theglitch.ai](https://www.theglitch.ai/?utm_source=github&utm_medium=referral&utm_campaign=abracadabra&utm_content=readme)

## Licence and names

The code is under the [MIT licence](LICENSE). The name, the wordmark and the icon are not: see [TRADEMARK.md](TRADEMARK.md). Fonts and logos made by others are listed in [THIRD-PARTY.md](THIRD-PARTY.md).

Claude, Codex, Grok, Gemini, Antigravity, Hermes and Ollama are names of their owners. abracadabra is not affiliated with them.
