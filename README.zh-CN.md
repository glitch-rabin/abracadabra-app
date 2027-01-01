<p align="center">
  <picture>
    <source srcset=".github/readme/banner-still.webp" media="(prefers-reduced-motion: reduce)">
    <img src=".github/readme/banner.webp" width="100%" alt="abracadabra：字母一个接一个从蓝色颜料中砸出来">
  </picture>
</p>

<h3 align="center">你已经付费的所有 AI，都在一张桌子上。</h3>

<p align="center">
  <a href="https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg"><strong>下载 Mac 版</strong></a> ·
  <a href="https://abracadabra.codes/?utm_source=github&utm_medium=referral&utm_campaign=abracadabra&utm_content=readme-zh">网站</a> ·
  <a href="docs/README.md">文档</a> ·
  <a href="docs/faq.md">常见问题</a> ·
  <a href="SECURITY.md">安全</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

<p align="center">
  <a href="README.md">English</a> · 简体中文 · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a>
</p>

你为一堆 AI 工具付了钱，真正干活的只有一个，其余的都在等你复制粘贴。

abracadabra 让 Claude、Codex、Grok、Gemini、Hermes 和你的本地模型在 Mac 的同一个窗口里做同一件事。它们共用一份记忆，互相检查，把工作接力传下去。每个 Agent 都以自己的程序运行，用的是你已有的登录。

它免费、开源，没有账号体系，也没有自己的服务器，并且从不向你索要密码。

> 本页译自[英文 README](README.md)，如有出入，以英文版为准。应用界面和其他文档目前只有英文，所以按钮名称保留原文。

## 问一次，留下最好的答案

<img src=".github/readme/compare.webp" width="100%" alt="“注册量翻倍，收入没变，问题出在哪？”Claude、Codex 和 Grok 的回答并排显示">

**Compare**（对比）把同一个问题发给多个 Agent，并把回答并排放在一起。选一个，或者把它们合并。

## 每个 Agent 都带着自己的工具

<img src=".github/readme/tools.webp" width="100%" alt="六个 Agent，上方是各自的工具：Notion、GitHub、Figma、HubSpot、Slack 等">

Codex 连着你的 GitHub，Claude 连着你的 Notion。把它们放到一张桌子上，工具和技能（skills）都会一起带过来。

一个 Agent 有的，其他 Agent 也能用：打开一个开关，就能在 Agent 之间共享连接器。每个项目的文件和工具各自独立。

## 把正在进行的对话带过来

<img src=".github/readme/bring.webp" width="100%" alt="用 ID 接续一段 Codex 对话：Claude 反驳其中的方案并 @Codex，Codex 同意后又 @Grok">

在 Codex 或 Claude Code 里聊到一半？向那个对话要它的会话 ID，粘贴到这里。Agent 会在你的 Mac 上找到它，从你停下的地方继续。

然后让它们辩论。Agent 在回答里写 `@Codex`，就会叫来 Codex。连续三轮之后，应用会停下来等你。

## 任务大的时候，派出一个 Swarm

<img src=".github/readme/swarm.webp" width="100%" alt="Claude 把一次发布拆成四个任务，交给 Codex、Grok 和 Antigravity">

**Swarm**（协作组）由一个 Agent 带队，其他的各领一部分，你看着任务板就行。带队的 Agent 可以为每个任务选用不同的模型。

你也可以自己把它们串起来：Claude 规划，Codex 动手，Grok 挑毛病。

## 把每份订阅都用满

<picture>
  <source srcset=".github/readme/maxout-still.webp" media="(prefers-reduced-motion: reduce)">
  <img src=".github/readme/maxout.webp" width="100%" alt="Agent 们依次把 Higgsfield、FLORA、Kie.ai、Magnific、Runway 和 fal 填满">
</picture>

Higgsfield、FLORA、Kie.ai、Magnific，你在为哪个付费都行。费用由你点头，Agent 负责把额度用起来，成果都汇总到同一个 **Studio**。

