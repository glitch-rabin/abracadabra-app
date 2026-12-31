# Security

Read this before you use abracadabra on files or accounts that matter. It says what the app can do with your rights, and where its guards stop.

## Report a problem

Do not open a public issue. Open a private security advisory on the repository: `https://github.com/glitch-rabin/abracadabra-app/security/advisories/new`. Say what you did, what happened, and which version (`npm run doctor` prints it).

## 1. What it is

abracadabra is a server on your Mac at `127.0.0.1:4700`. It starts agent programs (Claude Code, Codex, Grok and others) as you.

- An agent can read, change and delete any file you can, and run any command you can. What holds it back is each program's own questions, and the setting in point 2.
- If you ran the optional Mac window install, the server starts when you log in and starts again if it stops.
- The server listens on this Mac only, and answers you only. The page opens through a link that is made from a secret in your data folder and works once (point 6). Without it nothing is shown, not even a chat to read.
- Once a day it asks GitHub which release is the newest, with nothing about you in the question. It downloads and installs nothing by itself. Settings, General, switches it off.
- It refuses requests whose address is not `127.0.0.1` or `localhost`, requests from other websites, and anything that is not sent the way its own page sends it.

## 2. The three settings for what agents may do

Each project has one of three settings.

| Setting | What it means |
| --- | --- |
| **Ask first** | The agent asks before it changes a file or runs a command. A project with a folder starts here. |
| **Change freely** | The agent changes files in the project folder without asking. Commands may still ask. A project without a folder starts here. |
| **Don't ask** | The app says yes for you, at once, to every question every agent asks in that project, commands included, until you switch it back. Switching it on also says yes to the questions that were waiting in that project, except the ones of an agent that read your social feeds and the ones for Mac control. A Studio job that costs credits still waits for your yes, unless it fits in the daily allowance you set (point 3). |

The first time you switch a project to **Don't ask** on a machine, the app says in plain words what that does and waits for your yes. The server asks for that yes too, so no page and no script gets around it.

Know this:

- Codex, Claude, Antigravity and Hermes follow the first two settings through their own modes. Grok has no such mode and decides by itself when to ask.
- The app looks at the mode the program itself reports, right before every question goes out. When a program does not have the mode a project needs, or refuses it, the agent falls back to its asking mode. When that cannot be had either, it does not start in that chat, and the chat says so.
- When a program moves itself to a looser mode, in the middle of an answer or in what it does by itself after one, it is stopped. It gets a no to what it still asks, and is put back in the project's mode at once. When that fails its session is closed, and an answer that goes on all the same has its program ended. The chat says so, and shows what it did until then. A mode that only plans, or asks first, allows less and goes on.
- The one exception is a card you answered with a yes for more than this once. Its button says in the program's own words what you allow, such as "Yes, and use auto mode". The program may then go over to the mode the button names, and to no other. Where an "always" to an edit names no mode, it reaches as far as **Change freely**. It holds in that chat until you set the project to something else, or the agent starts again.
- A chat you move to another project while its agent works keeps to the project it was asked in until that answer is over, also for what the agent does by itself after it.
- An agent you added yourself with no `modes` in its entry is not held to one: the app does not know its modes.
- A setting you change while an agent works counts from its next answer. The app says so when one is still working.
- Under **Don't ask** there is one hold: after an agent read your social feeds, it asks again until that answer is over. Other text from outside (a web page, a file, a mail) gets no hold.
- Mac control is the exception: every action on an app needs its own yes, also under **Don't ask**.

## 3. What agents can do with no question

Every agent is handed a small set of tools by the app (its "door"). A call to one of them is allowed without a card. Most only read. These act:

| Tool | What it does |
| --- | --- |
| Save a note | Writes a note to the shared memory. Every later agent in the project reads it. The chat says so. |
| Delegate | In a Swarm, starts other agents on their own subscriptions. One that was only asked to read gets a no from the app when it asks to change, move or delete a file or to leave its mode, whatever the project allows. |
| Edit a video | Trims or captions a video in the project, with `ffmpeg`. |
| Save a draft | Writes a post draft to Socials. It never sends one. |
| Read through an account | Reads from a connected account, once you opened that account to agents. |
| Make in the Studio | Orders at once only inside a daily allowance that you set yourself. The app comes with none, so every job that spends credits waits for your yes. |

Sending a post, saying yes to a Studio job and approving a tool that an agent wrote are done on the app's own page only.

A tool that an agent wrote is only proposed. It runs after you approve it, in a sandbox with no network and no writes to your files.

The check that tells a door call from another call goes by the name the agent's own program gives the step. Words a model put into a call do not count (Grok names every tool inside the call, so for Grok alone that name is read), and a step that changes a file never passes as a door call. It trusts that program: one that lets a model choose a step's own title could still get a call through.

A helper that may only read can still run a command where the project allows commands without a card, and a command can write. Its program is in the mode that asks first, if the config names one for it. Grok, and an agent you add without modes, has none: there the no only comes when its program asks.

## 4. Pages an agent makes

An agent can hand over a page (one HTML file). It shows live under the answer, without a click.

- The page runs in a locked frame: it cannot reach the app, your chats, or any address on your Mac, and it cannot send forms.
- It loads nothing from the internet. What it carries inside itself works. Opened big, a page has one line above it that says where it stands, with a button that allows that one page.
- The yes is for the page as it is, at the address it is shown from. A page that changed asks again. So does the same page under another name.
- It cannot move its frame to another site.
- Why: an address can carry whatever the agent put into the page. Loading from one, or moving to one, would send that out with no yes from you.

Where this guard stops:

- A page you allowed can send out what it holds. Allow a page only when you trust what is in it.
- A page can still open a direct connection to another machine (WebRTC). The page's rules do not name that, and the app does not stop it.
- A page you open in your browser by its own address is no longer inside the app, and can move itself to another site there.
- On the phone's link a page is never allowed, and the yes cannot be given there.
- `"pagesFromInternet": "always"` in `config.json` switches the guard off for every page. A config file under the app's old name (`crosstalk.config.json`, or one named through `CROSSTALK_CONFIG`) that says nothing has it off too, as before the guard existed, until it says `"ask"`.

## 5. Keys

| | |
| --- | --- |
| Where | Keys you paste are kept in the Mac's Keychain, in items whose names start with `abracadabra.` or `abra.`. What a connected account needs is kept as encrypted files in `connections/` in your data folder, with the key to them in the Keychain. |
| The page and the logs | A key is never sent to the page and never written to a log by the app. |
| Your shell | An agent program does not get what you exported in your shell. It gets the Mac's basics (home folder, `PATH`, language), how this Mac reaches the network (a proxy, a certificate), and the names you list yourself with `passEnv` ([docs/config.md](docs/config.md)). |
| The gap | Any program that runs as you can read those Keychain items and your own files, and that includes a command an agent runs. An agent's command may also start a shell that reads your profile, and with it what you export there. |

What an agent program prints as an error goes into `logs/` in your data folder, in files only you can read. What looks like a key is taken out first: known key shapes, what stands behind a name such as key, token or password and a colon or an equals sign, and a password inside an address. Behind such a name and a space alone, only what looks like a key is taken out, so the ordinary words of an error stay. That is a filter, not a promise: look before you share a log.

## 6. Other people and programs on your Mac

The app's page holds a pass. Reading and changing both need it. The page gets it through a launch link, which the Mac window and `npm run open` make from a secret in your data folder. The link works once, for two minutes, on the one port it was made for.

- Another account on this Mac can reach the port, and gets nothing: no chat, no list, no event. It can see that abracadabra runs.
- Another website in your browser gets nothing.
- An agent's command or a script that calls the port by the way gets nothing.
- Before the window or `npm run open` signs in, it asks the server to prove that it holds your secret, on that very port. A different program that sits there is told apart and is sent nothing.
- The pass expires when the server stops. An open page asks the new server to prove it knows the data folder's secret before signing back in. Its key for doing that stays in memory. A page you closed needs a new link after a restart.

Where it stops:

- The pass is not a wall against a program that runs as you. Such a program can read the secret in your data folder and sign itself in. That includes a command an agent runs, so an agent that gets one command through could answer its own questions.
- Whoever uses your browser profile while the server runs is in. A page left open can sign itself back in for 30 days.
- To sign out every window and page at once: stop the app, delete the file `pass` in your data folder, start the app. A new secret is made, and every old pass and link is worth nothing. Paired phones stop working too and have to be paired again. They stay on the list until you take them off there (point 7) or their 30 days are over.
- Browsers send cookies for `127.0.0.1` to other ports on that address. In owner mode the cookie alone opens only the packaged page. Private requests also need a pass kept in browser storage for this origin, including its port. The event stream and media use separate passes. A page made by an agent sees a grant for just its own address. The Mac window keeps its own store.
- `"localAccess": "open"` in `config.json` lets every program and every account on this Mac read, as before this existed. A config file under the app's old name (`crosstalk.config.json`, or one named through `CROSSTALK_CONFIG`) that says nothing has it open too, until it says `"owner"`.

## 7. Phone

The Phone part is off until you switch it on. Do not switch it on without reading this.

- Once on, a second server listens on all of this Mac's network addresses. Without a pairing it shows nothing. With the tunnel it listens on this Mac only.
- The link over the internet runs through a tunnel program. When that program does not start, the page says why: a link that was off is closed again, and one that was on already stays as it was. When the program ends by itself later, the whole link is closed and the page says why.
- You pair a phone with a code that the Mac's own page asks for. The code works once, for five minutes, and is shown nowhere else.
- In local network mode the link is plain HTTP. Anyone on the same Wi-Fi who can listen can read along and copy the pass of a paired phone. Use a network you trust.
- A pairing ends after 30 days, on the Mac, whatever the phone says. Taking a phone off the list, or switching the link off, cuts it at once, also a page it has open.
- A paired phone has a narrow pass. It may read your chats, start a chat, write, attach a file, stop an agent, and answer what an agent asks.
- Everything else is refused with "Do this on your Mac": where agents work, **Don't ask**, a new project, your briefs and notes, keys, an install, a sign-in, a post, a yes to a Studio job, switching a part, files that no answer in a chat shows.
- While the Phone part is on, a link that was on comes back by itself after a restart, the way you chose it. A tunnel has a new address then, so a phone has to be paired again. When the tunnel does not start, the link stays off and the page says so. Switching the part off closes the link.

Where the narrow pass stops:

- Whoever holds a paired phone's pass can read every chat and can say yes to an agent's question.
- In a project you set to **Don't ask**, a chat started from the phone runs without questions, as any chat there does.
- `"phone": "wide"` in `config.json` gives a paired phone nearly everything the page can do. A config file under the app's old name (`crosstalk.config.json`, or one named through `CROSSTALK_CONFIG`) that says nothing has the wide pass too, as before, until it says `"narrow"`.

## 8. Text from outside can steer an agent

A web page an agent fetches, a file in a repository, a mail, a post in a feed: any of it can carry instructions meant for the agent. The agent may follow them. With **Ask first** you see the question before it acts. With **Don't ask** you do not.

## 9. Your data, and removing it

Everything is in one folder: `~/.abracadabra` (or `~/.crosstalk` on a Mac that used the app under its old name). Chats, briefs, notes and settings are plain files. The secret the passes are made from is in a file there that only you can read.

To remove everything, see "Remove" in [docs/install.md](docs/install.md).
