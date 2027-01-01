# Questions

## What does it cost?

Nothing. abracadabra is free and its code is open under the MIT licence. There is no paid tier and no account.

You pay what you already pay: your plans with the labs whose agents you use. Every ask spends usage on that plan. Asking three agents at once spends on three plans.

Parts can cost money of their own. The Studio spends credits at the service you set up for it. Socials needs a key for the posting service.

## Whose subscription is used?

Yours. abracadabra starts each lab's own program on your Mac (Claude Code, Codex, Grok, Antigravity, Hermes), and that program uses the sign-in you gave it. abracadabra holds no sign-in for them and never asks for a password.

## Am I allowed to use my plan this way?

That is decided by each lab's terms, not by this project, and terms change. Read the terms for the plans you use. If a lab's terms do not allow it, do not use that agent here.

A local model through Ollama has no plan and no terms of this kind.

## What leaves my Mac?

abracadabra has no server of its own, so nothing is sent to its maker. The page is served from your Mac. What does leave:

| What | Where it goes |
| --- | --- |
| What you ask, and what an agent reads to answer | To that agent's lab, through the agent's own program. The same as using that program by itself. |
| What a part does | A part you switched on talks to the services you set up for it: the Studio to its picture and video service, Socials to the posting service and the feeds you connect, Connections to the tools you connect. Pictures in a feed are loaded from the network they come from. |
| Dictating | In the Mac window your speech is turned into text on your Mac. In a browser, that browser may send the sound to its maker. |
| The phone link | Only when you switch Phone on. Over the internet it runs through Tailscale or a Cloudflare tunnel, whichever you use. See [SECURITY.md](../SECURITY.md). |
| A look for a newer version | Once a day the app asks GitHub which release is the newest. The question holds nothing about you and not even your version, but GitHub sees your IP address, as any site you open does. Settings, General, switches it off. |
| Pages an agent makes | A page shown under an answer loads nothing from the internet until you allow that page. A page you allowed may load pictures, styles and scripts over `https`. See [SECURITY.md](../SECURITY.md). |

A local model answers on your Mac and sends nothing out.

## Can I bring in a conversation from Codex or Claude Code?

Yes, without an import button. Both programs keep their chats as files on your Mac, with the conversation's ID in the file name (`~/.codex/sessions` and `~/.claude/projects`). Ask the conversation for its ID, paste the ID into a chat here, and tell an agent to read it.

- Pick an agent that can read files. Local can't. It may ask you first.
- What it reads goes to its own lab. If Claude reads a Codex chat, that chat goes to Anthropic.
- It is a new chat that knows the old one. The old one stays where it is.
- A chat that only lives on a website is not on your Mac, so it cannot be found this way.

## Can the agents call each other?

Yes. Write `@` and a name, and that agent joins in. Agents do it in their own answers when you ask them to. After three turns in a row the app stops and waits for you, to protect your usage (`maxHops` in the settings file changes that).

## Where is my data?

In one folder: `~/.abracadabra` (or `~/.crosstalk` on a Mac that used the app under its old name). Chats, briefs, notes and settings are plain files there. Keys are in the Mac's Keychain. See [config.md](config.md).

## Why does the page say "Open abracadabra from this Mac"?

The app answers you only. The page is let in by the Mac window or by `npm run open`, not by the address alone. Run `npm run open` in the app's folder: if the app already runs, it only opens the page.

## Can I use a local model?

Yes. The agent called Local talks to Ollama at `http://localhost:11434` and answers with a model your Ollama has. Any other OpenAI-style chat server on your Mac can be added in `config.json`. See [config.md](config.md).

## Does it work on Windows or Linux?

No. It is built for the Mac: sign-in opens the Mac's Terminal, keys live in the Mac's Keychain, and several helpers are Mac programs.

## How is it different from T3 Code or OpenCode?

abracadabra is how its maker works, so this is not a contest. A lot of it overlaps.

- **OpenCode** is an open-source coding agent for the terminal, the desktop and your phone. It works with a long list of model providers.
- **T3 Code** puts the agents you already have in one place, on Mac, Windows, Linux, your phone and the web. It can start without a project, so you can use it for marketing or any other task too.
- **abracadabra** only runs on a Mac. Your agents share one memory per project, and pictures, posts and reports sit next to the chats.

You can mix them. T3 Code and abracadabra both work with the agents on your Mac and can open the same project folder. OpenCode is built into T3 Code, and it can join abracadabra with a [short entry in the settings file](config.md#add-an-agent). That one has not been tried here yet.

## Do I need the Mac window?

Only if you want it. The download is an app with its own window. From the code, abracadabra opens in your browser. See [install.md](install.md).

## Is there a download?

Yes, for Macs with Apple silicon: [abracadabra.dmg](https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg). It is signed, and Apple has checked it. On an Intel Mac you run it from the code. There is nothing on npm. See [install.md](install.md).

## Can agents change my files?

Yes, in the project folder you gave them, and with your rights. A project with a folder starts on **Ask first**: the agent asks before it changes a file or runs a command. You can loosen that per project. Read [SECURITY.md](../SECURITY.md) before you do.

## How do I remove everything?

See "Remove" in [install.md](install.md): the code folder, the data folder, and the keys in the Keychain.

## Who makes it?

One maintainer, at [theglitch.ai](https://www.theglitch.ai), who builds it for daily use. See [CONTRIBUTING.md](../CONTRIBUTING.md) for what help is welcome.
