<p align="center">
  <picture>
    <source srcset=".github/readme/banner-still.webp" media="(prefers-reduced-motion: reduce)">
    <img src=".github/readme/banner.webp" width="100%" alt="abracadabra：青い絵の具の中から一文字ずつ打ち出されるロゴ">
  </picture>
</p>

<h3 align="center">すでに契約しているAIを、ひとつの机に。</h3>

<p align="center">
  <a href="https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg"><strong>Mac版をダウンロード</strong></a> ·
  <a href="https://abracadabra.codes/?utm_source=github&utm_medium=referral&utm_campaign=abracadabra&utm_content=readme-ja">サイト</a> ·
  <a href="docs/README.md">ドキュメント</a> ·
  <a href="docs/faq.md">よくある質問</a> ·
  <a href="SECURITY.md">セキュリティ</a> ·
  <a href="CONTRIBUTING.md">コントリビュート</a>
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · 日本語 · <a href="README.ko.md">한국어</a>
</p>

AIツールをいくつも契約しているのに、働いているのはひとつだけ。残りは、あなたがコピー＆ペーストするのを待っています。

abracadabraは、Claude、Codex、Grok、Gemini、Hermes、そしてローカルモデルを、Macのひとつのウィンドウで同じ仕事に取り組ませるアプリです。エージェントは同じメモリを共有し、互いの仕事を確認し、次へ引き継ぎます。どれもそれぞれ本来のプログラムとして、すでにお使いのサインインで動きます。

無料のオープンソースです。アカウント登録も専用サーバーもなく、パスワードを尋ねることもありません。

> このページは[英語版README](README.md)の翻訳です。内容が異なる場合は英語版が優先されます。アプリの画面とほかのドキュメントは今のところ英語のみのため、ボタン名は原文のまま載せています。

## 一度聞いて、いちばん良い答えを残す

<img src=".github/readme/compare.webp" width="100%" alt="「登録は2倍、売上は横ばい。何が問題？」という質問に、Claude、Codex、Grokの回答が並んでいる画面">

**Compare**（比較）は、ひとつの質問を複数のエージェントに送り、回答を横に並べます。ひとつ選んでも、まとめてもかまいません。

## それぞれが自分のツールを持ってくる

<img src=".github/readme/tools.webp" width="100%" alt="6つのエージェントと、それぞれが持つツール：Notion、GitHub、Figma、HubSpot、Slackなど">

CodexにはGitHub、ClaudeにはNotionがつながっている。同じ机に並べれば、ツールもスキルもそのままついてきます。

ひとつのエージェントが持つものは、みんなで使えます。スイッチひとつで、コネクタをエージェント同士で共有できます。ファイルとツールはプロジェクトごとに分かれています。

## 途中の会話を、そのまま持ち込む

<img src=".github/readme/bring.webp" width="100%" alt="IDでCodexの会話を引き継いだチャット：Claudeが計画に反論してCodexを呼び、Codexは同意してGrokを呼ぶ">

CodexやClaude Codeで作業の途中ですか？そのチャットに会話IDを聞いて、ここに貼り付けてください。エージェントがMacの中からその会話を探し、続きから始めます。

そのあとは議論させましょう。エージェントが回答に `@Codex` と書くと、Codexが動き出します。3回続くとアプリは止まり、あなたを待ちます。

## 大きな仕事にはSwarmを

<img src=".github/readme/swarm.webp" width="100%" alt="Claudeがローンチ準備を4つのタスクに分け、Codex、Grok、Antigravityに渡している画面">

**Swarm**（チーム作業）では、ひとつのエージェントがリーダーになり、ほかのエージェントが分担します。あなたはボードを見ているだけです。リーダーは仕事ごとに別のモデルを選べます。

自分でつなぐこともできます。Claudeが計画し、Codexが作り、Grokが粗を探す。

## 契約しているプランを使い切る

<picture>
  <source srcset=".github/readme/maxout-still.webp" media="(prefers-reduced-motion: reduce)">
  <img src=".github/readme/maxout.webp" width="100%" alt="エージェントがHiggsfield、FLORA、Kie.ai、Magnific、Runway、falを順番に満たしていく様子">
</picture>

Higgsfield、FLORA、Kie.ai、Magnific。契約しているものなら何でもかまいません。費用はあなたが承認し、エージェントがクレジットを活用し、できたものはすべてひとつの **Studio** に集まります。