## 只需说一遍

<img src=".github/readme/memory.webp" width="100%" alt="共享记忆：项目里每个 Agent 都会读的笔记">

每个项目有一份共享记忆和一份简介（brief）。所有 Agent 读的是同样的笔记，你不用再逐个解释项目。

<a id="install"></a>

## 安装

**[下载 Mac 版](https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg)**（Apple 芯片，macOS 14 或更高版本）。打开文件，把 abracadabra 拖进“应用程序”。它已签名，并通过了 Apple 的检查。

### 或者从源码运行

你需要一台装有 macOS 14 或更高版本的 Mac、[Node](https://nodejs.org) 22 或更高版本，以及 Git。

```sh
git clone https://github.com/glitch-rabin/abracadabra-app.git
cd abracadabra-app
npm install
npm run open
```

它会在浏览器中打开，并且已经以你的身份登录。请保持“终端”窗口打开：按 Ctrl+C 会停止应用和它的 Agent。下载量约 800 MB，因为其中包含 Claude Code 和 Codex 程序。

> [!NOTE]
> npm 上没有我们的任何东西，请不要运行名字相似的包。Intel Mac 请从源码运行。想自己构建 Mac 应用，请看 [the Mac app](docs/install.md#the-mac-app)。

### 最初的五分钟

1. **登录一个 Agent。** 点它卡片上的 **Sign in**。“终端”窗口会运行该 Agent 自己的登录流程，你在浏览器里确认即可。
2. **选择组件。** 也可以跳过：没有任何组件，聊天也能用。
3. **添加项目。** **Find my projects** 会列出这台 Mac 上看起来像项目的文件夹。
4. **提问。** 输入内容并按回车。然后把输入框切换到 **Compare**，再勾选第二个 Agent。

遇到问题？运行 `npm run doctor`，它会告诉你在这台 Mac 上检查到了什么。

## 支持的 Agent

| Agent | 运行方式 | 你要做的 |
| --- | --- | --- |
| Claude | Claude Code，使用你的 Claude 订阅 | 登录 |
| Codex | Codex CLI，使用你的 ChatGPT 订阅 | 登录 |
| Grok | xAI 的 Grok CLI，使用你的 Grok 订阅 | 先安装，再登录 |
| Gemini | Google 的 Antigravity | 先安装，再登录 |
| Hermes | Nous Research 的 Hermes | 先安装，再设置 |
| Local | 这台 Mac 上 Ollama 里的任意模型 | 安装 Ollama 并拉取一个模型 |

**带上你自己的 Agent。** 只要支持开放的 [Agent Client Protocol](https://agentclientprotocol.com)，在设置文件里[加一小段配置](docs/config.md#add-an-agent)就能加入。OpenCode、Cursor、GitHub Copilot CLI 和 Goose 都支持这个协议。我们还没有在这里试过它们，欢迎告诉我们效果如何。

**已经在用 T3 Code 或 OpenCode？** 继续用，和这个搭配着来。[它们如何配合（英文）](docs/faq.md#how-is-it-different-from-t3-code-or-opencode)。

## 从小处开始，需要时再添加组件

<img src=".github/readme/parts.webp" width="100%" alt="欢迎页：选择组件，每个都有一个开关">

聊天、你的 Agent 和共享记忆始终可用。在一台新的 Mac 上，其他组件默认关闭，由你来打开。缺了什么？Fork 一份，自己做。

| 组件 | 作用 |
| --- | --- |
| Studio | 和 Agent 一起制作图片、视频和声音。 |
| Socials | 阅读信息流、起草帖子，在你同意时发送。 |
| Analytics | 基于你自己数据的报告：搜索、广告和营销活动。 |
| Team inbox | 队友和其他工具的请求会以任务形式送达。 |
| Connections | 可连接工具的目录。 |
| Tools | 你或 Agent 做的小工具，一键运行。 |
| Phone | 用手机访问这台 Mac 上的聊天。 |
| Mac control | 让 Agent 切换并操作这台 Mac 上的应用。 |

每个组件需要什么：[docs/parts.md](docs/parts.md)。

## 它能用你的权限做什么

> [!IMPORTANT]
> Agent 以你的身份运行。你能读取、修改和删除的，它们也能。在让 Agent 接触重要文件之前，请先读完这一节。

| | |
| --- | --- |
| 它听谁的 | 只听你的，而且只在这台 Mac 上（`127.0.0.1`）。其他账户和其他网站什么也得不到。只有当你打开 Phone 组件时，它才会向你的网络开放第二个服务。 |
| Ask first | 带文件夹的项目默认从这里开始：Agent 在修改文件或运行命令之前会先问你。Grok 自己决定何时询问。 |
| Don't ask | 应用会替你对所有询问说“是”，包括运行命令。打开之前，它会向你确认一次。 |
| Agent 制作的页面 | 显示在锁定的框架里。在你允许某个页面之前，它不会从互联网加载任何内容。 |
| 密钥 | 保存在 Mac 的“钥匙串”中，或者用存放在钥匙串里的密钥加密。任何以你的身份运行的程序（包括 Agent）都能在那里读取它们。 |
| 发帖与花费 | 只有你发送时，帖子才会发出。需要花费额度的 Studio 任务会等你同意，除非你设置了每日额度。 |

完整说明（英文，包括已知的不足）：[SECURITY.md](SECURITY.md)。

**哪些内容会离开你的 Mac：** 你的提问，以及 Agent 为回答而读取的内容，会发送给该 Agent 所属的公司，和你单独使用它的程序时一样。各组件会与你为它们设置的服务通信。如果你在浏览器里用语音输入，浏览器可能会把声音发送给它的开发商；Mac 窗口则在你的 Mac 上处理。应用每天会向 GitHub 查询一次是否有新版本，你可以在 Settings 的 General 里关闭。不会有任何内容发送给 abracadabra 的作者。

## 那你想卖我什么？

什么也不卖，没有付费版。你付的是已有的订阅，同时问三个 Agent 就会消耗三份订阅的额度。订阅能怎么用由各家公司的条款决定，请阅读你所用订阅的条款。

## 文档

以下文档目前只有英文。

| 使用 | 修改代码 |
| --- | --- |
| [安装与启动](docs/install.md) | [代码结构](ARCHITECTURE.md) |
| [组件](docs/parts.md) | [参与贡献](CONTRIBUTING.md) |
| [设置与数据文件夹](docs/config.md) | [给处理这份代码的 Agent](AGENTS.md) |
| [常见问题](docs/faq.md) | [安全](SECURITY.md) |

## 参与贡献

欢迎提交小的错误修复和文档修正，也包括这份翻译里的错误。新功能请先提想法，不要直接提交代码。请先阅读 [CONTRIBUTING.md](CONTRIBUTING.md)：所有内容都由一个人审核。

## 为什么有这个项目

abracadabra 就是我平时工作的方式。很多人一直问我要，所以我决定分享出来。我自己用的版本有些不同，但对很多人来说，这一版是个不错的起点。

它还没完成，还差得远。我会继续更新，并陆续推送到这个仓库。

想改什么都可以。如果你发布自己的版本，请给它起个自己的名字。

[theglitch.ai](https://www.theglitch.ai/?utm_source=github&utm_medium=referral&utm_campaign=abracadabra&utm_content=readme-zh)

## 许可证与名称

代码采用 [MIT 许可证](LICENSE)。名称、文字标志和图标不在其内：见 [TRADEMARK.md](TRADEMARK.md)。他人制作的字体和标志列在 [THIRD-PARTY.md](THIRD-PARTY.md)。

Claude、Codex、Grok、Gemini、Antigravity、Hermes 和 Ollama 是其各自所有者的名称。abracadabra 与它们没有关联。
