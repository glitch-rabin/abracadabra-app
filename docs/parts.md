# Parts

abracadabra starts small. Chats work from the first minute. Everything else is a part you switch on when you want it.

## Always there

- Chats: one agent, Compare (several answers side by side) and Swarm (one agent leads, the others take a part each).
- Your agents, their sign-in and their models.
- The shared memory, a brief per project, and notes.
- The inbox of what needs you.
- The connectors your agent programs already have, which you can share between them.

## The eight parts

| Part | What it does | What it needs |
| --- | --- | --- |
| **Studio** | Make pictures, video and sound with your agents. | An account with Higgsfield, Kie.ai, FLORA, Magnific, fal, Runway or another service your agent has a connector for. You pay with your credits there. |
| **Socials** | Read your feeds, draft posts, and send them when you say so. | Drafts need nothing. Posting needs a key for the posting service. Reading feeds needs a token from X, or a ScrapeCreators key for the other networks. |
| **Analytics** | Reports from your own numbers: visitors, search and ads. Its tab is called Growth. | One of: Google Analytics, Search Console, Meta Ads or Promptwatch. |
| **Team inbox** | Mail and requests arrive as tasks in a project. | An AgentMail key. It was built for one team and will probably not fit yours as it is. |
| **Connections** | A catalog of tools to connect, beside the ones your agents already have. | An account with each tool you pick. |
| **Tools** | Small tools you or your agents build, run with one click. | Nothing. A tool an agent wrote waits for your yes before its first run. |
| **Phone** | Reach the chats on this Mac from your phone. | It opens this Mac to your network, so it stays off until you pick it. Read [SECURITY.md](../SECURITY.md) first. |
| **Mac control** | Let agents bring forward and drive apps on this Mac. | The Connections part, where you pick the app. The Mac's Accessibility permission, your yes for every action, and the helper that the Mac window install builds. |

Every part has a short set-up guide in the app: what it needs, what that costs and where to get it. It opens when you switch a part on in Settings, and the first time you open a part you picked on the welcome. The line "Needs …" under a part brings it back.

## Which parts are on

| Your Mac | What you get |
| --- | --- |
| New: no chats yet | Every part is off. The welcome asks which ones you want. |
| Already has chats | Every part is on, as it always was, and there is no welcome. |

Your choice is kept in `parts.json` in your data folder. If that file is lost or cannot be read, every part is off until you choose again, and the page says so.

## Switch a part

- On the welcome, at the first start.
- Later, in Settings under **Parts**.
- For a script or a check: `ABRACADABRA_PARTS=all`, `none`, or a list such as `studio,phone`. This wins over what you switched and skips the welcome.

## What "off" means

A part that is off is not half there.

| | |
| --- | --- |
| The page | Its tab and its settings are not shown. |
| Changes | Its addresses on the server take no change. Reading stays open for your own page, so it can ask. A sign-in to a social account that comes back after Socials was switched off is not taken. |
| Agents | Agents are not told about its tools and are not handed them. A call from an agent to a part that is off is refused, also in a chat that began while it was on. |
| What was waiting | A card that waits for your yes in that part is closed with a no. Nothing that was asked for before runs later. A post, a reply or an upload that has not left yet when you switch is not sent. |
| In the background | Nothing of it runs: no feed is read, no job is started or looked after, no scheduled script. A scheduled draft whose time comes while Tools or Socials is off is skipped, and not made up for. The phone link is closed. |

What several parts share belongs to none of them: the accounts and tools connected to a project can still be changed on your own page while a part that uses them is off.

Two things happen outside this Mac and are not undone by the switch:

- A post you already scheduled goes out at its time: the posting service holds it. Take it off the schedule there, or in Socials before you switch the part off.
- A Studio job the service already works on is finished and paid for there. abracadabra looks for it again when Studio is back on.

The tools an agent is handed, by part:

| Part | Tools |
| --- | --- |
| Always | Shared memory (search, read, save), the Swarm's board and hand-offs, the state of the chat's workspace. |
| Studio | Look at models and the library, ask for something to be made, edit a video. |
| Socials | Read ideas and drafts, save a draft. A draft is never sent by an agent. |
| Tools | List, run and propose a personal tool. |
| Connections | List and read through accounts you opened to agents. |
| Mac control | Ask to act on the one app you assigned to a project. |

Switching a part off does not delete what it made or the keys you gave it.