## 説明は一度だけ

<img src=".github/readme/memory.webp" width="100%" alt="共有メモリ：プロジェクトのすべてのエージェントが読むノート">

プロジェクトごとに、共有メモリとブリーフ（概要）がひとつずつあります。どのエージェントも同じノートを読むので、プロジェクトを何度も説明する必要はありません。

<a id="install"></a>

## インストール

**[Mac版をダウンロード](https://github.com/glitch-rabin/abracadabra-app/releases/latest/download/abracadabra.dmg)**（Appleシリコン、macOS 14以降）。ファイルを開き、abracadabraを「アプリケーション」にドラッグしてください。署名済みで、Appleの確認も受けています。

### ソースコードから動かす場合

macOS 14以降のMac、[Node](https://nodejs.org) 22以降、Gitが必要です。

```sh
git clone https://github.com/glitch-rabin/abracadabra-app.git
cd abracadabra-app
npm install
npm run open
```

あなたとしてサインインした状態で、ブラウザに開きます。「ターミナル」のウィンドウは開いたままにしてください。Ctrl+Cを押すと、アプリとエージェントが止まります。Claude CodeとCodexのプログラムが含まれるため、ダウンロードは約800 MBです。

> [!NOTE]
> npmでは何も公開していません。似た名前のパッケージは実行しないでください。Intel Macではソースコードから動かしてください。Macアプリを自分でビルドする方法は[the Mac app](docs/install.md#the-mac-app)にあります。

### 最初の5分

1. **エージェントをひとつサインインする。** カードの **Sign in** を押します。「ターミナル」でそのエージェント自身のサインインが始まるので、ブラウザで許可してください。
2. **パーツを選ぶ。** 飛ばしてもかまいません。チャットはパーツなしで使えます。
3. **プロジェクトを追加する。** **Find my projects** が、このMacにあるプロジェクトらしいフォルダを一覧にします。
4. **質問する。** 入力してReturnキーを押します。次に入力欄を **Compare** に切り替え、2つ目のエージェントにチェックを入れてみてください。

うまく動かないときは `npm run doctor` を実行すると、このMacで見つかったことを教えてくれます。

## 使えるエージェント

| エージェント | 動かすもの | 必要なこと |
| --- | --- | --- |
| Claude | Claude Code（Claudeのプラン） | サインイン |
| Codex | Codex CLI（ChatGPTのプラン） | サインイン |
| Grok | xAIのGrok CLI（Grokのプラン） | インストールしてサインイン |
| Gemini | GoogleのAntigravity | インストールしてサインイン |
| Hermes | Nous ResearchのHermes | インストールして設定 |
| Local | このMacのOllamaにある任意のモデル | Ollamaを入れてモデルを取得 |

**自分のエージェントも使えます。** オープンな[Agent Client Protocol](https://agentclientprotocol.com)に対応したエージェントは、設定ファイルに[短い項目を書く](docs/config.md#add-an-agent)だけで参加できます。OpenCode、Cursor、GitHub Copilot CLI、Gooseはいずれも対応しています。ここではまだ試していないので、使ってみた結果をぜひ教えてください。

**T3 CodeやOpenCodeをもうお使いですか？** そのまま使い続けて、これと組み合わせてください。[組み合わせ方（英語）](docs/faq.md#how-is-it-different-from-t3-code-or-opencode)。

## 小さく始めて、必要になったら足す

<img src=".github/readme/parts.webp" width="100%" alt="ようこそ画面：スイッチでパーツを選ぶ">

チャット、エージェント、共有メモリはいつでも使えます。新しいMacでは、それ以外はあなたがオンにするまでオフのままです。足りないものがあれば、フォークして自分で作れます。

| パーツ | できること |
| --- | --- |
| Studio | エージェントと一緒に画像、動画、音声を作る。 |
| Socials | フィードを読み、投稿の下書きを作り、あなたの指示で送る。 |
| Analytics | 自分のデータからのレポート：検索、広告、キャンペーン。 |
| Team inbox | チームメイトやほかのツールからの依頼がタスクとして届く。 |
| Connections | 接続できるツールのカタログ。 |
| Tools | あなたやエージェントが作る小さなツール。ワンクリックで実行。 |
| Phone | このMacのチャットにスマートフォンからアクセスする。 |
| Mac control | エージェントがこのMacのアプリを前面に出し、操作できるようにする。 |

それぞれに必要なもの：[docs/parts.md](docs/parts.md)。

## あなたの権限でできること

> [!IMPORTANT]
> エージェントはあなたとして動きます。あなたが読み、変更し、削除できるものは、エージェントにもできます。大事なファイルに触れさせる前に、ここを読んでください。

| | |
| --- | --- |
| 誰に応じるか | このMacのあなただけです（`127.0.0.1`）。ほかのアカウントやほかのウェブサイトには何も返しません。Phoneをオンにしたときだけ、ネットワークに向けて2つ目のサーバーを開きます。 |
| Ask first | フォルダのあるプロジェクトはここから始まります。エージェントはファイルの変更やコマンドの実行の前に確認します。Grokはいつ確認するかを自分で決めます。 |
| Don't ask | コマンドも含め、すべての確認にアプリが代わって「はい」と答えます。オンにする前に一度だけ確認します。 |
| エージェントが作るページ | 制限された枠の中に表示されます。あなたが許可するまで、そのページはインターネットから何も読み込みません。 |
| キー | Macの「キーチェーン」に保存するか、キーチェーンにある鍵で暗号化します。エージェントを含め、あなたとして動くプログラムはそこから読み取れます。 |
| 投稿と支払い | 投稿はあなたが送ったときだけ公開されます。クレジットを使うStudioの作業は、1日の上限を設定していないかぎり、あなたの承認を待ちます。 |

既知の課題を含む詳しい説明（英語）：[SECURITY.md](SECURITY.md)。

**Macの外に出るもの：** あなたの質問と、回答のためにエージェントが読んだ内容は、そのエージェントの提供元に送られます。これは、そのプログラムを単体で使うときと同じです。各パーツは、あなたが設定したサービスと通信します。ブラウザで音声入力をすると、ブラウザが音声を開発元に送ることがあります。Macのウィンドウでは、Macの中で処理します。アプリは1日に一度、新しいバージョンがあるかをGitHubに問い合わせます。これはSettingsのGeneralでオフにできます。abracadabraの作者には何も送られません。

## それで、何を売りたいの？

何も売っていません。有料版もありません。お金を払うのは、すでに契約しているプランだけです。3つのエージェントに聞けば、3つのプランを消費します。プランの使い方は各社の規約で決まるので、お使いのプランの規約を確認してください。

## ドキュメント

以下は今のところ英語のみです。

| 使う人向け | コードを変える人向け |
| --- | --- |
| [インストールと起動](docs/install.md) | [コードの構成](ARCHITECTURE.md) |
| [パーツ](docs/parts.md) | [コントリビュート](CONTRIBUTING.md) |
| [設定とデータフォルダ](docs/config.md) | [このコードを扱うエージェント向け](AGENTS.md) |
| [よくある質問](docs/faq.md) | [セキュリティ](SECURITY.md) |

## コントリビュート

小さなバグ修正やドキュメントの修正を歓迎します。この翻訳の間違いもぜひ教えてください。新機能は、コードを書く前にまずアイデアとして出してください。すべてをひとりで確認しているため、先に[CONTRIBUTING.md](CONTRIBUTING.md)を読んでください。

## なぜ公開しているのか

abracadabraは、ふだんの私の働き方そのものです。使いたいという声をたくさんもらったので、公開することにしました。私が使っている版は少し違いますが、多くの人にとって良い出発点になると思います。

まだ完成していません。完成にはほど遠いです。これからも更新を続け、このリポジトリに反映していきます。

好きなように変えてください。自分の版を公開するときは、自分の名前を付けてください。

[theglitch.ai](https://www.theglitch.ai/?utm_source=github&utm_medium=referral&utm_campaign=abracadabra&utm_content=readme-ja)

## ライセンスと名称

コードは[MITライセンス](LICENSE)です。名称、ロゴタイプ、アイコンは対象外です。[TRADEMARK.md](TRADEMARK.md)をご覧ください。第三者が制作したフォントとロゴは[THIRD-PARTY.md](THIRD-PARTY.md)に記載しています。

Claude、Codex、Grok、Gemini、Antigravity、Hermes、Ollamaは、それぞれの所有者の名称です。abracadabraはこれらと提携していません。
