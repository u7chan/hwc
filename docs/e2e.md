# E2E

E2E のスクリーンショットを PR に貼るため、実 Herdr のワークスペース名・ブランチ・ユーザー名・パス・会話を画面に出さない。開発用の BFF（:30000）は実 Herdr につながっているので、E2E には使わない。

## 起動

```bash
bun run e2e:serve
```

`http://127.0.0.1:31000/` を Playwright CLI で開く。ポートは `PORT` で変えられる。`HOST` は `127.0.0.1` に固定する。

起動ログの `hwc ready: ... (e2e)` と、設定画面の revision `e2e` で、架空環境であることを確認できる。

画面は PIN の登録画面から始まる。架空環境は起動のたびに未登録で、`auth.json` は無い（[認証](adr/authentication.md)）。任意の 6 桁（例 `246810`）を 2 回入れて登録すると、そのままペインの一覧が開く。入力画面を見るときは、登録の後に Cookie を消して開き直し、同じ PIN を入れる。誤った PIN の確認は、直前の試行から 1 秒以上空ける。それより早いと 429 になる。

状態ディレクトリは `<root>/state`。BFF は状態ディレクトリの配下を、プレビューの根と重なっていても配らない（`auth.json` が PIN の外から読めてしまうため）。`<root>` 自体を状態ディレクトリにすると、チェックアウトの fixture まで配られなくなるので分けている。

## 実環境との分離

| 対象                                                                                     | 実環境                                                                                                     | E2E                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Herdr ソケット                                                                           | `~/.config/herdr/herdr.sock`                                                                               | `HERDR_SOCKET_PATH` を一時ディレクトリへ向ける                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| pi セッション                                                                            | 実セッションの JSONL                                                                                       | `e2e/fixtures/scenario.ts` が一時ディレクトリへ書く                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| pi モデルカタログ                                                                        | 各 agent dir の `models-store.json` / `models.json`                                                        | 同 fixture が `<root>/agent/models-store.json` へ書く。上書き設定もこの架空 agent dir だけに置く                                                                                                                                                                                                                                                                                                                                                                                                    |
| pi モデル・effort・上限                                                                  | `pi --offline --list-models` / RPC                                                                         | `<root>/bin/pi` が `e2e/fake-pi.ts` を起動する。E2E の `PATH` の先頭に置き、実 Pi は起動しない                                                                                                                                                                                                                                                                                                                                                                                                      |
| GitHub の PR                                                                             | 実リポジトリの remote と `gh` の認証                                                                       | `<root>/bin/gh` が `e2e/fake-gh.ts` を起動し、ブランチごとの架空の PR を返す                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Codex App Server                                                                         | `codex app-server --stdio`                                                                                 | `<root>/bin/codex` が `e2e/fake-codex.ts` を起動する。`CODEX_HOME` も `<root>/codex` に向け、実 Codex は起動しない。利用枠（`account/read`・`account/rateLimits/read`）の応答は `<root>/usage/codex-*.json` から毎回読み、呼び出しを `<root>/usage/calls.log` に追記する                                                                                                                                                                                                                            |
| OpenCode サービス                                                                        | `~/.local/state/opencode/service.json`                                                                     | `HWC_OPENCODE_SERVICE` を一時ディレクトリへ向ける。`<root>/bin/opencode` が `e2e/fake-opencode-cli.ts` を起動し、`service start` だけを受けて架空サービスの接続情報を戻す。実 OpenCode のサービスは起動しない                                                                                                                                                                                                                                                                                       |
| Antigravity のモデル候補                                                                 | `agy models`                                                                                               | `<root>/bin/agy` が `e2e/fake-agy.ts` を起動し、`models` を受けて `<id>\t<表示名>` を返す（利用枠の読み取りは次の行）。E2E の `PATH` の先頭に置き、実 agy は起動しない                                                                                                                                                                                                                                                                                                                              |
| Antigravity の会話                                                                       | `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl`                             | `HWC_AGY_HOME` を `<root>/agy` へ向け、fixture が架空の `transcript.jsonl` を書く                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Claude の transcript                                                                     | `~/.claude/projects/<project>/<session uuid>.jsonl`                                                        | `CLAUDE_CONFIG_DIR` を `<root>/claude` へ向け、fixture が架空の transcript と添付を書く                                                                                                                                                                                                                                                                                                                                                                                                             |
| Claude のモデルラベル                                                                    | `claude --print` の `list_models`                                                                          | `<root>/bin/claude` が `e2e/fake-claude.ts` を起動し、架空の alias 解決だけを返す。実 CLI は起動しない                                                                                                                                                                                                                                                                                                                                                                                              |
| Claude の利用枠                                                                          | `claude auth status --json`・`claude --safe-mode -p /usage`                                                | `<root>/bin/claude`（`e2e/fake-claude.ts`）が実機と同じ引数のときだけ受け、`<root>/usage/claude-auth.json`（`loggedIn: false` は終了コード 1）と `claude-usage.txt`（`/usage` の `result`）を毎回読んで返し、呼び出しを `calls.log` に追記する                                                                                                                                                                                                                                                      |
| Antigravity の利用枠                                                                     | `agy models`・`agy -p /usage --output-format json`                                                         | `<root>/bin/agy`（`e2e/fake-agy.ts`）が `models` と実機と同じ引数の `-p /usage` を受け、`<root>/usage/agy-auth.json`（`signedIn: false` は `models` が exit 1 とサインイン文言）と `agy-usage.json`（`/usage` の標準出力）を毎回読んで返す。呼び出しは、利用枠の読み取り（自動更新を止める環境変数が付く）だけを `calls.log` に追記する                                                                                                                                                             |
| OpenCode Go の利用枠                                                                     | `~/.local/share/opencode/opencode.db` の `credential` のキーで `https://opencode.ai/inference/go/v1/usage` | `e2e/serve.ts` が `HWC_OPENCODE_USAGE_URL`（架空サービスの `/inference/go/v1/usage`）と `HWC_OPENCODE_DB`（`<root>/opencode/opencode.db`、架空のキーだけの `credential`）を揃えて渡し、`XDG_DATA_HOME` も空の `<root>/xdg-data` へ向ける。揃えられないとき、`e2e/opencode-usage-env.ts` が拒否し、BFF を import せずに異常終了する。応答は `<root>/usage/opencode-go-usage.json` とステータスの `opencode-go-status.json` を毎回読み、呼び出しの path を `calls.log` に追記する（キーは記録しない） |
| ブランチ                                                                                 | 実リポジトリの `.git/HEAD`                                                                                 | 一時ディレクトリの `.git/HEAD`                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| git のリモートと差                                                                       | 実リポジトリの remote と認証                                                                               | `<root>/bin/git` が `e2e/fake-git.ts` を起動し、`<root>/git-state.json` の架空の remote URL / upstream / ahead / behind を返す                                                                                                                                                                                                                                                                                                                                                                      |
| 状態ディレクトリ（添付・ペイン時刻・通知設定・新しいペインの既定・アクティブ一覧の並び） | `~/.local/state/hwc`                                                                                       | `HWC_STATE_DIR` を一時ディレクトリへ向ける                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Discord Webhook（通知のテスト・自動送信）                                                | 実 Discord のチャンネル                                                                                    | `HWC_E2E_DISCORD_WEBHOOK_SINK` を一時ファイルへ向け、POST せず送信内容を追記する                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ポート                                                                                   | 30000                                                                                                      | 31000                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

偽の CLI の起動ラッパー（`<root>/bin/*`）は、fixture の根を環境変数 `HWC_E2E_ROOT` で渡す。BFF が子プロセスの環境変数を絞っても、偽の CLI は `<root>` の下の応答のファイルを見つけられる。

`e2e/serve.ts` が架空 Herdr を起動してから `src/server.ts` を読み込む。BFF と client は本番コードのままで、ソケット経路・状態同期・チャット読み取りを通る。実 Herdr のソケットには接続しない。

## 架空 Herdr

`e2e/fake-herdr.ts` が Unix ソケットで次のメソッドに応答する。

- `session.snapshot`
- `events.subscribe`
- `pane.read`
- `pane.clear`
- `pane.process_info`
- `pane.get`
- `pane.send_input`
- `pane.send_keys`
- `agent.focus`
- `tab.create`
- `pane.rename`
- `agent.start`
- `agent.get`
- `agent.prompt`
- `pane.close`
- `worktree.create`
- `worktree.remove`
- `workspace.create`
- `workspace.close`
- `workspace.move_block`

`pane.clear` は架空の端末出力を最後の 1 行だけにして、実 Herdr の画面・スクロールバックのクリアを模す。`pane.close` はスナップショットからペインを消して `pane.closed` を流す。`worktree.remove` は
linked worktree のスペースをスナップショットから取り除き、`workspace.closed` を流す（実際の
チェックアウトのフォルダには触らない）。`worktree.create` は起点スペースの worktree 情報、
または cwd と架空 git に登録したリポジトリから、リンクされたスペース・タブ・root pane をスナップショットに
足して `workspace.created` / `pane.created` を流す（実際の `git worktree add` はしない）。
起点に worktree 情報が無ければ補い、`workspace.updated` も流す。
`workspace.create` は `cwd` を作業ディレクトリにしたスペース・タブ・root pane を足して、`workspace.created` / `pane.created` を流す。worktree 情報は持たせない。
`tab.create` は `workspace_id` のスペースに新しいタブとシェルペインを 1 枚足し、`tab_created` を返して `tab.created` / `pane.created` を流す。`pane.rename` はラベルを変えて `pane.updated` を流す。`agent.start` は、実 Herdr と同じく制御文字を含む引数を `invalid_agent_argument` で断る。それ以外の `agent.start` は
架空のエージェントをペインへ付け、`pane.updated` を流す。新規タブのペインでも既存のシェルペインでも
同じで、後者の場合はペインを増やさない。Codex は起動時に会話 ID を付けず、最初の
入力で架空の thread を用意し、既存の `review` ペインには架空の user / assistant の会話を入れる。`agent.focus` は
フォーカスを移して `pane.focused` を流す。実 Herdr と同じく seen も進むので、対象が `done` の
ときは `idle` に戻し、そのタブとスペースの集約状態を残りのペインから引き直して `pane.updated`
を流す。hwc の既読はこの遷移で完了から待機に変わる（行そのものは残る）。
`pane.send_keys` は `esc` を受けるとペインの `agent_status` を `idle` に戻し、`pane.updated` を流す。pi のペインが `working` の間なら、実 pi と同じく本文の無い `stopReason: "aborted"` の assistant をセッションへ追記して葉にする（hwc は描画しないので、会話は止めた発言で終わって見える）。Claude のペインで応答待ちの sidecar（`<root>/claude/pending/<session uuid>.json`）に質問があれば、実機の Claude Code と同じく、assistant の tool_use と `is_error` の tool_result と user の `[Request interrupted by user for tool use]` を transcript へ書く（sidecar は残す。Esc は hook を呼ばないため）。`pane.send_input` は Claude のペインでは送信 text を transcript の user として追記し、sidecar を消す（`UserPromptSubmit` の hook に相当）。質問への回答（[Claude 連携](adr/claude-integration.md)）は、この 2 つを通して確かめられる。pi のペインでは、フィクスチャ専用の `/ask` と `/ask-text` が pending を置いて `blocked` にし、answer が現れると pending を消して `working → idle` に戻す（下の「pi の ask_user」）。Claude のペインが `/model <alias>` を受けたとき、BFF が置いた許可の印（`<root>/claude/model-switch/<session uuid>.allow.json`）があれば、確認ダイアログを開かずに、`PostModelSwitch` の hook と同じ完了の記録（`<session uuid>.done.json`）と、`/model` の `<local-command-stdout>` を transcript へ書く。印が無い `/model` は何もしない（実機では確認ダイアログが開く。失敗の経路はリクエストの差し替えで確かめる）。`/effort <level>` は `Set effort level to <level>` の `<local-command-stdout>` を transcript へ書く。どちらも会話の発言にはならない。
`workspace.move_block` は `workspaces` を並べ替えて `workspace.reordered` を流す。実 Herdr と同じく、
渡された id の列を 1 ブロックとしてアンカーの前へ置く。
`workspace.close` はスペース・タブ・ペインをスナップショットから取り除き、`workspace.closed` を流す。
実際のチェックアウトのフォルダには触らない。
BFF は実 Herdr と同じようにイベントで状態を取り直す。

`<root>/bin/git` は `e2e/fake-git.ts` を起動する。`remote -v` と `for-each-ref` は
`<root>/git-state.json` の架空の remote URL / upstream / ahead / behind を返し、`fetch` は何も変えない。
`rev-parse` は fixture に登録した cwd をリポジトリとして返す。Herdr が worktree を持たない
`plain-checkout` の git 種別を BFF が補うために使う。
`for-each-ref --contains=HEAD` は、HEAD を含むブランチとして `refs/heads/main` を 1 件返す。
`git-state.json` の項目に `"orphanHead": true` を足すと何も返さず、HEAD がどのブランチにも無い状態になる。
`symbolic-ref refs/remotes/origin/HEAD` は `refs/remotes/origin/main` を返す。
`switch <ブランチ>` は、cwd の `.git/HEAD` を `ref: refs/heads/<ブランチ>` に書き換える。
remote URL は GitHub の予約済みでない架空のパス（`example/acme-dashboard`）にする。
`pull --ff-only` は behind を 0 にして状態ファイルを書き換えるので、BFF が状態を取り直すと
見出しの `↓N` が消える。`check-ignore` は、`git-state.json` の `ignored` に書いたパス
（とその配下）だけを、渡された NUL 区切りの入力から選んで返す。ツリーの淡色を、実物の
git に触れずに確かめるために使う。`status --porcelain=v1` は、`git-state.json` の `changes`
（`git status --short` の 1 行）のうち、指したフォルダの配下だけを NUL 区切りで返し、`rev-parse
--show-prefix` は空の prefix を返す。ツリーの変更の印（ステージ済み・未ステージ・未追跡）を確かめるために使う。
プレビューの差分は、`ls-files --others` が `changes` の未追跡（`??`）だけを未追跡として返し、
`diff HEAD` が `diffs`（パス → `@@` の行からの hunk）を返す。追加（`A`）と未追跡は、実ファイルの全行を
追加とした diff を返す（未追跡の `diff --no-index` は、実物と同じく終了コード 1）。
実リポジトリ・実リモート・認証には触れない。

シェルペインの「…」メニューには「出力をクリア」が出る。選ぶと BFF が `pane.clear` を呼び、
架空の端末出力は最後の 1 行（プロンプト）だけになる。hwc はペイン詳細の実行口から直ちに
出力を読み直し、メニューを閉じる。エージェントのペインにはこの項目を出さない。

`web` の `shell` ペイン（`w1:p2`）は、fixture で `bun --watch src/server.ts` が動いている。
架空 Herdr はこれを実プロセス（`e2e/fake-listen.ts`）として待ち受けさせ、`pane.process_info` には
その pid を返す。詳細のタブ名はペイン名ではなくプログラム名とポート（`bun <port>`）になり、
入力欄が空の間は送信ボタンが停止に変わる。停止を押すと架空 Herdr が `C-c` を受けて前景コマンドを消し、次のポーリングでタブ名が
`shell` に戻り、ボタンも送信に戻る。入力に文字を入れると、動いている間でも送信ボタンになる。

このペインの端末出力には ANSI の SGR と裸の URL を含めてある。詳細の出力欄が色付きになり、
URL が下線付きで新しいタブに開くことを目視できる。

`plain-checkout` の `worker`（`w5:t2` の `w5:p2`）は、Herdr のラベルを持たない pi のペインで、端末タイトルはスペース名と同じ `plain-checkout` になる。タブと一覧は、この端末タイトルではなくエージェント名の `pi` を出す（下の「ペイン名」）。

`scratch` の `folder-trust` と `folder-trust-saved` は、架空の Codex のフォルダ信頼確認を表示する。前者は会話なし、後者は保存済み会話を持つが `idle` のまま確認待ちになる。「信頼して続行」の Enter を受けると確認を消して `idle` にする。会話 ID は最初のターンまで付かないので、前者は端末出力と入力欄のまま送信で会話が始まり、後者は保存済みの会話が出る。「ターミナルで操作」では架空 Herdr へのキー送信がなく、確認が残ることを確かめる。表示するパスと注意文は `e2e/fixtures/folder-trust.ts` の架空データだけを使う。

`scratch` の `codex-start` は、hwc が起動した（agent 名が `hwc-w3-p4`）、会話 ID がまだない起動直後の Codex を表す。会話は「まだ会話はありません」で始まり、起動画面（点字のバナー）は出ない。見出しの端末表示ボタンを押すと、バナーと入力欄の例を含む端末出力に切り替わる。メッセージを送ると、生の端末出力を挟まず会話の吹き出しで出る（架空 Herdr が会話 ID を付けて thread を作る）。

`scratch` の `codex-outside` は、hwc の外で起動した（agent 名が hwc のものでない）Codex を表す。会話 ID が付かないので、端末出力のまま始まり、見出しに端末表示ボタンは出ない。メッセージを送っても架空 Herdr は会話 ID を報告せず、端末出力のままになる。

`scratch` の `claude-start` は、セッションは報告されているが transcript がまだ無い起動直後の Claude を表す。会話は「まだ会話はありません」で始まり、起動バナーは出ない。見出しの端末表示ボタンを押すと、バナーと入力欄の例を含む端末出力に切り替わる。メッセージを送ると、架空 Herdr が transcript を作る。

`scratch` の `pi-trust` は、架空の Pi のプロジェクト信頼確認を表示する。会話を持たず `idle` のまま確認待ちになる。入力欄の代わりに確認ビューが出ること、「信頼して続行」の Enter で確認が消えて端末表示と入力欄に戻ること、「ターミナルで操作」では架空 Herdr へのキー送信がなく、確認が残ることを確かめる。表示するパスと注意文は `e2e/fixtures/folder-trust.ts` の `PI_TRUST_SCREEN` だけを使う。

`scratch` の `agy-trust` は、架空の Antigravity のフォルダ信頼確認を表示する。`blocked` で会話を持たない。入力欄の代わりに確認ビューが出ること、「信頼して続行」の Enter で確認が消えて端末表示と入力欄に戻ること、「ターミナルで操作」では架空 Herdr へのキー送信がなく、確認が残ることを確かめる。表示する画面は `e2e/fixtures/folder-trust.ts` の `AGY_TRUST_SCREEN` だけを使う。「信頼して続行」の応答が 409 のときは「確認画面が変わったため、回答は送っていません。もう一度お試しください。」を出し、確認ビューと押せるボタンを残す。これはブラウザのリクエスト差し替え（Playwright の `route`）で最初の 1 回だけ 409 を返し、2 回目の押下で確認が消えることで確かめる。

`scratch` の `claude-trust` は、架空の Claude のフォルダ信頼確認を表示する。`blocked` で会話を持たず、カーソルは「No, exit」にある。入力欄の代わりに確認ビューが出ること、「信頼して続行」で架空 Herdr が `down` と Enter を順に受け、確認が消えて端末表示と入力欄に戻ること、「ターミナルで操作」では架空 Herdr へのキー送信がなく、確認が残ることを確かめる。表示する画面は `e2e/fixtures/folder-trust.ts` の `CLAUDE_TRUST_SCREEN` だけを使う。

モデル選択では、`pane.get` が fixture の cwd を返す。Pi の一覧は架空 CLI から、OpenCode の一覧と新規セッションは `e2e/fake-opencode.ts` の loopback サービスから読み書きする。候補の正は `e2e/fixtures/scenario.ts` の `STARTUP_MODELS`。Claude の候補は hwc の固定リスト（エイリアスと effort の段階）で、サービスは起動しない。表示名は `<root>/bin/claude` の `list_models` から読む（[Claude 連携](adr/claude-integration.md)）。`agent.start` は受け取った引数を架空の端末出力にも残し、モデル指定した OpenCode には架空のセッション参照を付ける。

候補は BFF が覚えて起動時にも先読みする（サービスは先読みでは起こさない。[起動](adr/agent-launch.md)）ので、読み済みの OpenCode の一覧は、ファイルを退避してもダイアログに残る。画面は、候補が読めたときは再取得の操作を出さない。次の 2 つの確認は、ブラウザのリクエスト差し替え（Playwright の `route`）で ダイアログでは `**/api/panes/*/models`、設定画面（ペインを持たず、ホームで読む）では `**/api/models*` に `refresh=1` を足し、BFF が覚えた値を無視する読みを起こして行う。OpenCode のサービスの自動起動は、架空の `<root>/opencode/service.json` だけを一時退避し、`refresh=1` を足してダイアログを開いて、モデル一覧が出ることで確かめる。PATH 上の架空の `opencode`（`e2e/fake-opencode-cli.ts`）が `service start` だけを受け、控えの `service.fixture.json` から接続情報を戻す（[OpenCode 連携](adr/opencode-integration.md)）。起動失敗の表示は、`service.json` と `service.fixture.json` の両方を退避し、同じく `refresh=1` を足して開き、「OpenCode サービスを起動できませんでした。再取得すると起動し直します。」と「再取得」が出ることを確認する。モデル欄は無効で、作成ボタンも押せない（[起動](adr/agent-launch.md)）。控えを戻して「再取得」（`refresh=1` を足した読みと同じ。差し替えは外してよい）を押すと、ダイアログを開き直さずにモデル一覧が復帰することも確かめる。設定画面の「エージェント」→「OpenCode」でも、`**/api/models*` に `refresh=1` を足して開けば、同じ表示と再取得になる。

エージェントの CLI の有無は `GET /api/agents` が BFF の PATH で引く。E2E の PATH の先頭には全エージェントの架空の実行ファイルがあるので、通常はすべて選べる。選べない状態は、ブラウザのリクエスト差し替え（Playwright の `route`、`**/api/agents`）で `{"installs":{"claude":false,"codex":false,"agy":true,"opencode":true,"pi":true}}` を返して確かめる。作成ダイアログでは `claude` と `codex` のカードが無効になって「未導入」が添わり、Claude が選ばれず先頭の入っている Antigravity が選ばれている。「未導入」が添わったカードも、ほかのカードと同じ高さ（44px）のまま 2 行に収まる（幅 360・390・1280 で確かめる）。設定画面の色テーマのカードは変わらない（幅 360 で名前が折り返す行は、余白を含めて 57px のまま）。設定画面ではその 2 行が開けず、値が「未導入」になる。502 にしたときと全部を `false` にしたときも確かめる。502 では全エージェントが選べる。全部 `false` ではカードがすべて無効で、モデル欄の代わりに「起動できるエージェントがありません。」が出て、作成ボタンを押せない（シェルの種類は作成できる）。

effort は同 fixture のエージェント別候補を使う。モデルを選択したときだけ候補が読まれ、モデル・エージェント・シェルの切り替えで選択が解除されることを確かめる。effort に対応するモデルでは、effort も選ぶまで作成ボタンを押せない。`@demo/beam-small` は effort 非対応、長いモデル名は選択肢が異なるモデルを表す。`@demo/start-fails` は起動に失敗するモデルで、`agent.start` が `agent_spawn_failed` を返す。新しいペインとワークツリーの起動失敗（シェルを残してペイン内に行を出す）を、実 CLI に触れずに確かめるために使う。`@demo/handoff-fails` は起動は成功するが、最初の `agent.prompt` だけを `agent_blocked` で断る（起動直後の確認画面で止まっている状態。[別のエージェントへの引継ぎ](#別のエージェントへの引継ぎ)）。Pi は架空 RPC の `get_state` / `get_available_thinking_levels`、Codex は `model/list`、OpenCode は `variants` を通す。Pi は実物と同じく、最初のメッセージを送るまで架空セッションを作らない。起動したペインのチャットのモデル・effort 表示は、送信前は BFF が起動時の指定で補い（[起動](adr/agent-launch.md)）、送信後は架空セッションに記録された値になる。モデルを指定せずに起動した Pi は、チャット画面を開いたときに架空 RPC の `get_state` から既定を読み、解決中はスケルトンが出る。hwc の画面はモデルを指定して起動するので、この経路は起動 API を直接呼んだときだけ通る。既定は `DEFAULT_PI_MODEL` / `DEFAULT_PI_EFFORT` で、架空 Herdr が `agent.start` に記録する値と揃えてある。取得失敗・遅い応答によるモデル間の取り違えはブラウザのリクエスト差し替えで確かめる。

Claude の会話は `CLAUDE_CONFIG_DIR`（E2E では `<root>/claude`）配下の `projects/<project>/<session uuid>.jsonl` を読む（[Claude 連携](adr/claude-integration.md)）。fixture が架空の transcript を 2 本書く。会話を表示する `quickstart`（`w2:t2` の `w2:p2`、待機）は、`w2:t1` に足すと分割セルになり読み幅が半分になるため別タブに置く。transcript は 248 往復の履歴（500 メッセージの上限を超え、`truncated` になる）と、その後の行（同じ `message.id` の text 連結、tool_result、`isMeta`、TUI のダイアログで答えた質問、添付チップ、書式の崩れた注記、背景タスクの完了通知、本文の無い tool_use だけのターンが続くツール呼び出し）で作る。途中に圧縮の境界と要約を 1 本入れ、区切りより前の履歴と、区切りの畳んだ要約が並ぶことを確かめる（区切りの後ろは最後の 1 往復）。TUI で答えた質問は、tool_result の `toolUseResult.answers` から、選択肢と選択済みを持つ質問と回答のバブルになる。添付付きの user の 1 行は、実機と同じく貼り付けの `<pasted_content>` で包んで書く。最後の完了応答は 5 分前に送った `api-quickstart-cache` の要求に対する 1h の書き込みで、開いたときにタイマーのアイコンと `55:xx` が出て待機中も減る。要対応の `writer`（`w2:p1`）には、待ちに入る前の会話で終わる transcript と、質問を持つ hook の sidecar を足し、`blocked` のまま応答待ちのカードを出す（[Claude 連携](adr/claude-integration.md)、下の「blocked + 応答待ちの作り方」）。tool_use と tool_result の突き合わせ、input の検証、上限、キャッシュ期限の導出は `src/server/chat/claude.test.ts` と `claude-sidecar.test.ts` で確かめる。実ホームの `~/.claude` は読まない。

Codex のモデル一覧と会話は架空 App Server の JSON-RPC を通す。初期化後の `config/read` / `model/list` / `thread/read` / `thread/turns/list` にだけ応答する。モデル指定した新規ペインは、最初の入力でそのモデルを架空の thread に記録する。入力は本番と同じ Herdr の `pane.send_input` 経由で受け、架空の user と assistant の item を追加する。`--approve-for-me` 付きで起動したペイン（新しいペインのダイアログの「承認を自動レビューに任せる」）では、その間に架空の `commandExecution` を 1 件足し、実行ログと見出しの `[Auto]` を確かめられるようにする。`thread_demo` には古い会話の後に `contextCompaction` を 1 つ入れ、`review` の会話に圧縮の区切りが出ることも確かめる。チャット表示、送信後の確定、起動時のモデル引数を、実 Codex や実会話へ触れずに確認する。

シェルペインの「新しいペイン」で Codex と `beam-small` を選んで作ると、会話 ID はまだ無いが、hwc が起動した名前を持つので本文は空の会話になる。端末表示ボタンを押したときだけ、端末出力（`$ codex --no-daemon --model beam-small …`）が見える。3 秒ほどで起動待ちが解け、10 秒を過ぎても「起動できたか確認できませんでした」は出ない。入力欄のモデルは起動時の指定で補われる。送信すると架空の thread ができ、読める会話に切り替わる。

`pane.process_info` は、エージェントのペインでは親シェルと別の前景グループ（エージェント自身）を返す。シェルのペインは、fixture の `foreground` にコマンドを持つときだけ別グループになり、それ以外はプロンプトで待っている形を返す。`pane.send_keys` が `C-c` を受けると、そのペインの前景コマンドを消して端末出力に `^C` を追記する。
`agent.prompt` は既知のエージェントへの `/quit` だけを受け付け、ペイン・タブ・スペースを残して
エージェントとセッション参照を外し、`pane.updated` を流す。実 Herdr と同じく、終了したエージェントの
画面は消さずに末尾へシェルのプロンプトを足す。要対応のペインは実 Herdr と同じく
`agent_blocked` で拒否する。最後のエージェントの終了要求、拒否、残ったシェルの削除禁止を確認する。
`/quit` 以外の本文は起動直後の引継ぎ文として、`pane.send_input` と同じく会話へ追記する。`agent.get` は
エージェントがいれば `agent_info` を返す。引継ぎ文の git の状態は、偽 git の `status --short`・`rev-list`・
`diff --stat HEAD` が fixture に登録したチェックアウトにだけ固定の出力を返す。

`frontend` の user メッセージの 1 通は `<attached_files>` 注記を持ち、`empty-state-reference.zip` が履歴のチップに出る。大きさは fixture が `<root>/state/attachments/w1:p1/` に置いた 2MB の実ファイルから BFF が `stat` で引くので、チップは `2.0MB` になる。

`pane.send_input` は送信 text を端末出力へ追記し、`agent_session`（`kind: "path"`）を持つペインでは架空セッションの JSONL にも追記する。`frontend` の架空セッションには末尾に `hwc-capabilities` を置き、`/hwc-rewind <entryId> <requestId>` は user メッセージではなく、対象メッセージの親を `leafId` にした `hwc-rewind` の marker を追記する。その後に送る編集後の本文は marker の子になる。追記するのは user メッセージ 1 行だけで、それまでの葉を `parentId` にする。確定後の送信カードを画面で確かめるために要る。セッションがまだ無いペインでは、この追記の前にヘッダと `model_change` / `thinking_level_change` を書く。

シェルのペイン（エージェントがいないペイン）で `cd <絶対パス>` を送ると、スナップショットの `cwd` を変える。`git checkout <ブランチ>` を送ると、その cwd の `.git/HEAD` を書き換える。`git checkout --detach` は HEAD にコミットの sha を書いて、ブランチから外す。どちらも実 Herdr と同じくイベントは流さない。ライブ更新（[Herdr 連携](adr/herdr-socket.md)）を確かめるための入力で、実 Herdr には無い。`cd` が受け付けるのは fixture の根の下にある実在のディレクトリだけで、外や存在しないパスは無視する。HEAD の書き換えも根の下だけに限る。

`frontend` の架空セッションは、最後のターンが失敗した状態（`stopReason: "error"` と `errorMessage`、本文は空）で終わる。同じ失敗をリトライの回数だけ並べてあり、Web では 1 行に畳まれて「3 回」と出る。その行が圧縮後の usage を変えないことも確かめる。

その手前の assistant メッセージは、チェックアウト内の `docs/preview/app-icon.png` を裸のパスで、`docs/preview/empty-state.png` と `docs/preview/empty-state-light.png` を画像記法で指す。どれも実在する PNG（`src/client/assets/apple-touch-icon.png`）を fixture がコピーしたもの。連続した画像記法は本文のその位置に 1 行で並び、押すとダイアログで拡大でき、背景・`Esc`・閉じるボタンで閉じる。裸のパスのほうは位置が無いので、今までどおりメッセージの末尾にサムネイルの行が出る（[ファイルの配信](adr/file-serving.md)）。セッションの葉から `parentId` を遡る読み取りに乗せるため、失敗したターンの鎖もこのメッセージを親にする。

送信前の添付チップも同じように拡大できる。入力欄に画像を貼り付けるかドロップし、アップロードが終わってサムネイルが出てから押すとダイアログが開く。`Esc` で閉じるとサムネイルへフォーカスが戻り、チップは残ったままになる。チップは送信するまで残り、別のペインを開いて戻っても同じチップが出る（[添付](adr/attachments.md)）。

画像以外のファイルも貼り付け・ドロップ・+ から添付できる。チップには元のファイル名と大きさが出て、押しても何も開かない。送信すると履歴にも名前と大きさのチップが並び、`GET /api/panes/:id/attachments/<name>` は 400 を返す（配信するのは画像 3 形式だけ）。履歴の大きさは BFF が保存済みファイルを `stat` した実バイト数で、入力欄は選んだ `File.size`。消えたファイルは大きさだけ落ちて名前が残る。

入力欄の + からは、同じ経路でファイルを選べる。ファイル入力に `accept` は無く、`dropActionFrom` と `takeFiles` を通る。Playwright では「ファイルを追加」を押した後の File chooser に `upload` でファイルを渡す。名前は `X-HWC-Filename`（percent-encode）で送られ、保存名になる。

`+` の「プロジェクトを選ぶ」は、`<root>/bin/git` の `ls-files` が返すマニフェストから候補を作る。架空 Herdr の `pane.get` は `…/work/acme-dashboard` を cwd として返し、偽 git はその cwd に対して `package.json`、`packages/api/package.json`、`packages/web/pyproject.toml`、`apps/desktop/Cargo.toml` を返す。cwd 自身の `package.json` は候補から外れるので、`desktop`、`api`、`web` の 3 件になる。実ファイルは作らない。

pi のペインでは、あわせてセッションの隣に live の sidecar（`<session>.jsonl.thinking.json`）を書く。まず `waiting` で `working` にし、1.2 秒後に折り返す長さの `thinking` と `tokPerSecond: 42.3` を上書きし、6 秒後に消して `idle` に戻す。実物の pi 拡張はターン中に phase・thinking の末尾・生成速度を上書きし続ける（[pi 連携](adr/pi-integration.md)）。E2E ではこの 2 段階で、段階の行が会話のスクロール領域の外（入力欄の直上）に出て、スクロールしても残ること、生成速度が経過時間の左に出て右端の時間が動かないこと、thinking がまだ無い待機中も帯の高さが変わらず、末尾 2 行だけが出てターン終了で消えることを確かめる。入力欄を 1 行に畳むセルでは thinking と生成速度を出さず、段階と経過時間だけになる。停止ボタン（`esc`）でも sidecar を消す。

Claude のペインでは、フィクスチャ専用の入力 `/activity`（添付注記なし）が同じ役割を持つ。実物と同じく prompt・`api-request`・assistant・`tool_use`・`tool_result` を時間差で架空の transcript へ追記し、段階の切り替わりと 10 秒の保持を確かめられるようにする（[Claude 連携](adr/claude-integration.md)）。完了する assistant は 1h キャッシュの書き込みを持つので、応答が載ると残り時間が約 60 分へ戻る。架空の transcript の `version` は 2.1.328 に揃えてある。

`/cache` `/cache-soon` `/cache-renew` `/cache-expire` `/cache-off`（添付注記なし）もフィクスチャ専用で、1h キャッシュの表示を 1 時間待たずに確かめる。それぞれ 1h の書き込み、約 5 分後に切れる 1h 書き込み、期限内の読取だけの応答、2 時間前に送った要求の 1h 書き込み、5m の書き込みを追記する。`/cache-soon` の後に `/cache-renew` を送ると、残り時間が約 5 分から約 60 分へ延びることが見える。`/new` は Claude のペインを空の新しいセッションへ切り替える（旧 transcript は残るが参照しない）。`/model` の結果を書くと期限が取り下げられ、表示が消える。

`/done`（添付注記なし）はフィクスチャ専用の入力で、実 Herdr には無い。受け取ったペインを `done` にする。実 Herdr の `done` は既読でしか `idle` に戻らず、hwc からは作れないため、一覧の終了時刻と端末間の一致を確かめる入口として置く。

`/compact`（添付注記なし）を受け取ると、実 Herdr の pi 拡張と同じく `agent_status` は `working` にせず、1.2 秒後に架空の compaction をセッションへ追記して `idle` のままにする。hwc 側のローカルな「会話を圧縮しています」と、完了ログの位置・所要時間を E2E で確かめるため、最後の user メッセージを kept の先頭にする。

追記しない条件:

- `agent_session` を持たないペイン（シェルや、会話を読まないペイン）。端末出力にだけ追記する
- text が空、または空白だけの送信
- 添付注記（`<attached_files>`）の無い `/new` と `/compact`（`/compact <指示>` を含む）。会話を残さないか、履歴を置き換える
- 同じく添付注記の無い `/reload`。実 Pi と同じくセッションに何も書かず、`agent_status` も `working` にしない。hwc は控えを履歴に残す
- 添付注記の無い `/hwc-rewind <entryId> <requestId>`。専用の marker を追記し、本文としては残さない
- 同じく添付注記の無い `/activity`。Claude の transcript にだけ進行行を追記し、user メッセージとしては残さない

添付を持つペインで `Enter` が送信になるときは、常に本文の送信になる（[添付](adr/attachments.md)）。タッチ端末では `Enter` が改行になる。`/compact` と打っても添付と一緒に送れば本文として扱われるので、注記があるときはコマンドではなく通常本文として追記する。

## 入力の + メニュー

入力欄の下部左端の + から、会話のコマンドを実行し、定型文・ファイル・プロジェクトを追加する。

1. `review` を開き、+ を押す。+ の上に「新しい会話」「会話を圧縮」、区切り、「定型文を引用」「ファイルを追加」「プロジェクトを選ぶ」が開き、`Escape` か外側のタップで閉じる。`frontend`（実行中）では 2 つのコマンドが無効になり、補助文に「実行中は使えません」が出る。`new`（空の会話）では「会話が始まると使えます」になる。ペインを開いた直後、+ にはフォーカスの枠が出ない（メニューを開いて閉じた後にだけ戻る）。
2. `review` で「新しい会話」を選ぶと確認ダイアログが開く。「キャンセル」では会話が残り、「始める」では会話が空になる。チップや直接入力の `/new` は確認を挟まない。ペイン見出しの「…」メニューには 2 つのコマンドが出ない。
3. `review` で「会話を圧縮」を選ぶと `/compact` が送られ、履歴に控えと「会話を圧縮しています」が出る。`review` は Codex なので、架空 Herdr は完了の compaction を追記しない。進捗行の「中断」でローカルの表示を畳む。指示付きの圧縮はチップか直接入力で行う。
4. 「ファイルを追加」を選び、`src/client/assets/apple-touch-icon.png` をアップロードする。入力欄の上に添付チップが出て、書きかけの本文は残る。4 件添付すると「ファイルを追加」が無効になり、理由が補助文に出る。同じ手順で `report.zip`（Playwright の `setInputFiles` に buffer と名前を渡す）を選ぶと、画像と同じ枚数の枠で名前と大きさのチップになる。10MB を超える画像と 25MB を超えるファイルは、送信前に notice で断られる。
5. 「プロジェクトを選ぶ」を選ぶ。`desktop`、`api`、`web` が名前と相対パスで並ぶ。検索欄に `web` と入れると `web` だけに絞り込まれる。
6. `web` を選ぶとダイアログが閉じ、本文に `./packages/web/` が入り、入力欄にフォーカスが戻る。`Escape` で閉じた場合は + にフォーカスが戻り、本文は変わらない。
7. 会話を持つペインを選び、分割セルで入力欄が 1 行に畳まれる幅にすると、+ は入力欄の左に、モデル名と送信は右に出る。+ は単体表示でも分割セルでも静止時に面が無く、押している間とメニューを開いている間、ポインタの画面（`@media (hover: hover)`）では hover でも面が付く。押す範囲は単体表示が 44px、分割セルが 32px。押すと単体のときと同じメニューが + の上に、左端を + に揃えて開き、隣のセルへ被さらない。「定型文を引用」「ファイルを追加」「プロジェクトを選ぶ」を選べる。文字を打って入力欄が折り返すと、入力欄が読み幅いっぱいに広がり、+ は左のまま下の行へ動き、情報と送信は右端に並ぶ。狭い画面でも送信ボタンは右端に残り、モデル名だけが省略される。幅 960px の 2 セル（セル幅 300px 前後）で折り返しても、+ と情報・送信は同じ下の行に収まり、3 段に割れない。
8. 空表示と取得失敗は、ブラウザのリクエスト差し替えで確かめる。`frontend` の `/api/panes/w1:p1/projects` を `{"projects":[],"truncated":false}` にすると「このディレクトリ配下に他のプロジェクトはありません。」、502 にすると再試行が出る。
9. PC の幅で `frontend` の入力欄に `@` を打つ。入力欄の上に「プロジェクト」の見出しと、`desktop apps/desktop`、`api packages/api`、`web packages/web` の 3 行が重なり、先頭が面の色で強調される。会話の位置は動かない。`@ap` と打つと `api`、`desktop` の 2 件に絞られる。`↓` で強調が動き、Tab か Enter か行のクリックで `@ap` が `./apps/desktop/` に置き換わる。Enter は送信されず、入力欄のフォーカスとキャレットは挿入した文字列の直後に残る。語の途中（`a@ex`）や、一致のない語（`@zzz`）では候補が出ない。
10. `@pack` と打ち、Esc で候補を閉じる。本文は変わらず、もう 1 文字打つと開き直る。閉じた後の Enter は送信になる。候補が出ているときの Shift+Enter は改行のまま。`frontend` の `/api/panes/w1:p1/projects` を 30 件の一覧に差し替えて `@` を打つと、一覧がスクロールになり、`↑` で最後の行へ折り返し、強調した行が常に見える。語を打つと先頭に戻る。
11. 1600px で `review` を `frontend` の右端へドラッグして 2 セルに分ける。`frontend` のセルで `@` を打つと、候補がそのセルの中で入力欄の上に重なり、セルの幅と高さを超えない。本文の途中に `@` を足しても、そこだけが置き換わる。
12. 390px 幅（`--mobile`）では `@` を打っても候補は出ず、Enter は改行になる。

## Claude の会話

Claude の transcript の射影は、`acme-dashboard (docs)` の `quickstart`（`w2:t2` の `w2:p2`、待機）で確かめる（[Claude 連携](adr/claude-integration.md)）。

架空 Herdr の `agent.start` は Claude の session / transcript を作らないため、E2E で hwc から Claude を起動すると 10 秒後に `unknown`（起動を確認できません）へ落ちる。実機（Herdr 0.9.5 / Claude Code 2.1.327、2026-11-19）では `agent.start` の直後に `agent_session`（`kind: "id"`）が付き、`pane.chat` が true になる。fake に起動時のセッションを足すのは、起動直後の会話が要る E2E の拡張で行う。

1. `すべて` から `acme-dashboard (docs)` を開き、`quickstart` のペインを開く。会話の先頭に「古い会話は省略されています」が出て、本文は transcript の末尾 500 件になる。「クイックスタートの手順を、今のコマンドに合わせて見直してください。」の user 行、同じ `message.id` の text を連結した agent 行（「まず `bun install` …」「そのあと `bun run dev` …」が 1 行）、`quickstart-review.pdf` のチップが出る。`<pasted_content>` で包んだ行は「その 2 点でお願いします。」だけが本文になり、タグと前後の空行は出ない。thinking / 内部エントリの行は無い。tool_use と tool_result は行にならず、折りたたみの塊になる（手順 16）。圧縮の区切りの手前に、背景タスクの完了通知が 2 行畳まれて並ぶ（完了の背景コマンドと、`<event>` を持つ失敗の Monitor）。状態の文言と要約の 1 行だけが見え、押すと 220ms ほどで開いて要約の全文と `<event>` の本文が出る。もう一度押すと閉じ、閉じた間は中身に Tab が入らない。id と出力ファイルのパスはどこにも出ない。
2. 「この行は注記の書式が崩れています。」の行は本文だけで、`<attached_files>` も絶対パスも残らない。チップも出ない。
3. 同じペインで 2 回目の取得が 304 になることを、DevTools のネットワークで `/api/panes/w2:p2/chat` の応答を見て確かめる。会話が変わらない間は 200 が返らない。
4. 端末出力へのフォールバックは、`/api/panes/w2:p2/chat` の応答をブラウザのリクエスト差し替えで 502 にして確かめる（Playwright の `route`。`**/api/panes/*/chat`）。本文が `claude · quickstart` の端末出力に切り替わる。差し替えを外すと、次の取得で会話に戻る。起動ログの `hwc e2e fixture: <root>` が示す `<root>/claude/projects/<project>/<session uuid>.jsonl` を消しても 502 にはならず、空の会話が出る（未作成として扱う）。ファイルを戻すと会話に戻るが、見つからなかった結果を 4 秒だけ覚えるので、戻した直後は空の会話のままになる（[Claude 連携](adr/claude-integration.md)）。
5. `acme-dashboard (docs)` の `writer`（`w2:t1`）は `blocked` で、質問は hook の sidecar（`<root>/claude/pending/<session uuid>.json`）にあり、transcript には質問の tool_use が無い（実機の Claude Code は待ちの間これを書かない。[Claude 連携](adr/claude-integration.md)）。会話は端末出力へ切り替わらず、末尾に「Claude からの質問」のカードが出る。カードは外側の帯 1 枚（会話の左右へ 16px はみ出す）で、質問が 2 つなので上に質問ごとのタブ（見出し・範囲・確認）が並ぶ。1 ページに 1 問だけが出て、1 問目は質問文・選択肢（label と description）が罫線で区切った行になり、2 問目の複数選択には「複数選べます」が付く。入力欄・引用・添付・`/` の候補は出ず、代わりに「Claude の応答待ちです」の行が出る。transcript にある解決済みの Read の tool_use は、カードにならない。
6. カードの「端末出力を見る」を押すと body が `claude · docs` の端末出力に変わり、上に「端末で応答してください。」と「会話に戻る」が出る。「会話に戻る」で会話とカードに戻る。再読み込みすると会話に戻る（切替はローカルの状態）。
7. 解決は transcript の tool_result で知る（Esc は hook を呼ばない）。起動ログの `hwc e2e fixture: <root>` が示す `<root>/claude/projects/<project>/<session uuid>.jsonl` に、`pending-tool-2` の assistant の tool_use と、`tool_use_id` が同じ tool_result の user を 1 行ずつ追記すると、次の取得（5 秒以内）でカードが消える。架空 Herdr の `agent_status` は `blocked` のままなので、カードが消えた後は端末出力になり、入力欄は閉じたまま（実機では Esc で `idle` に戻り、入力欄が戻る）。sidecar のファイルが残っていても、カードは戻らない。
8. 応答待ちが読めない `blocked` のペインは、今までどおり端末出力になる。sidecar のファイルを消すと、次の取得でカードが消えて端末出力になる。
9. 質問に答える（[Claude 連携](adr/claude-integration.md)）。カードの選択肢は押せる。開いているタブだけ見出しが出て、ほかは番号か回答済みのチェックになる。単一選択（見出し）は 1 つだけで、選ぶと選択の印が出てから自動で次のページへ進む。複数選択（範囲）は複数を選べ、自動では進まず「確認へ」で進む。選ぶと行の面・チェック・アクセント文字で示す。「その他（自由入力）」を押すと選択肢が外れて入力欄が開き、文字を入れるまで「次へ」「確認へ」は無効のまま。「確認」は答えの一覧で、行を押すとその質問へ戻れる。全問に答えてある状態で 1 問だけ直すと、単一選択は選ぶと自動で、複数選択と自由入力は「確認へ」を押すと、次の質問ではなく確認へ戻る。答えていない質問があるあいだは「未回答が N 問あります」が出て「この内容で答える」は無効。タッチ端末（主ポインタが粗い端末）以外では自由入力の欄の Enter が主ボタンと同じ条件で効き（粗い端末では外部キーボードを繋いでも改行のまま）、質問が 2 つ以上あるカードでは「次へ」「確認へ」として働く（確認ページには textarea が無いので、同じ Enter で二重に送信されることはない）。全問に答えて押すと、押した間だけスピナーが出て、架空 Herdr が Esc で質問を閉じ、本文（1 行目が `質問への回答:`、続けて `質問: 選んだラベル` を質問ごとに 1 行）を送る。会話には、質問ごとに、選択肢と選択済みを持つ質問（agent）と回答（user）のバブルが並び、素の `質問への回答:` の本文は出ない。回答には「選択肢」または「自由入力」の種別が付き、複数選択は選んだラベルが `, ` でつながる。カードは消えて入力欄が戻り、`[Request interrupted by user for tool use]` の行は出ない。ダブルタップしても発言は 1 件。
10. 失敗の表示は、`/api/panes/<id>/answer-question` の応答を差し替えて確かめる（Playwright の `route`。URL の `:` はエンコードされるので `**/api/panes/*/answer-question` で一致させる）。502 は「回答できませんでした。端末で答えてください。」、413 は「回答が長すぎて送れません。短くしてください。」が出て、選択は残り、再度押せる。
11. 空の会話では `/new` `/compact` の候補が消える。fixture の Claude は会話を持つため、この判定は `src/client/commands.test.ts` で確かめる。
12. モデルとエフォートを切り替える（[Claude 連携](adr/claude-integration.md)）。`quickstart` で + を押すと、「新しい会話」「会話を圧縮」の下に「モデルとエフォートを変更」が出る。Pi の `frontend` と Codex の `review` には出ない（Pi には「エフォートを変更」が出る。[pi と OpenCode のエフォート](#pi-と-opencode-のエフォート)）。押すとダイアログが開き、モデルは `Sonnet 5.5`、エフォートは `xhigh`（会話の最後の応答の値）が選ばれ、何も変えない間は「切り替える」が無効。モデルを `Opus 5.5` に変えると「モデルを変えると、次の応答は会話全体を読み直すため…」の警告が出て、エフォートだけを変えると出ない。「切り替える」を押すと押した間だけスピナーが出て、架空 Herdr が `/model opus`、続けて `/effort <選んだ値>` を受け、ダイアログが閉じ、入力欄のチップが `Opus 5.5` と選んだエフォートになる（次の応答が載るまでは BFF が補う）。開き直すと現在の値が選ばれ、「切り替える」は無効に戻る。エフォートだけを切り替えても、チップのモデルは戻らない。
13. 別のペインのエージェントからの依頼と返却は、専用の表示になる。`quickstart` の会話の、圧縮の区切りの前の 4 件で確かめる。閉じている間は見出し 1 行だけで、本文は出ない。見出しは、種別の絵（依頼は左下への矢印、返却は返信の矢印）、`writer からの依頼`（`w2:p1`）、時刻、右端の矢印（SVG のボタン）。固定の注記（「別のペインのエージェントからの依頼です。…」）と `[hwc:delegate …]` の前置きは、開いても出ない。右端の矢印を押すと本文（「docs/quickstart.md の手順 3 を…」）が全文で開き、矢印が下を向く。もう一度押すと閉じる。5 行での折り畳みと「もっとみる」は無い。左の線は、依頼が灰、返却の完了が緑、判断待ちが橙。返却は `review からの返却`（`w1:p3`）に「完了」、`frontend からの返却`（`w1:p1`）に「判断待ち」が、記号と文言で付く。状態に無いペイン（`w9:p9`）は、名前の代わりに ID のまま出る。見出しにカーソルを重ねると、送り元のペイン ID が出る。通常のユーザー発言の青い吹き出しとは違い、面を持たない。コピーは、開いた本文の下に出て、本文だけを写す。幅 390px と 1280px、ライトとダークで、見出しが折り返しても崩れない。
14. 切り替えの失敗は、`/api/panes/<id>/switch-model` の応答を差し替えて確かめる（Playwright の `route`。`**/api/panes/*/switch-model`）。502 は「切り替えを確認できませんでした。端末で確かめてください。」、409 は「今は切り替えられません。応答が終わってから、もう一度お試しください。」が出て、選択は残り、再度押せる。実行中・応答待ちのペインで項目が無効になる判定は `src/client/model-switch.test.ts` で確かめる。
15. hwc の MCP でエージェントを起動した結果は、頼んだ側の会話の 1 行になる。`quickstart` の会話の、依頼の行のすぐ前に 3 行ある。`レビュー ロールで起動`（緑の線、`Claude · Opus 5.5 · high`）、`ロールなしで起動`（注意の色、`Claude · CLI の既定` と `「設計」というロールがありません。`）、`起動できませんでした`（注意の色と理由）。本文は開かずに出ていて、時刻の列は委譲の行とそろう。Pi の会話は `frontend` の会話に `調査 ロールで起動`（`Pi · example/beam-small · low`）が 1 行ある。
16. ツール呼び出しは、会話の並びに折りたたみの塊で出る（[会話のツール呼び出し](adr/chat-tool-calls.md)）。`quickstart` の会話の、起動結果と依頼の行より後ろ、`関連するファイルを調べて、手順 3 を直してください。` の user の行の後ろに 1 つ目の塊が出る。見出しは `Read ×2 · Grep ×1`（本文の無い tool_use だけのターンが続いても、塊は消えない）。開くと 3 行で、状態は `完了`、要約は `docs/quickstart.md`・`docs/setup.md`・`bun run`。「手順 3 のコマンドを確認します。」の行の後ろに 2 つ目の塊が出る。見出しは `Bash ×1 · Edit ×1 · hwc: delegate ×1 · Task ×1 · 失敗 1`。開くと `Bash` は `失敗`（要約 `bun run lint docs`）、`Edit` は要約が `docs/quickstart.md` だけで `old_string` と `new_string` は出ない、`hwc: delegate` は要約が空、`Task` は `リンク切れを調べる`。結果の無い `Read docs/never-finished.md`、サブエージェントの `Bash`（`echo side`）、`AskUserQuestion` と `launch_agent` は塊に出ない（質問と起動結果は専用の行だけ）。さらに前の `Read` 2 件は、それぞれの行の後ろに 1 件ずつの塊になる。200 件を超える場合は、`claudeChatTranscript` の `tools-` の呼び出しを一時的に 205 件に増やして確かめる。古い側が落ち、最も古い塊の見出しが `直近` で始まり、会話に「古い会話は省略されています」は足されない。

## pi と OpenCode のエフォート

実行中の pi と OpenCode のエフォートだけを切り替える（[入力](adr/agent-input.md)、[pi 連携](adr/pi-integration.md)、[OpenCode 連携](adr/opencode-integration.md)）。Claude の「モデルとエフォートを変更」とは別のダイアログで、モデルは変えない。

架空 Herdr は、会話（セッションの JSONL）を持つ pi のペインへの `pane.read`（`detection`）に、実 Pi 1.8.0 と同じ形の TUI の画面を返す。上下の枠線に挟まれた入力欄の下に、作業ディレクトリと、使用量・モデル・effort のフッターが続く。`pane.send_input` が Enter なしで届いた本文は下書きとして入力欄に残り、Enter 付きの送信で消える。`/thinking <level>` は発言にならず、変わったときだけセッションに `thinking_level_change` を追記する（同じ値は書かない）。会話が無い間（最初の発言の前）の pi は、起動の出力のまま。架空 pi の RPC は、`frontend` の会話のモデル（`anthropic/claude-sonnet-4-5`）の候補（`low` `medium` `high`）も返す。架空 OpenCode のサービスは `POST /api/session/<id>/model` で本文の `model` を保存し、`variant` を検証しない（実 2.5.1 と同じ）。

1. `frontend`（実行中）を開き、入力欄に `/done` を入れて送信ボタンを押す。見出しが「完了」になる（Enter では送られない）。
2. - を押す。「新しい会話」「会話を圧縮」の下に「エフォートを変更」が出る（実行中は「実行中は使えません」で無効）。押すとダイアログが開き、モデル `claude-sonnet-4-5` と、エフォート `high`（現在の値）が選ばれていて、候補は `low` `medium` `high`。何も変えない間は「切り替える」が無効。注記は「端末の入力欄が空のときだけ切り替えられます。」。
3. `low` を選んで「切り替える」を押す。ダイアログが閉じ、入力欄のチップが `claude-sonnet-4-5 low` になる。セッションの末尾に `thinking_level_change`（`low`）が 1 行増える。
4. 下書きがある間の拒否は、`POST /api/panes/w1:p1/input` に `{"text":"my draft","submit":false}` を送ってから、手順 2 のダイアログで `high` を選んで確かめる。「端末の入力欄に文字が残っています。消してから、もう一度お試しください。」が出て、選択は残り、セッションに追記されない。
5. OpenCode は、`shell`（`w1:p2`）へ `POST /api/panes/w1:p2/agent` で `{"agent":"opencode","model":{"provider":"example","id":"beam-small"},"effort":"eco","autoReview":false,"waitForShell":false,"handoffFrom":null,"promptId":null}` を送って起動する。+ から同じダイアログを開くと、モデル `beam-small`、エフォート `eco`（候補は `eco` `deep-review`）。`deep-review` を選んで切り替えると、チップが `deep-review` になる。注記は「モデルは変わりません。次の応答から切り替わります。」で、端末の入力欄には何も送らない。
6. 会話の前の pi は、`w3:p1`（`scratch` の `notes`）へ `POST /api/panes/w3:p1/agent` で `{"agent":"pi","model":{"provider":"example","id":"beam-small"},"effort":"low",...}` を送って起動する。ダイアログは「会話が始まっていないため、まだ切り替えられません。最初の発言を送ってから、もう一度お試しください。」と「再取得」を出し、「切り替える」は無効のまま。最初の発言を送ると、同じダイアログでエフォートが選べる。
7. 切り替えの失敗は、`/api/panes/<id>/switch-effort` の応答を差し替えて確かめる（Playwright の `route`。`**/api/panes/*/switch-effort`）。400 は「選んだ内容は使えません。選び直してください。」、502 は「切り替えを確認できませんでした。端末で確かめてください。」が出て、選択は残り、再度押せる。実行中・応答待ちのペインで項目が無効になる判定と、文言の分岐は `src/client/effort-switch.test.ts`、入力欄が空かの判定は `src/server/pi-editor.test.ts` で確かめる。

## Antigravity の会話

Antigravity の会話は、`scratch` の `agy-chat`（`w3:p6`、待機）で確かめる（[Antigravity 連携](adr/antigravity-integration.md)）。fixture は `<root>/agy/brain/<会話 ID>/.system_generated/logs/transcript.jsonl` に、ツールの呼び出しと結果の行を含む架空の会話を置く。

架空 Herdr の `agent.start` は Antigravity の会話 ID を付けない。実機（Herdr 0.9.5 / agy 1.5.19、2026-11-29）でも、会話 ID は最初のプロンプトの後に付く。

1. `すべて` から `scratch` を開き、`agy-chat` を開く。user 2 件（「空の状態のメッセージを確認して、短く教えてください。」「ありがとう。英語の文言も教えてください。」）と agent 2 件（箇条書きとコードブロックを含む「確認しました。」と「Nothing here yet.」）が出る。`read_file` のツール呼び出しと結果の行は出ない。
2. 入力欄の右に、Antigravity のアイコンとモデル `beam-small`、effort `high` が出る（transcript の応答は `beam-small-high`）。使用量・コンテキストは出ない。+ を押すと、「新しい会話」「別のエージェントで続ける」「定型文を引用」「ファイルを追加」「プロジェクトを選ぶ」が出て、「会話を圧縮」は出ない。入力欄に `/` を打つと候補は「新しい会話」だけになる。「新しい会話」は押すと確認ダイアログが開き、「始める」で会話が空になる。
3. 「もう一度、短く要約して」を送る。「送信中」の行が出て、エラーは出ない（架空 Herdr は transcript に追記しないので、行は残る）。
4. 起動ログの `hwc e2e fixture: <root>` が示す `<root>/agy/brain/<会話 ID>/.system_generated/logs/transcript.jsonl` を消すと、次の取得が 502 になり、本文が端末出力に切り替わる。ファイルを戻すと会話に戻る。
5. シェルペインの「新しいペイン」で Antigravity を選ぶ。モデルは `beam-small`、`beam-long-name-for-mobile-layout`、`@demo/beam-small`、`@demo/start-fails`（起動に失敗するモデル）で、effort は `beam-small` が `low` / `high`、長い名前のモデルが `high` / `xhigh`、`@demo/beam-small` と `@demo/start-fails` は「このモデルはエフォート指定に対応していません。」になる。`beam-small` と `high` を選んで作ると、会話 ID はまだ無いが、hwc が起動した名前を持つので本文は「まだ会話はありません」の空の会話になる。見出しの端末表示ボタンを押したときだけ、端末出力（`$ agy --model beam-small-high`）が見える。3 秒ほどで起動待ちが解け、10 秒を過ぎても「起動できたか確認できませんでした」は出ない。入力欄は打てて、会話 ID が付く前でも + メニューや貼り付け・ドロップから画像を添付して送信できる。
6. `agy-chat` に `/new` を直接送る。発言と送信中の控えが消え、「まだ会話はありません」が出る。架空 Herdr は最初の発言まで旧会話 ID を返す。別のペインを開いて戻る、ブラウザを再読み込みする、60 秒以上待つ、のいずれでも旧会話は戻らない。次に「新しい会話です」を送り、旧会話と `/new` のバブルが出ず、送った発言と「新しい会話で受け取りました。」が並ぶ。新しい transcript もステップ番号を 0 から振る。

### 生成中の端末出力

`agy-chat` にフィクスチャ専用の `/live-output` を送る。4 秒後に端末出力が伸び、11 秒後に確定した応答が履歴に載る。実 agy はこのコマンドを持たない。

1. 会話の下に「生成中の端末出力」が開いた状態で出る。別枠の末尾に「波止場を確認しています…」が出て、続きの「灯台の明かりを確認しました。」も更新される。起動画面、過去の端末出力、現在の入力の繰り返し、端末入力欄と下書き、進捗行、ステータス行は出ない。途中の出力は会話の発話にはならない。
2. 完了すると別枠が消え、会話には「港の点検が完了しました。」だけが応答として載る。
3. もう一度送って別枠を折りたたむと、出力が増えても開き直さない。狭い画面でファイルツリーを開いて閉じても、同じターンの別枠は畳んだまま。再度開いて停止し、端末に断片が残っていても別枠が消え、途中の応答は履歴に載らないことを確認する。
4. 表示・開閉・完了で別枠の高さが短く滑らかに変わり、入力欄の位置は動かない。読み返し中は会話の末尾に飛ばない。「視差効果を減らす」が有効なら別枠の高さと開閉の印は即座に変わる。

## Codex の会話

`review`（`w1:p3`、待機、`thread_demo`）の `/new` は、BFF が `/clear` にして架空 Herdr へ送る。架空 Herdr でも実機（Codex CLI 0.177.4 / Herdr 0.9.5、2026-12-14）と同じく、最初の発言まで旧 thread を返す。架空の Codex は `/clear` で画面だけを空にし、次の発言で新しい thread を書いて会話 ID を報告する（[Codex 連携](adr/codex-integration.md)、[入力](adr/agent-input.md)）。

1. `review` に `/new` を直接送る。会話と送信中の控えが消え、「まだ会話はありません」が出る。別のペインを開いて戻る、ブラウザを再読み込みする、60 秒以上待つ、のいずれでも旧会話は戻らない。
2. 「新しい会話です」を送る。旧会話と `/new` のバブルは戻らず、送った発言と架空の応答（`E2E: Codex の返答です。`）だけが並ぶ。架空 Herdr はここで新しい thread を書き、その ID を報告する。`thread_demo` の fixture は古い履歴のまま残る。

## Codex の生成中の端末出力

`scratch` の `codex-chat`（`w3:p11`、待機）にフィクスチャ専用の `/live-output` を送る。4 秒後に端末の本文が伸び、9 秒後に確定した応答が会話に載る。実 Codex はこのコマンドを持たない。

1. 会話の下に「生成中の端末出力」が開いた状態で出る。`› /live-output` の繰り返し、進捗行（`• <見出し> (… esc to interrupt)`）、保留メッセージの節、入力欄、ステータス行は出ない。続きの「灯台の明かりを確認しました。」も更新される。途中の出力は会話の発話にはならない。
2. 完了すると別枠が消え、会話には「港の点検が完了しました。」だけが応答として載る。
3. もう一度送って別枠を折りたたむと、出力が増えても開き直さない。停止（Esc）すると別枠が消え、途中の応答は履歴に載らない。

## Antigravity の質問

Antigravity の `ask_question` は、`scratch` の `agy-ask`（`w3:p8`、要対応）で確かめる（[Antigravity 連携](adr/antigravity-integration.md)）。fixture は transcript の末尾に、質問 2 問（「どの方針で進めますか？」単一選択、「確認したい観点はどれですか？」複数選択）を呼ぶ行を置く。架空 Herdr は実機（agy 1.5.20 / Herdr 0.9.5、2026-11-29）のダイアログを再現する。`pane.send_keys` の `down` `up` `space` `enter` `esc` でカーソルと選択を動かし、`pane.send_input` の本文を `Write-in` の入力欄へ打つ。確定すると、結果の行（`A1: …`、`A2: …`）と、モデルの次の応答を transcript へ追記する。Herdr の状態は実機と同じく、単一選択のページだけ `blocked`、複数選択のページと `Write-in` の入力中は `done` にする。

1. `すべて` から `scratch` を開き、`agy-ask` を開く。会話の末尾に「回答待ち / Antigravity からの質問」のカードが出て、「質問 1」「質問 2」「確認」のタブがある。入力欄は閉じ、「Antigravity の質問です。カードから答えると、入力欄が戻ります。」が出る。
2. 1 問目の「全体を見直す」を押すと、2 問目へ自動で進む。2 問目で「表示」と「文言」を押し、「確認へ」を押すと、確認ページに「全体を見直す」「表示、文言」が並ぶ。
3. 「この内容で答える」を押す。カードが消え、質問と回答の組（選択済みの印が付いた選択肢と、「全体を見直す」「表示, 文言」の回答）と、「回答を受け取りました。その内容で進めます。」が会話に出て、入力欄が戻る。
4. 「その他（自由入力）」で答えると、本文が `Write-in` の入力欄へ打たれ、回答は自由入力として履歴に出る。
5. 端末側でカーソルやページを先に動かした後（実機では、端末で 1 問目を答えて複数選択の 2 ページ目へ進んだ状態）は、カードから答えると失敗の表示になり、ダイアログは動かない。このとき Herdr の状態は `done` だが、カードは残り、入力欄は閉じたままで、通常の送信は 409 `confirmation_pending` で拒否される。ブラウザからは再現できないので、架空 Herdr のソケット（起動ログの `hwc e2e socket: <path>`）へ `pane.send_keys` で `down` `enter` を送って確かめる。
6. カードの「端末出力を見る」を押すと、端末のダイアログが読み取り専用で出て、「端末で応答してください。」と「会話に戻る」が出る。入力欄は閉じたままで、「会話に戻る」を押すとカードに戻る。端末出力を読むとダイアログは `terminal` と返るが、カードがある間は会話に戻る導線を消さない。

## OpenCode の質問

OpenCode の `question` は、`scratch` の `opencode-ask`（`w3:p15`、要対応）で確かめる（[OpenCode 連携](adr/opencode-integration.md)）。架空の OpenCode サービス（`e2e/fake-opencode.ts`）が、セッション `ses_e2e_ask` に質問 2 問の form（「どの方針で進めますか?」単一選択、「確認したい観点はどれですか?」複数選択。どちらも自由入力可）を保留で持つ。形は実機（OpenCode 2.5.1）が返す form と同じで、答えが届くと保留の一覧から消える（再度の reply は 409、無い form は 404）。実サービスと同じく、一部だけの回答も受理する。答えが届くと、架空 Herdr は `opencode-ask` を `idle` に戻し、届いた答えを `<root>/opencode/form-answers.json` に書く。

1. `すべて` から `scratch` を開き、`opencode-ask` を開く。会話の末尾に「回答待ち / OpenCode からの質問」のカードが出て、「進め方」「確認する観点」「確認」のタブがある。入力欄は閉じ、「OpenCode の質問です。カードから答えると、入力欄が戻ります。」が出る。端末出力に倒れて「OpenCode の応答待ちです。…」だけが出るなら、会話の取得が `blocked` で止まっている。
2. 1 問目の「最小の変更 (推奨)」を押すと、2 問目へ自動で進む。2 問目で「表示」と「操作」を押し、「確認へ」を押すと、確認ページに「最小の変更 (推奨)」「表示、操作」が並ぶ。
3. 「この内容で答える」を押す。カードが消え、入力欄が戻り、ペインが待機に戻る。`form-answers.json` は `[{"q0":"最小の変更 (推奨)","q1":["表示","操作"]}]` になる。選択肢は `label` ではなく `value` で届く（fixture は両方同じ）。
4. 「その他（自由入力）」で答えると、本文が文字列で届く（複数選択は 1 要素の配列）。
5. カードの「端末出力を見る」を押すと、端末のダイアログが読み取り専用で出る。入力欄は閉じたままで、カードに戻れる。

## Antigravity の承認

Antigravity の承認（permission prompt）は、`scratch` の `agy-permission`（`w3:p9`、要対応）で確かめる（[Antigravity 連携](adr/antigravity-integration.md)）。fixture は実機（agy 1.5.20 / Herdr 0.9.5）の画面を写したもので、`Run this command?` の下に `> 1. Yes, run command` と 2〜4 番の選択肢、フッター、status line を置く。架空 Herdr は `pane.send_keys` の `enter` か `esc` を受けるとダイアログを消し、コマンドの実行中の画面に変えて `idle` に戻す。

1. `すべて` から `scratch` を開き、`agy-permission` を開く。会話の代わりに「承認が必要です」「このコマンドを実行しますか？」とコマンドの全文、`ターミナルで操作` / `拒否` / `承認` が出て、入力欄は閉じている。
2. `/api/panes/w3:p9/output` の `interaction` は `{ kind: "permission", agent: "agy", command: "…" }` で、`command` は `Requesting permission for:` から `Run this command?` までを 1 行にしたものになる。
3. `承認` を押す。押した間だけ「回答を送信しています…」が出て、架空 Herdr が Enter を受けると画面が `> running gh-demo.sh pr.create` に変わり、カードが消えて入力欄が戻る（ペインは `idle`）。
4. 同じ id と同じ決定でもう一度押しても、キーは送られず 409 `confirmation_changed` になる。
5. 拒否を確かめるときは e2e サーバーを起動し直し、`拒否` を押す。架空 Herdr が Esc を受け、同じようにカードが消える。
6. 承認のダイアログが出ている間に通常の入力を送っても、409 `confirmation_pending` で拒否される。
7. 画面の文言を変えた版（fixture の `Run this command?` や `> 1. Yes, run command` を変える）ではカードが出ず、閲覧のみの表示になる。

## Codex の承認

Codex のコマンドの承認は、`scratch` の `codex-permission`（`w3:p10`、要対応）で確かめる（[Codex 連携](adr/codex-integration.md)）。fixture は実機（Codex CLI 0.173.0 / Herdr 0.9.5）の画面を写したもので、`Would you like to run the following command?` の下に `Environment`、`Reason`、`$` のコマンド、`› 1. Yes, proceed (y)` と 2・3 番の選択肢、`Press enter to confirm or esc to cancel` を置く。コマンド・理由・2 番の選択肢は折り返した形にし、BFF が 1 行に戻すことを確かめる。架空 Herdr は `pane.send_keys` の `enter` か `esc` を受けるとダイアログを消し、承認済みの行に変えて `idle` に戻す。

1. `すべて` から `scratch` を開き、`codex-permission` を開く。会話の末尾に「承認が必要です」「このコマンドを実行しますか？」と理由、コマンドの全文、`ターミナルで操作` / `拒否` / `承認` が出て、入力欄は閉じている。
2. `/api/panes/w3:p10/output` の `interaction` は `{ kind: "permission", agent: "codex", command: "…", reason: "…" }` になり、折り返しは 1 行に戻る。
3. `承認` を押す。架空 Herdr が Enter を受けると画面が承認済みの行に変わり、カードが消えて入力欄が戻る（ペインは `idle`）。
4. 同じ id でもう一度押しても、キーは送られず 409 `confirmation_changed` になる。
5. 拒否を確かめるときは e2e サーバーを起動し直し、`拒否` を押す。架空 Herdr が Esc を受けて同じようにカードが消える。
6. ダイアログが出ている間の通常入力と停止は、409 `confirmation_pending` になる。
7. 画面の文言を変えた版（fixture の `› 1. Yes, proceed (y)` やフッターを変える）ではカードが出ず、閲覧のみの表示になる。

## Claude の実行中の段階

Claude の帯は transcript の進行行から導く（[Claude 連携](adr/claude-integration.md)）。`quickstart`（`w2:p2`、待機）で確かめる。フィクスチャ専用の入力 `/activity` は実 Herdr には無い。送るとペインを `working` にし、架空の transcript へ 2 秒後に prompt と `api-request`、16 秒後に assistant の本文と `tool_use`、20 秒後に `tool_result` を追記する。prompt の 6 秒後から 500ms ごとに mod と同じ形の速度（`68.4`）を `<root>/claude/live/<session id>.json` へ上書きし、16 秒後に消す（[Claude 連携](adr/claude-integration.md)）。実在の `~/.claude` は読まない。

1. `quickstart` を開き、`/activity` を送る。すぐに帯が出て、3 点と経過時間だけの 1 行になる。ターンの最初の取得では新しい prompt がまだ書かれていないので、段階は出ない。thinking 用の枠は出ない。
2. 2 秒ほどで「考えています」に変わり、続けて経過時間の左に `68.4 tok/s` が出る。帯は 1 行のまま（高さは約 37px）。16 秒ほどで「Read を実行中」に変わり、速度は消え、段階の右に対象の `quickstart.md` が出る。会話の末尾に載る「手順を確認しています。」は帯には出ない。帯の高さはこの間ずっと同じで、会話の見える範囲が動かない。
3. 対象を持たないツールも確かめる。`tool_use` が追記されてから `tool_result` が来るまでの間（16 秒から 20 秒の間）に、`<root>/claude/projects/<project>/<session uuid>.jsonl` の `tool_use` の `name` を `TodoWrite` に、`input` を `{}` に書き換える。次の取得で「TodoWrite を実行中」になり、対象は出ない。
4. 20 秒ほどで transcript に `tool_result` が書かれ、次の取得は `activity: null` になる。帯は直前に出していた段階と対象をそのまま保つ（手順 3 を行っていなければ「Read を実行中」と `quickstart.md`、行っていれば「TodoWrite を実行中」。最後に非 null を得てから 10 秒）。
5. 10 秒ほど待つと保持が切れ、段階と対象が消えて 3 点と経過時間だけになる。
6. 停止ボタンで `idle` に戻すと帯が消える。もう一度 `/activity` を送ってから `/blocked` を送ると、本文が端末出力に変わり、入力欄と帯が消える。`/done` で戻すと会話表示に戻り、帯は出ない。
7. `/compact` を送る（+ のメニューか直接入力）。「会話を圧縮しています」の帯が出る。`中断` を押すと帯が消えて元の表示に戻る。Claude は `compaction` を返さないので、この表示は中断するまで残る。
8. 分割セル（2 枚以上）では compact になり、速度を出さず、段階と対象と経過時間だけになる。単体では `showActivityFrame` と `activityTarget` を `src/client/activity.test.ts` で確かめる。

## 背景タスクの実行中表示

ターンが終わっても CLI の中で背景のコマンドが走っている間、Herdr の状態は `done` のまま変わらない。hwc は対象のペイン（agy / Claude / Codex / OpenCode）の `pane.read`（`detection`）を 2 秒ごとに読み、CLI が画面の下に出す数（agy は `· 1 task(s) · /tasks`、Claude は `· 1 shell · ↓ to manage`、Codex は `1 background terminal running`、OpenCode は `↓ 1 shell`）から、一覧・アクティブ一覧・タブ列に「背景で実行中」を出す（[エージェント対応](agent-support.md)）。数が無いときは出さない。画面が読めないときは前回の値を保つ。

1. `e2e/fixtures/scenario.ts` を一時的に変える。`w3:p6`（`agy-chat`）の `agent_status` を `done` にし、`outputs` の `w3:p6` を、実機の status line を含む画面（`>` の行と、`? for shortcuts      auto · Gemini 4 Hydrogen · low · 1 task(s) · /tasks`）にする
2. `bun run e2e:serve` で起動し、`すべて` から `scratch` を開く。`agy-chat` の行が「待機 / 完了」ではなく「背景で実行中」になり、記号が実行中の回転になる
3. `アクティブ` を開くと、同じペインの行の記号も「背景で実行中」になる
4. 画面から `1 task(s)` を消すと、次の読み取り（2 秒以内）で元の状態の表示に戻る
5. 確認したら fixture の変更は戻す

## 過去の発言の編集

pi のセッションに `hwc-capabilities` があるときだけ、ユーザーメッセージのメタ行に鉛筆が出る（[pi 連携](adr/pi-integration.md)）。`frontend` の架空セッションには capability を置いてある。

1. `frontend` は最初 `working` なので、入力欄から短い本文（例: `あとで確認します`）を送り、6 秒ほどで待機に戻す。`編集の動作を確認します。` の吹き出しにホバーすると、コピーと並んで鉛筆が出る（触れる端末では常に表示）。入力欄に下書き（例: `下書き`）を入れてから鉛筆を押すと、入力欄がその本文に変わり、「編集中」のチップが出る。下書きは消えない。
2. チップの × を押すと入力欄が `下書き` に戻る。もう一度 `編集の動作を確認します。` の鉛筆を押し、本文を `編集後の本文` に書き換えて送信する。架空 Herdr が `/hwc-rewind` の marker を追記し、BFF が編集後の本文を送る。会話は対象の親まで戻り、編集後の本文が新しい枝として出る。`下書き` は入力欄に残る。
3. `review`（Codex）や `new`（空の会話）には鉛筆が出ない。添付付きの発言、別のペインのエージェントから届いた委譲・返却の行、セッションの葉である発言にも出ない。実行中は出ない。
4. `frontend` の会話にある委譲（`review からの依頼`）と返却（`quickstart からの返却` 完了、`writer からの返却` 判断待ち）は、Claude の `quickstart` と同じく専用の表示（閉じた 1 行見出しと開閉できる本文、固定注記なし）になる。幅 390px と 1280px、ライトとダークで崩れず、いずれの行にも鉛筆が出ない。
5. `frontend` で本文を送り、応答が返る前に停止ボタン（Esc）を押す。架空 Herdr が本文の無い `aborted` の assistant を追記して葉にするので、会話は止めた発言で終わって見えるが、その発言には鉛筆が出る（葉ではないため）。押して本文を変えて送ると、空の assistant は枝ごと外れる。
6. 失敗は `/api/panes/w1:p1/edit-message` の応答を差し替えて確かめる。`{"error":"send_failed","rewound":true}` の 502 では「会話は戻りましたが、送信できませんでした。もう一度送信してください」が出て、編集チップと本文が残る。同じ `requestId` で再送すると成功する。`{"error":"edit_failed"}` の 502 では「編集を開始できませんでした。もう一度お試しください」が出る。
7. Pi のツール呼び出しは、`frontend` の会話に折りたたみの塊で出る（[会話のツール呼び出し](adr/chat-tool-calls.md)）。`起動結果` の行（`調査 ロールで起動`）の後ろの `空状態の原因になりそうなファイルを調べて、直してください。` の user の行の後ろに 1 つ目の塊が出る。見出しは `read ×2`（本文の無い toolCall だけのターンが 2 つ続いても消えない。2 つは同じ `toolCallId` を再利用している）。`分岐を直して、lint を通します。` の行の後ろに 2 つ目の塊が出て、見出しは `edit ×1 · bash ×1 · hwc: delegate ×1 · 失敗 1`。開くと `bash` は `失敗`（要約 `bun run lint src`）、`edit` は要約が `src/pages/Dashboard.tsx` だけで差分は出ない、`hwc: delegate` は要約が空。結果の無い `read docs/never-finished.md` は出ない。`空状態のテストも足しますか？` の質問と回答（`足す`）は Q&A の行になり、`ask_user` は塊に出ない。`mcp__hwc__launch_agent` の呼び出しは起動結果の行だけで、塊に出ない。`テストを足します。` の行の後ろに 3 つ目の塊が出て、見出しは `exec_command ×1 · apply_patch ×1 · codemode ×1`（`exec_command` は `git status --short`、`apply_patch` と `codemode` は要約が空）。`/api/panes/w1:p1/chat` の `executions` に、引数の全文（`edits` や `input` の本文）が無いことも確かめる。

## 定型文

設定で登録した定型文を、入力欄の + から本文へ引用する。

1. 設定の「定型文」で「定型文を追加」を押し、名前と本文を入れて保存する。一覧に行が増え、名前と本文の 1 行目が出る。行を押すと編集フォームが開き、名前を変えて保存すると一覧に反映される。
2. `frontend` を開き、+ を押す。区切りの下の先頭に「定型文を引用」があり、補助文は「設定で登録した文から選ぶ」。押すとダイアログが開く。
3. 定型文のボタンを選ぶと本文プレビューと文字数が出て、「引用する」が押せる。ボタンのタップだけでは入力欄は変わらない。矢印キーでも移動できる。
4. 「引用する」を押すとダイアログが閉じ、入力欄に本文が入り、フォーカスとカーソルが本文の末尾へ移る。送信はしない。
5. 入力欄に書きかけを置いて同じ操作をすると、空行 1 つを挟んで後ろに入る。`/compact` のチップ中は「定型文を引用」が無効になり、補助文に「圧縮の指示には使えません」が出る。
6. 検索に一致しない語（例: `デプロイ`）を入れると「一致する定型文がありません。」が出て、「引用する」が無効になる。検索語を消すとボタンが戻る。`Escape` で閉じると + にフォーカスが戻り、本文は変わらない。
7. 0 件の状態（設定で最後の 1 件を削除）では、+ の「定型文を引用」が無効になり、補助文が「設定で登録できます」になる。
8. 保存の失敗は `PUT /api/templates` を 500 に差し替えて確かめる。設定のフォームは入力を残したまま「保存できませんでした。」を出す。読み込みの失敗は `GET /api/templates` を 502 にすると、設定は「定型文を読み込めませんでした。」と再試行、ダイアログも同じ理由と再試行を出す。
9. 複数件あるとき、行を長押しまたはドラッグして移動先へ落とす。移動先の線が出て、設定を開き直しても順序が残り、引用ダイアログにも同じ順序で並ぶ。行を短く押すと編集画面が開き、矢印キーでも 1 件ずつ移動できる。並び替えの保存が失敗したときは元の順序のままエラーが出る。

## コンテキスト使用量のパネル

入力欄の右下の割合から、直近の使用量と内訳を開く。

1. 390px で `frontend` を開き、`7.0%` を押す。パネルが開き、注記は出ない。タイトル行の右端に (i) がある。
2. (i) を押すとタイトル直下に注記が 3 行出て、下の 6 行が押し下がる。(i) の背景が `raised` に変わり、`aria-expanded` が `true` になる。もう一度押すと畳まれる。
3. 注記を開いたまま外側を押すとパネルが閉じる。`Escape` では閉じて `7.0%` の札へフォーカスが戻る。札を押し直すと注記は開いたままで、ペインを切り替えて戻ると畳まれている。
4. 高さ 320px では、注記を開いてもパネルの上端は画面から 8px 空き、注記は見えたまま下の行がパネル内でスクロールする。
5. モデル札のコピーボタンは、同じ `.hwc-hint-icon-button` で従来どおり動く。

## 会話のスクロール位置

会話は別のペインへ移ると作り直される。読み返していた位置はペインごとに覚え、戻ったときに開く。開いている間だけ覚え、再読み込みすると底から始まる。

1. `quickstart` を開き、上へ読み返して「最新へ」が出る位置にする。`frontend` のタブへ移って `quickstart` に戻ると、同じ位置のまま「最新へ」が出ている。
2. 「最新へ」で底へ戻り、もう一度 `frontend` と `quickstart` を行き来すると、底のまま「最新へ」は消えている。
3. 390px で `quickstart` を上へ読み返して `一覧へ戻る` から `frontend` を開き、また一覧から `quickstart` を開くと、同じ位置のままになっている。
4. 読み返した位置のままブラウザを再読み込みすると、底から始まる。
5. `frontend` を開き、画像が読み込まれた後で画像より下の「最新へ」が出る位置（底の近く）へ移る。`shell` のタブへ移って `frontend` に戻ると、同じ位置のまま「最新へ」が出ていて、最新に戻されない。
6. 5 の画像の応答を止めて `shell` から `frontend` に戻り、少し上へ読み返してから底まで戻す。「最新へ」が消え、追従に戻る。

## 選択ツールバー

PC 幅で会話本文を選ぶと、選択範囲の上に「返信」と「コピー」がアイコン付きで出る。

1. `frontend` の本文をマウスでドラッグする。ドラッグ中はメニューが出ず、ボタンを離すと選択範囲の横の真ん中・上端のすぐ上に出る。クリックだけで選択が消えたときは出ない。
2. 選択したまま本文をスクロールする。メニューは選択に付いて動き、選択が領域の外へ完全に出ると閉じる。窓の幅を変えたときも同じ。
3. `Escape` を押すと閉じ、選択を変えるまで出ない。メニューの外を押したときも閉じる。
4. 「返信」を押すと、選んだ文が `> ` 付きで入力欄の末尾に入り、引用の後ろの空行へカーソルが移る。コメントを書いてから別の箇所を引用すると、2 つの引用とコメントが 1 つの下書きに残る。
5. `EmptyState` のようなインラインコードを含む文を選び、「コピー」を押して入力欄へ貼り付けると、`` `EmptyState` `` のようにバッククォートが戻る。太字・リンク・項目の印・コードブロックのフェンスも同じ。ブロックの一部だけを選んだときは、そのブロックの印を付けない。
6. 押しても選択は外れず、コピーのアイコンが ✓ に変わる。返信の矢印アイコンは変わらない。Ctrl+C の通常のコピーは描画された文のまま。
7. シェルのログ（`shell` ペイン）では「コピー」だけが出て、選んだ字がそのままクリップボードに入る。
8. タッチ端末のエミュレーションでは、選択ツールバーを出さない。

## エージェントの終了

最後のエージェントを終了してもペインとスペースは残る。
終了したエージェントの画面と会話は、シェルに戻った時点で hwc が捨てる。

1. `scratch` の `folder-trust-saved`（Codex、会話あり、待機）だけを残して他の 6 枚を閉じる。
   「…」メニューから 1 枚ずつ閉じてもよいし、`POST /api/panes/:id/close` を直接送ってもよい。
   最後の 1 枚になると、メニューの項目が「エージェントを終了」に変わる。
2. 終了する前に、入力欄に `/` と入れて候補から「会話を圧縮」を選び、チップを出しておく。
   そのまま「エージェントを終了」を押して確認する。ペインとスペースは残り、`agent` が消えて
   入力欄が `$ コマンドを入力` のシェルになる。会話のチップは持ち越さず、送信は無効のまま。
3. 2 秒ほど待つと、終了した Codex の画面が消えて、シェルのプロンプトの行だけになる。
   架空 Herdr の `pane.clear` は最後の 1 行（プロンプト）だけを残す。
4. 入力欄のモデル名とコンテキストが消える。会話ビューではなく端末出力が出ている。

## 新しいペインの作成

1. `frontend` のペイン見出しの「…」から「新しいペイン」を開く。既定が無ければ、モデルは「モデルを選択」のままで「作成して起動」を押せない。エージェントのカードで Pi を選び、モデルとエフォートを選んで「作成して起動」を押す。ダイアログはほどなく閉じ、新しいペインが開く（[起動](adr/agent-launch.md)）。
2. 開いた直後、本文はスケルトンで、入力欄はエージェント仕様（`$` が無く「メッセージを入力」）になっている。起動が終わるまで送信ボタンは無効でスピナーが出る。入力欄にはすぐ打てる。この間、添付の +、`/` の候補、引用、停止は出ない。
3. そのままプロンプトを打ち、起動が終わって送信ボタンが送信に戻ったら押す。打った本文が送られ、会話に user の行が出る。
4. モデルに `@demo/start-fails` を選んで作ると、ペインはシェルとして残り、入力欄はエージェント仕様のまま、上に起動失敗の行が出る。打った下書きは残る。「再試行」でもう一度起動でき、「シェルとして使う」で `$ コマンドを入力` に切り替わる。
5. 起動中に別のペインを開いて戻っても、待ちと下書きは残る。
6. 文字を打って 250ms 以内に別のペインへ切り替え、すぐ戻る。下書きは残っている（保存待ちのタイマーを捨てない）。
7. 起動したペインの `/chat` をブラウザのリクエスト差し替えで 502 にすると、会話ではなく端末出力に切り替わる。hwc から起動したペインは必ずモデルを指定しているので、入力欄にそのモデルと effort が残る（[起動](adr/agent-launch.md)）。Claude でも同じ。
8. 再読み込みすると起動意図は失われる。起動済みならエージェント、途中ならシェルの表示になる。

## 新しいペインの既定

新しいペインのモデルと effort の初期値は、設定画面でエージェントごとに決める（[起動](adr/agent-launch.md)）。既定は状態ディレクトリの `launch-defaults.json` にあり、E2E では起動のたびに空から始まる。

1. 設定を開く。「エージェント」のまとまりに Claude / Codex / Antigravity / OpenCode / Pi が並び、どの行も `未設定` になっている。
2. 「Claude」を開き、モデルに `Sonnet 5.5`、エフォートに `high` を選んで「保存」を押す。「現在の既定」と一覧の行が、モデル名 `Sonnet 5.5` の右に effort の札 `high` を並べた表示になる（Claude は表示名にし、Codex / OpenCode は provider を落としたモデル id にする。Pi だけ `provider/model` のまま）。同じ値のままでは「保存」を押せない。
3. 「新しいペイン」を開いてエージェントのカードで Claude を選ぶ。モデルは `Sonnet 5.5（既定）`、エフォートは `high（既定）` で選ばれており、すぐに「作成して起動」を押せる。選択肢も設定の行と同じラベルになる（Codex と OpenCode の選択肢は provider の無い id だけ。Pi だけ `provider/model` のまま）。Pi のカードに戻すと、Pi の既定（未設定なら「モデルを選択」）に切り替わる。
4. Claude のままモデルを `Opus 5.5` に変えると、エフォートは「エフォートを選択」に戻り、作成ボタンは押せない。`Sonnet 5.5（既定）` に戻すと `high（既定）` が選ばれる。
5. 既定のモデルが候補に無い場合は、ブラウザのリクエスト差し替えで `GET /api/launch-defaults` に `{"defaults":{"claude":{"model":{"provider":"claude","id":"missing"},"effort":"high"}}}` を返して開き直す。モデルは「モデルを選択」になる。エフォートだけが候補に無い場合（`"effort":"none"`）は、モデルが選ばれてエフォートは未選択になる。`GET /api/launch-defaults` を 500 にしても、既定なしとして開いて選べば起動できる。
6. Claude の既定で起動し、`/chat` を 502 にしても、入力欄に `Sonnet` と `high` が出る（[起動](adr/agent-launch.md)）。モデルのチップを開くと、パネルに `ⓘ`、識別子 `sonnet`、「起動時の指定。最初の応答で実際のモデルに確定します」が出る。コピーするのも `sonnet`（[Claude 連携](adr/claude-integration.md)）。会話が読める Claude ペイン（fixture の `quickstart`）では、チップが `Sonnet 5.5`、パネルが `claude-sonnet-5-5` で、`ⓘ` と注記は出ない。
7. 設定の「Claude」で「解除」を押すと、行が `未設定` に戻り、ダイアログも「モデルを選択」で開く。
8. `@demo/beam-small`（effort 非対応）を既定にすると、行はモデルだけになり、ダイアログはエフォート欄を「なし」で無効にしたまま作成ボタンを押せる。

## シェルペインからの起動

シェルのペインは、入力欄の左端の「エージェントを起動」から、分割せずその場でエージェントに変えられる。

1. `scratch` の `notes`（シェル、待機）を開く。入力欄の下の左端（会話ペインの + と同じ位置）に「エージェントを起動」が出る。エージェントのペイン（`docs` の `writer`）には出ない。
2. 入力欄に `ls` と入れて送る。端末出力に `ls` が追記される。Enter でも送信ボタンでも、入力欄のフォーカスは残る。入力欄は `autocapitalize="none"` と `autocorrect="off"` を持つ（エージェントのペインは持たない）。シェルには会話が無いので、控えは作られない。
3. 押すと「エージェントを起動」のダイアログが開く。ペイン名の欄と「エージェント / シェル」の切り替えは無く、説明にペイン ID と、作業ディレクトリと履歴が残ることが出る。
4. エージェントのカードで Pi を選び、モデルとエフォートを選んで「起動」を押すと、ダイアログが閉じ、本文がスケルトン、入力欄はエージェント仕様（`$` なし）で送信ボタンがスピナーになる。この間も入力欄には打てる。シェルの起動コマンドや Pi の TUI の途中、空状態は出ない。数秒で Pi の会話ビューと入力欄になり、一覧の行もエージェントのペインになる。ペインは増えない。会話ビューに、手順 2 で送った `ls` は出ない。
5. `acme-dashboard` の `shell`（`bun --watch src/server.ts` が動いている）で同じ入口を押すと、ダイアログは開かず、入力欄の上に「コマンドが動いています。停止してから起動できます」が出る。停止ボタンでコマンドを止めてから押すと、ダイアログが開く。
6. 分割セル（広い画面で 2 枚以上）では入口が出ない。+ と違い、文字付きで 1 行に収まらないため。

## 別のエージェントへの引継ぎ

会話を持つペインの + から「別のエージェントで続ける」を開き、新しいペインのエージェントへ引継ぎ文を送る（[入力](adr/agent-input.md)、[起動](adr/agent-launch.md)）。

1. `frontend`（実行中）の + を開く。「別のエージェントで続ける」は無効で、補助文に「実行中は使えません」が出る。シェルの `notes` には項目が出ない。
2. `docs` の `writer`（Claude、質問待ち）は入力欄が閉じ、案内の行に「別のエージェントで続ける」が出る。押すと同じダイアログが開く。
3. `acme-dashboard (docs)` の `quickstart`（Claude、待機）の + から開く。見出しは「別のエージェントで続ける」で、「エージェント / シェル」の切り替えは無い。
4. Codex・`beam-small`・`high` を選んで「作成して起動」を押す。同じスペースの新しいタブに `codex` のペインができ、会話の先頭に `[引継ぎ]` で始まる発言が出る。「もっとみる」で開くと、`## 作業ツリー（git status --short）` に ` M src/App.tsx` と `?? notes/handoff.md`、`## HEAD との差` に `src/App.tsx | 4 ++--`、`## 会話の抜粋` に先頭の利用者の発言・省略の行・末尾の発言が並ぶ。架空の Codex が返答を足す。
5. 新しい `codex` のペインからもう一度引き継ぐと、前の引継ぎ文を先頭の発言として含んだ引継ぎ文が届く。
6. 送らなかったときの通知は、ブラウザのリクエスト差し替えで `POST /api/panes/*/agent` の応答の `handoff` を `{"result":"skipped","reason":"rejected"}` にして確かめる。新しいペインはそのまま残り、メッセージ領域の下端に「引継ぎ文は送っていません。新しいエージェントが受け付けませんでした。…」と「もう一度送る」「閉じる」が出る。`{"result":"unknown"}` では「引継ぎ文が届いたか確認できませんでした。重複を避けるため再送はしません。…」になり、「もう一度送る」は出ない。「閉じる」で消える。差し替えたまま「もう一度送る」を押すと、BFF に本文が残っていないので「送り直せる引継ぎ文が残っていません。…」に変わり、ボタンが消える。390px 幅では、文言が幅いっぱいに広がり、「もう一度送る」と「閉じる」はその下の行に右寄せで並ぶ（ボタンの中は折り返さない）。「閉じる」だけのときは文言と同じ行に残る。
7. 実際の拒否と送り直しは、`@demo/handoff-fails` で確かめる。`quickstart` の + から Codex とこのモデルで引き継ぐと、起動した新しいペインに拒否の通知が出て、会話は空のまま。「もう一度送る」を押すと通知が消え、`[引継ぎ]` で始まる発言が会話に出て、架空の Codex が返答を足す。
8. 複数ペインがあるタブ（`scratch` など）から開いても、既存タブのペイン数では拒否されず、同じスペースの新しいタブに引継ぎ先を作成できる。

## ペイン名

タブと一覧の 1 段目は、ラベル → エージェント → 端末タイトル → シェルの順に同じ名前を使う。セル見出しは名前を出さない（ブランチ・PR・ファイル・ID・メニューと作成元スペースだけ）。

1. `すべて` から `plain-checkout` の `worker` を開く。ペイン（`w5:p2`）はラベルを持たず、端末タイトルはスペース名と同じ `plain-checkout`。そのセルのタブ列は、この端末タイトルではなく `pi` になる。セル見出しには名前が出ない。
2. 1600px で、`frontend` のタブを `worker` のセルの右端へドラッグして 2 枚にする。`worker` のセルは 1 スペース（`plain-checkout`）、`frontend` のセルは 1 スペース（`acme-dashboard`）なので、タブ列はそれぞれ `pi` と `frontend`（前置きなし）になる（端末タイトルは名前として出ない。セル見出しには名前が出ない）。前置きが出るのは、同じセルのタブに複数スペースが混ざるときだけ。
3. `アクティブ` に切り替える。`plain-checkout` の帯の行が `pi` になり、行の右にタブ名 `worker` が出る。

### 名前を変更する

名前の正は Herdr。ペインのメニューの「ペイン名を変更」から付け直す。入口は一覧の行の「…」と、ペイン詳細ヘッダーの「⋮」で、同じメニューを開く。

1. `acme-dashboard` の `frontend`（`w1:p1`）のメニューから「ペイン名を変更」を選ぶ。入力は現在の名前（`frontend`）で、変えるまで「変更」は押せない。
2. `  画面実装  ` を入れて Enter を押す。ダイアログが閉じ、タブと一覧の名前が `画面実装` になる（前後の空白は除かれる）。
3. 詳細ヘッダーの「⋮」から開き直し、入力を空にして送る。名前が外れ、`pi`（ラベル → エージェントの順）に戻る。
4. 失敗の経路は、`**/api/panes/*/rename` を 502 に差し替えて確かめる。ダイアログは開いたまま入力を保ち、「名前を変更できませんでした。もう一度お試しください。」が出る。確かめたら、差し替えを外す（「データを変える」）。

## アクティブ一覧

1. `アクティブ` を開く。エージェントのいるペインが、待機中も含めて帯ごとに並ぶ。各帯の先頭は親ペインで、状態が変わっても動かない（王冠はそのスペースにエージェントが 2 枚以上いるときだけ出る）。残りは state の順（タブ → ペイン）のままで、状態では並べ替えない。`acme-dashboard` では `frontend`（親・実行中）、`review`、`new`、`api`（完了）の順で並ぶ。`scratch` では `notes`（エージェントなし）が出ず、`folder-trust-saved` などの待機が帯に並ぶ。
2. `acme-dashboard` の帯で `api`（完了）を開き、`一覧へ戻る` で戻る。`api` は `待機` になり、帯の件数から完了が消える。行の位置は動かず、最後に残る。
3. `すべて` に切り替えて、シェルだけのペインと待機のペインがツリーに出ることを確かめる。Herdr に worktree として登録されていない `plain-checkout` も、git 管理下ならシェルではなくリポジトリのアイコンで出る。
4. `すべて` で行の途中までスクロールしてから `アクティブ` に切り替え、`すべて` に戻る。位置はスコープごとに控えられ、上端は行の途中ではなく行の先頭から始まる。
5. `acme-dashboard (checks)` の帯は `review`（待機）1 行になり、`acme-dashboard` の帯とは別に並ぶ。`acme-dashboard (docs)` の `writer` と同じく、スペースごとに 1 つの帯になる。

### 帯からすべてへ移る

1. `すべて` で `acme-dashboard` のリポジトリ束を畳む。
2. `アクティブ` に切り替える。帯の名前・ブランチ・件数を押しても（動かさなければ）何も起きず、`すべて` に切り替わらない。`すべて` へ移れるのは右端の → だけ。
3. → にポインタを載せると、矢印の 32px の枠だけが塗られ、矢印が `accent` になる。名前とブランチは変わらない。
4. `acme-dashboard (docs)` の帯の → を押す。
5. `すべて` に切り替わり、リポジトリ束・`acme-dashboard (docs)` のスペース・代表タブが開き、`docs` の見出しが見える。見出し行には `accent` の枠が付く。一覧の終わりが近くて見出しを上端まで送れないときも、上端で行を半分に切らず、切れていた行の先頭から見せる。
6. 別の行を選ぶ、見出しを開閉する、`アクティブ` に切り替えると、枠が消える。

### 行のメニュー

各行の右端の「…」から、ツリーと同じペインのメニューを開く。メニューを開くだけでは、行の選択と既読は変えない。

1. `アクティブ` を開く。`scratch` の `folder-trust` 行の「…」を押す。メニューが開き、同じスペースに 7 枚（エージェント 6 枚 + `notes` のシェル）あるため最後の項目が「ペインを閉じる」になる。行は開かず、選択も変わらない。
2. 「ペインを閉じる」を選ぶと、要対応の確認ダイアログが出る。キャンセルでメニューも確認も閉じ、行は残る。
3. `acme-dashboard (docs)` の `writer` 行の「…」を押す。同じスペースに `quickstart`（`w2:t2`）がいるので「ペインを閉じる」になる。`quickstart` の行の「…」から先に閉じる（待機なので確認は出ない。Claude の会話の手順は閉じる前に済ませる）。`writer` が最後のペインになり、「エージェントを終了」と「最後のペインとスペースは残します」が出る。`writer` は要対応なので、確認すると Herdr が終了を拒否し、ダイアログに失敗が出る（失敗表示の経路）。
4. `scratch` の `folder-trust` 行の「…」からペインを閉じると、閉じた行だけが消え、帯は残りのエージェントで残る。完了した行を開いて離れたときの既読は、従来どおり行を開いた場合だけ進む。
5. 終了できる経路は「エージェントの終了」の手順で `scratch` の `folder-trust-saved` だけを残し、`アクティブ` のその行の「…」から「エージェントを終了」を選ぶ。確認すると、その帯が `アクティブ` から消え、`すべて` ではスペースとシェルが残る。
6. PC 幅では、ポインタを載せた行・選択中の行だけ「…」が出る。390px では常に出る。狭い行ではタブ名、次に時刻が省かれ、名前と 44px の操作領域が残る。

### 経過時間と終了時刻

時刻は BFF が持つ。一覧の右端は、実行中が経過、完了と待機が終了時刻（時:分）になる。

1. `アクティブ` を開く。`acme-dashboard` の `frontend`（実行中）の右端が、開いた時点から増える経過（`3s`、`1m 4s` など）になる。
2. `frontend` の終了時刻を作る。終了時刻は `working` から `done` へ移ったときにだけ記録し、フィクスチャで `done` を作る入力は `/done` だけ。`frontend` を開いて入力欄に `/done` と入れると、停止ボタンではなく送信ボタンになる（停止は入力が空のときだけで、文字・添付・引用があれば実行中への追加指示の送信になる）。そのまま送って一覧に戻ると、`frontend` が `完了` になり、右端が経過から終了時刻（時:分）に変わる。入力欄を使わない場合は `POST /api/panes/w1:p1/input` に `{"text":"/done","submit":true}` を直接送っても同じになる。
3. 再読み込みしても同じ終了時刻が残る。起点と終了時刻は状態ディレクトリの `pane-times.json` にあり、BFF の再起動でも状態が一致する間は引き継がれる。
4. localStorage を共有しない別のブラウザ（シークレットウィンドウなど）で `アクティブ` を開くと、同じ終了時刻になる。経過は 1 秒の位相で揺れるので、比べるのは固定値の終了時刻にする。
5. `frontend` の行は比べ終わるまで開かない。開いて離れると既読が進んで `待機` に戻り、行の状態が変わる。

## ファビコンと親マーク

ファビコンは、スペースの左端にいる最初のエージェント（親）の完了と、全エージェントの要対応・作業中を見る。タイトルは `HWC` のまま変えない。

1. `アクティブ` を開く。`acme-dashboard` の `frontend` と、`scratch` の `folder-trust` に王冠の親マークが付く。`acme-dashboard (checks)` はエージェントが 1 枚だけなので付かない。
2. `すべて` に切り替え、同じ王冠がツリーのペイン名の横に出ることを確かめる。
3. `frontend` を開く。詳細の見出しに王冠が出る（1 枚表示でも分割セルでも、ブランチかリポジトリ名の横）。同じスペースの `shell` の見出しには出ない。`checks` の `review` にも出ない。
4. `link[rel="icon"]` を調べる。PNG のリンクが残り、SVG の `href` が `data:image/svg+xml,` で始まる。fixture では `writer` と `folder-trust` が `blocked` なので、点は赤になる。SVG favicon を持たないブラウザは PNG でアイコンを出す。
5. `document.title` が `HWC` のままであることを確かめる。

## 一覧の並べ替え

`すべて` の束の並びは Herdr のワークスペース順で、ネイティブ Herdr と同じ。並べ替えは応答を待たずに、操作した直後に動く。

1. `すべて` を開く。`acme-dashboard`（リポジトリ束）、`scratch`、`sandbox`（重複した 2 スペースの束）が並ぶ。
2. `scratch` の見出しを長押しする（PC は見出しを少しドラッグする）。掴んだ束のカードが破線の青い枠で囲まれ、見出しは読める濃さのまま中身が淡くなり、指の近くに束の名前が出る。落とし先の境界に「ここに移動」の線が出る。破線はカードの角丸に沿う。ラベルは指の反対側に出て、追従するガイドと重なっても手前に残る。
3. `acme-dashboard` の上へ落とす。落とした直後に `scratch` が新しい位置へ動くアニメーションが見え、先頭へ移る。架空 Herdr の並びも変わり、反映されたときにもう一度動くことはない。
4. `acme-dashboard` の見出しにフォーカスし、`↓` を押すと 1 つ下がる。`↑` で戻る。
5. 同じ位置へ落としても通信しない。`アクティブ` に切り替える。並びを変えていなければ、同じ Herdr の順で帯が並ぶ。
6. 失敗時は `/api/workspaces/move` に 502 を返して確かめる。束はいったん落とした位置へ動き、応答が返ると元の位置へ滑って戻る。上部に「並べ替えを保存できませんでした。」が出る。
7. 動きを減らす設定（`prefers-reduced-motion: reduce`）では、落とした後のアニメーションが出ないことを確かめる。

### アクティブの帯を並べ替える

アクティブ一覧の帯の順は Herdr の並びではなく、hwc が持つ読み順。順は BFF の状態ディレクトリに残り、全端末で同じになる。

1. `アクティブ` を開く。並べ替えていなければ、帯は Herdr の順（`acme-dashboard` の 3 スペース、`scratch`、`plain-checkout`）で並ぶ。
2. 先頭の帯の見出しを長押しする（PC は見出しを少しドラッグする）。その帯の行だけが淡くなり、帯の見出しは読める濃さのまま、指の近くに帯の名前（PR があればタイトル）が出る。落とし先の境界に「ここに移動」の線が出る。リポジトリ名と PR のチップはリンクなので、そこからは掴まない（押すとリンクが開く）。
3. `scratch` の上へ落とす。帯が行ごと新しい位置へ動くアニメーションが見え、動いた帯はしばらく影で浮かぶ。
4. 同じ位置へ落としても通信しない。
5. 再読み込みする。並びは変わらない。`localStorage` を共有しない別のブラウザ（シークレットウィンドウなど）で `アクティブ` を開いても同じ順で、片方で並べ替えるともう片方も読み直さずに同じ順へ変わる。
6. `すべて` に切り替えても、ツリーの並びは Herdr のままで変わらない。`すべて` で並べ替えても、`アクティブ` の順は変わらない。
7. 並べ替えた後にワークツリーを作る。新しい帯は並びの末尾に入る。
8. 失敗時は `/api/active-order` に 500 を返して確かめる。帯はいったん落とした位置へ動き、応答が返ると元の順へ滑って戻る。上部に「並べ替えを保存できませんでした。」が出る。
9. `prefers-reduced-motion: reduce` では、落とした後のアニメーションが出ない。

### メニューから先頭へ移動

1. `すべて` を開き、先頭以外の束の見出しメニューを開く。「先頭へ移動」があり、先頭の束のメニューには出ない。
2. 押すとメニューが閉じ、その束が先頭へ 220ms で滑り、動いた束はしばらく影で浮かぶ。`アクティブ` の並びを変えていなければ、`アクティブ` でも同じ先頭にある。
3. `アクティブ` の帯のアイコンから開くメニューには「先頭へ移動」が無い（並べ替えはドラッグで行う）。`すべて` の `acme-dashboard (checks)` の見出しメニューから押すと、同じリポジトリの `acme-dashboard` と `acme-dashboard (docs)` も束ごと先頭へ上がる。
4. 一覧を下までスクロールしてから押すと、先頭へ寄せて移動先の帯が見える。
5. 失敗時は `/api/workspaces/move` に 502 を返して確かめる。束はいったん先頭へ動き、応答が返ると元の位置へ戻って「並べ替えを保存できませんでした。」が出る。
6. `prefers-reduced-motion: reduce` では滑らないが、位置は先頭へ変わる。

### 応答を待つ間の更新を確かめる

並べ替えは操作した時点の意図を一覧に重ねて描き、応答が返した版のスナップショットを描いたら外す。何を待たせるかで確かめる順が変わるので、分けて見る。

演出は `run-code` で `Element.prototype.animate` を包み、`data-order-key` を持つ要素の呼び出しだけを記録する。並びは `[data-order-key]` の DOM の順で見る。削除やタブのアニメーションの `animate` は `data-order-key` を持たないので混ざらない。

1. 要求を BFF へ送る前に止める。`page.route` のハンドラで約束を待ってから `route.continue()` する。その間に別のスペースを閉じる（`POST /api/workspaces/w5/close`）。操作の直後に 1 回だけ演出し、閉鎖では並べ替えの演出が増えず、動かした束は意図した位置に留まる。解放して反映されても演出は増えない。
2. 同じく止めている間に、落とし先の束の先頭スペースを閉じる。意図を捨て、サーバーの並びへ滑って戻る。解放後の応答は 404 で、失敗が出る。
3. `アクティブ` で先頭の帯を末尾へ落とし、止めている間に帯を増やす（エージェントのいないペインで `POST /api/panes/w7%3Ap1/create-tab` に `{"agent":"pi"}`）。増えた帯は意図を重ねた末尾の手前に入り、演出は出ない。保存の後は確定した順（増えた帯が末尾）へ、位置が変わる帯だけが滑る。
4. 応答を SSE より先に返す。ハンドラで `{ ok: true, version: <いまの版 + 1> }` を `route.fulfill` で返し、要求は `setTimeout` の後に `page.request.post` で BFF へ送る。SSE が届くまで意図を保ち、届いた後も演出は増えない。
5. スナップショットの適用を保留させる。CDP の `Animation.setPlaybackRate`（`0.2`）で削除のアニメーションを遅くし、`acme-dashboard (checks)` をメニューから削除する。`[data-removal="leave"]` が出ている間に `scratch` を `↑` で動かす。移動の応答が返っても、保留が解けるまで DOM の並びは意図を重ねたままで、解けた後に演出は増えない。削除 API を直接呼ぶとこの保留を通らないので、画面から削除する。
6. 別の端末を模して `PUT /api/active-order` を直接呼ぶ。一覧は新しい順で描き直され、演出は出ない。
7. 止めている間に、動かした束へメンバーを足す（`plain-checkout` に `POST /api/workspaces/w5/create-worktree`）。続けて無関係なスペースを足す（`scratch` の下にフォルダを作り、`POST /api/panes/w3%3Ap1/create-space` に `{"path":"<フォルダ>"}`）。束は増えたメンバーごと意図した位置に留まる。
8. 止めている間に、別の端末を模して落とし先の束の中を並べ替える（`scratch` を `↑` で `acme-dashboard` の前へ動かし、`POST /api/workspaces/move` に `{"workspaceIds":["w4"],"beforeWorkspaceId":"w1"}`）。応答までは `scratch` が束の前に留まる。解放後は Herdr が入れた位置（`w4` の後ろ）に従い、束の後ろへ滑る。
9. 移動の応答を約 45ms 後の 502 で返す（`route.fulfill`）。動かしたブロックの `getBoundingClientRect().top` を毎フレーム記録し、初回の演出の途中から跳ねずに元の位置へ戻ること（フレーム間の差が演出 1 回分の幅に収まる）を見る。

## 重複したスペース

Herdr ネイティブの `workspace.create` は同じディレクトリでも新しいスペースを作る。hwc は同じ
パス・同じラベルのスペースを 1 つの場所に束ね、余分なスペースを閉じる入口を出す。
fixture の `sandbox` は同じ場所を指す 2 スペースで、どちらもシェルだけ。

1. `すべて` を開く。`sandbox` が 1 行にまとまり、名前の横に `2` の札、副題が `2 ペイン`、右端にシェルの記号が出る。
2. `sandbox` の見出しを開く。代表スペースのシェルペインと、`スペース 2` の見出しが出る。
3. `スペース 2` の見出しの先頭アイコンからメニューを開く。「スペースを閉じる」を選び、確認で「実行中のエージェントも終了するが、チェックアウトのファイルは残る」ことを確かめる。
4. 閉じると `sandbox` の束が 1 スペースに解け、`2` の札が消える。残ったスペースは通常の 1 スペースとして見える。他にスペースがあるので、メニューの「スペースを閉じる」は残る。
5. 代表スペースを閉じた場合も、残ったスペースが代表になる。
6. `アクティブ` にはシェルだけなので `sandbox` は出ない。重複の整理は `すべて` で行う。

## スペースを閉じる

最後の 1 つを除いて、どのスペースもメニューの一番下から閉じられる。
フォルダは残るので、`ワークツリーを削除` とは別の項目として扱う。

1. `すべて` を開き、`acme-dashboard`（リポジトリ本体）の見出しメニューを開く。`新しいワークツリー` の下に、危険色の「スペースを閉じる」がある。
2. 選ぶと確認ダイアログが出て、スペースのパス、実行中のエージェントも終了すること、チェックアウトのファイルは残ることが分かる。取り消すと何も変わらない。
3. `scratch`（git 管理外）のメニューにも「スペースを閉じる」がある。
4. `acme-dashboard (docs)`（linked worktree）のメニューには「スペースを閉じる」が出ず、「ワークツリーを削除」だけが出る。
5. 最後の 1 つのスペースでは項目が出ない。fixture は常に複数のスペースを持つため、この規則は `src/client/select.test.ts` と `src/server/app.workspace-lifecycle.test.ts` で確かめる。

## ワークツリー作成

スペース見出しの先頭アイコンから開くメニューで作るワークツリーは、次の手順で確かめる。

1. `acme-dashboard`（リポジトリ本体）の見出しの先頭アイコンを押してメニューを開き、「新しいワークツリー」を選ぶ。
   ダイアログの見出しが「新しいワークツリー」になる。
2. モデルとエフォートを選んで「作成して起動」を押すと、架空 Herdr にリンクされたスペースが 1 つ増え、hwc が
   その root pane を開く。ダイアログはワークツリーと root pane ができるまでで閉じ、起動は裏で続く。
   開いた直後は本文がスケルトン、入力欄はエージェント仕様で送信ボタンがスピナーのまま、入力を待つ。
   シェルの起動コマンドや Pi の TUI の途中、空状態は出ない。数秒で入力欄と会話（空状態を含む）に
   一度で切り替わる（[起動](adr/agent-launch.md)）。
   入力欄のモデル表示は起動時の指定で補われる（[起動](adr/agent-launch.md)）。
3. linked worktree（`acme-dashboard (docs)`）の見出しのメニューには「新しいワークツリー」が無い。
4. スペースのメニューに「新しいペイン」は無い。ペインはペイン見出しの「…」メニューから作る
   （作業はワークツリーで行うので、スペースのメニューからの押し間違いを無くす）。
   「新しいワークツリー」のアイコンは `+` ではなくワークツリーの記号で、ペインの「新しいペイン」（`+`）と見分けられる。
   4 ペインのタブを持つスペースでも「新しいワークツリー」は押せる。
   4 枚のタブは既存のダイアログで 2 枚追加して用意してよい。
5. 起動失敗は、モデルに `@demo/start-fails` を選んで作成すると確かめられる。ワークツリーと
   root pane は残り、ペインの入力欄の上に起動失敗の行と「再試行」「シェルとして使う」が出る。
   下書きは残り、「シェルとして使う」で `$ コマンドを入力` のシェルに切り替わる。
6. 失敗の表示は、ブラウザのリクエスト差し替えで確かめる（手順は下の「応答を差し替える」）。
   `worktree_create_failed`（502）と `worktree_operation_in_progress`（409）は `canRetryWorktree` が true で、
   入力を残したまま「キャンセル」「作成して起動」が出る。結果不明として `UNKNOWN_NOTICE` になるのは
   `timeout` / `failed` / `herdr_unavailable` だけ。`worktree_open_failed`（502）は、チェックアウトは
   作成されたがスペースを開けなかった失敗で、`canRetryWorktree` が false なので「閉じる」だけになる。
   文言は「チェックアウトは作成されましたが、スペースを開けませんでした。Herdr のワークツリーを確認してください。」
7. Herdr の worktree 情報を持たない `plain-checkout` でも、メニューに「新しいワークツリー」が出る。
   シェルを選んで作成すると root pane が開き、一覧には `plain-checkout` の配下に新しいワークツリーが増える。
   起点の登録情報は架空 Herdr が補い、BFF の状態では `managed: true` に変わる。事前登録の操作は挟まない。
   非 git の `scratch` と linked worktree のメニューには作成項目が出ない。
8. 作成したスペースのラベルは `worktree-<呼び名>` だが、`すべて` と `アクティブ` の見出しと、そのメニューの
   見出しは `worktree-` を落とした `<呼び名>` で出る（PR が付いた帯は PR のタイトル）。メニューのブランチ行は
   `worktree/<呼び名>`、パス行は `…/worktrees/worktree-<呼び名>` と全文のまま。先頭アイコンの読み上げ
   （`worktree-<呼び名> のメニュー`）もフルの名前。

### 作ったペインの位置

hwc が作ったペインは、一覧の見える位置へ一度だけ送る。動かす量は行が端に接する分だけで、すでに見えている行では動かない。

1. 900px 以上、一覧がスクロールする高さ（1024×700 など）で `すべて` を開き、一覧を先頭まで戻す。
   `acme-dashboard` の見出しメニューからワークツリーを作る。作成後、一覧は新しい行まで動き、
   ワークツリーの見出しと行が見える。行は選択中の面（現在行）になっている。
2. `frontend` のペイン見出しから「新しいペイン」を作る。新しい行がすでに見えているので、
   一覧は動かない（スクロール位置が変わらない）。
3. 390×667 など、新しい行が一覧の外に来る高さで `すべて` を開く。見出しメニューから
   ワークツリーを作る。作成後は詳細が開くので一覧はまだ動かない。`一覧へ戻る` を押すと、
   一覧はその行の下端が一覧の下端に接する位置から始まり、行が見えている。
4. 同じ高さで `アクティブ` を開いてワークツリーを作る。起動が終わって行が現れるのを待ち、
   `一覧へ戻る` を押す。一覧は新しい帯の行が見える位置まで動く。
5. 1280×900 の `アクティブ` で一覧を少し下へスクロールし、見えている帯のメニューから
   「… に新しいペイン」を作る。上へ送るときは、作成した行が貼り付いた帯の下に見える
   （行の中央が帯に覆われない）。
6. 1280×560 の `すべて` の位置を 0 にし、`アクティブ` に切り替えてシェルのペインを
   帯のメニューから作る（`アクティブ` はシェルを並べないので行が無い）。
   `すべて` に戻しても、位置は 0 のままで動かない。

## 分割ビューとセルのタブ

PC の分割は、セル（グループ）ごとのタブと方向つきの二分木で持つ。`hwc-split-view` には `{ current, layout }` を保存し、葉は `{ kind: "leaf", id, tabs, active }`、全体は最大 4 セル。開いたタブは木から導出し、MRU は持たない。

1. 1600px で `frontend` を開く。セルは 1 枚でセル枠は出ない。上端が 44px のタブ列、その下が見出しになる。タブ列は `frontend` 1 つで、タブの面が選択中。見出しにはペイン名・種類アイコン・現在のスペースが出ず、ブランチ `feat/empty-state`・PR `#481`・ファイル・ID・メニューが出る。
2. `checks` の `review` を一覧から開く。同じセルのタブ列に `review` が増え、`review` が active になる（セルは 1 枚のまま）。`frontend` のタブを選ぶと active が戻る。active と current はこのセルで一致する。
3. 同じセルの中で、`frontend` を `review` の右半分へドラッグする。並びが入れ替わり、active と current は変わらない。タブ列の隙間へ落とすと、同じ位置へ入り、移したタブが active かつ current になる。
4. `review` をそのセルの**右端**へドラッグする。ドラッグ中だけ、タブと同じラベルとグリップがポインタの近くに付いてくる。落とすと 1x2 になり、左セルは `frontend`、右セルは `review` の 1 枚になる。current は `review` で、右セルのタブ面だけが濃い。セルに枠は出ず、区切りは 1px の隙間。
5. 左セルの本文を押す。current が `frontend` に移り、左のタブ面が濃く、右の `review` は淡くなる。一覧の current 行も `frontend` になる。
6. 右セルの `review` を、左セルのタブ列の `frontend` の右半分へドラッグする。右セルが空になって畳まれ、1 セルに戻る。タブは `frontend` → `review` の順になり、`review` が active かつ current。
7. もう一度 2 セルにする。`review` を右端へドラッグする。右セルの `review` を左セルの**中央**へドラッグすると、左の末尾へ移り、右セルが畳まれる。中央のプレビューは「ここへ移動」で、アクセント色の枠になる（4 色は無い）。
8. 端への分割を確かめる。一覧の `shell` の行を左セルの下端へドラッグすると、左セルが上下 2 段になる（「下に追加」）。セルの端は親と直交する向きだけが対象になる（親が row なら上下、col なら左右）。同じ向きのネストになる端はプレビューが出ず、落としても何も起きない。
9. 4 セルまで並べられる。2x2 にしてから、まだ開いていないペインの行をセルの端へドラッグしてもプレビューは出ない。中央へ落とすとそのセルの末尾にタブとして入る。タブ数は無制限で、セルのタブ列は横スクロールする。
10. タブの × を押す。active を外すと同じセルの次（末尾なら手前）が active、非 active を外しても active は変わらない。最後のタブを外すとそのセルが畳まれ、隣のセルが広がる。current を外したときは同じセルの後継、セルが消えたら読み順の次のセルの active。次のセルが無ければ current は null になる（PC はグリッドが残り、どのセルもフォーカスされず active タブは淡い面。狭い画面は一覧へ戻る）。タブは幅を詰めながら淡く消え、本文も 180ms で淡く消える。`prefers-reduced-motion` では即時に外れる。ペインは一覧に残り、Herdr 側で動き続ける。ペイン見出しのメニューから閉じた場合も、ペインが消えたスナップショットを待たずに同じアニメーションが出て、終わってから一覧が更新される。
11. 再読み込みする。`{current, layout}` から、セルごとのタブ・active・current が復元される。葉の `id` はタブの増減では変わらない。id の無い保存値は layout を復元し、読み込み時に新しい葉の id を割り当てる。葉が `pane` の旧形式だけは layout を読まず、current の 1 枚のセルで始まる。
12. 1600px で 2 セル（左 `frontend`、右 `review`、current は右）にしてから 390px に縮める。詳細にはフォーカス中の右セルだけが 1 セルとして出て、左セルは状態に残る。右セルのタブ列だけが見え、戻るボタンがその左端にある（接続が正常でないときは右端に接続チップも出る。PC では戻るボタンを出さない）。1600px に戻すと 2 セルが復元され、current も右のまま。
13. 390px の 1 セル表示でも、タブ列は詳細の上端にある。戻るボタンの面はタブのチップと同じ高さ（36px）で、タブ列の上端と下の線から 4px 離れる。面の上下 4px を押しても戻る。戻るを押すと current が null になり一覧へ戻る。一覧から別のセルのペインを開くとそのセルがフォーカスされ、投影が切り替わる。分割の操作は出ない。
14. 一覧の行からも同じ落とし先を使える。行をセルの端へドラッグすると分割、中央へドラッグすると末尾への移動。ドラッグ後の click で一覧の行が開き直らない。`すべて` のツリーのペイン行でも同じ。束の見出しのドラッグは並べ替えのままで、分割のプレビューは出ない。
15. 2x2 で、各セルのタブ列（44px）と見出し（40px）の下に会話と入力欄が残ることを目視する。狭いセルでは入力欄が 1 行に畳まれる（既存の container 判定）。タブ列 + 見出しで会話が潰れる場合は、見出しの詰めを別途検討する。
16. 1600px で左列を上下 2 段、右を 1 セルにする。タブのチップは上下に 4px の余白を持ち、タブ列の下の線に接しない。一覧を開いている間は、左列のタブ列も通常の余白（12px）から始まる。畳むと、左上のセルのタブ列だけが開くボタン（`>`）の右（56px）から始まり、下段のタブ列と右セルのタブ列は通常の余白のまま。タブの上下 4px の余白を押しても、そのタブが選ばれる。

## 委譲の自動分割

別ペインのエージェントが増えると、そのグループ（Herdr のワークスペース）を表示しているセルの隣へ差し込む。差し込み先が無いときは画面を動かさず、右上にトーストを出す。自動分割もトーストも PC だけで働き、狭い画面ではどちらもしない。

1. 1600px で一覧の `acme-dashboard (docs)` から `quickstart`（`w2:p2`）を開き、続けて `frontend`（`w1:p1`）を開く。1 セルに `frontend`（選択中）と `quickstart`（背景）のタブが並ぶ。
2. ページ内で `POST /api/panes/w2:p2/create-tab` に `{"name":"review-bot","agent":"codex"}` を送る。表示中のグループは `frontend` の `acme-dashboard` なので分割されず、タブも増えない。右上に `review-bot` と `acme-dashboard (docs) で起動` のトーストが出る。
3. トーストの本文を押す。トーストが消え、そのセルに `review-bot` のタブが増えて選択される。
4. トーストは 6 秒で自動で閉じる。× でも閉じる。
5. 同じグループを表示しているセルがあれば、そちらへ差し込む。`quickstart` のタブを右端へドラッグして 2 セルにし、左が `frontend`、右が `quickstart` の状態で `POST /api/panes/w2:p2/create-tab` を送ると、右のセルが分割されて `review-bot` が入り、トーストは出ない。
6. 設定の「ペイン分割」の「新しいエージェントをトーストで知らせる」は既定でオン。オフにすると表示中のトーストも消え、オフのまま新しいペインを増やしてもトーストは出ない。再読み込みしても選んだ値が残る（`localStorage` の `hwc-split-prefs`）。
7. 900px 未満では、同じ操作をしても分割されず、トーストも出ない。

## PR のチップ

PR のチップは、1 枚表示と分割セルの見出し、アクティブ帯のワークツリー見出しに出る。見出しはブランチを常に出すので、チップはその右に出る。分割セルは自分のスペースの PR を出すので、同じ PR が並ぶこともあれば、別の PR が並ぶこともある。

1. `acme-dashboard` のペインを狭い画面で開く。見出しは `feat/empty-state` と `#481` になる。
2. `#481` をタップすると `https://github.com/example/acme-dashboard/pull/481` が新しいタブで開く。
3. `acme-dashboard (docs)` のペインは `docs/quickstart` だけで、チップは出ない（見出しに merged は出さない）。
4. 広い画面でも、見出しはブランチ `feat/empty-state` と `#481` を出す。
5. `acme-dashboard` のペインを 1 つ目のセルに、`acme-dashboard (checks)` の `review` を 2 つ目のセルに入れる。1 つ目のセルは `#481`、2 つ目は `#483` になり、それぞれの URL が開く。`checks` のチェックアウトはローカル名 `worktree/review-checks`、push 先は `feat/checks` で、PR は push 先の名前で引いている（ローカル名だけでは `#483` は出ない）。

### 取得の共有

同じスペースの PR は、一覧・メニュー・ペイン詳細で 1 回の取得を共有する（`src/client/pull-request-store.ts`）。鍵はスペース・ローカルブランチ・上流ブランチで、表示する状態は画面ごとの仕様のまま。取得の保留・差し替え・失敗は「応答を差し替える」で作る。

1. Playwright の `requests` で `GET /api/workspaces/*/pull-request` を数える。アプリを開いた直後は、ブランチのあるスペースの数だけ（各 1 回、`refresh` なし）。一覧に出ているペインを詳細で開いても、同じスペースを別のセルに出しても、要求は増えない。
2. `#481` を出したまま、`plain-checkout` の `shell` で `git checkout feat/live` を送る（「ライブ更新」の 2）。対象の集合が変わっても `acme-dashboard` への GET は増えず、`#481` は消えずに残る。増えるのは新しい条件（`plain-checkout`）の 1 回だけ。
3. `plain-checkout` の応答を、判別できる open の架空 PR（例: `#490`）に差し替え、1 回目の取得だけ応答を保留する。その間にブランチをもう一度切り替える（`feat/off-test`）。保留していた前の条件の応答を流しても、新しい条件の表示に `#490` は現れない。`e2e/fake-gh.ts` は `feat/live` と `feat/off-test` のどちらにも PR を返さないので、差し替えないと誤って反映しても気付けない。
4. いったん対象から外れた条件へ戻す。`feat/live` に戻すと、`plain-checkout` の GET が 1 回増えてから表示が決まる（外れた時点で捨てた結果を再利用しない）。
5. 可視復帰の下限は、実際に取得を始めたときだけ進む。`acme-dashboard` を一覧と詳細で開き、30 秒以上たってから `plain-checkout` のスペースを閉じる（残る条件は取得済みなので GET は始まらない）。その直後に可視復帰すると、`acme-dashboard` は `refresh=1` で引き直される。まだ取得を始めていない鍵（detached HEAD だったスペースにブランチが現れた直後など）は引き直しの対象にせず、購読後の初回取得 1 回だけにする。
6. 応答を差し替えて、`refresh=1` のときだけマージ済みを返す。30 秒以上表示したまま（`PULL_REQUEST_REFRESH_MS`）して可視復帰すると、`refresh=1` の要求がスペースごとに 1 回飛ぶ。`アクティブ` の帯は `PR #481（マージ済み）` になり、同じスペースを開いた詳細の見出しから open のチップが消える。
7. 応答を 502 に差し替えて読み込み直すと、そのスペースのチップは出ない。同じスペースのペインを開き直しても GET は増えない（引けないことを PR 無しとして覚える）。30 秒以上あけて可視復帰すると `refresh=1` でもう一度引き、差し替えを外してあればチップが出る。
8. 保留と差し替えを外して再読み込みすると、元の表示に戻る。

## HTML のプレビュー

エージェントが本文で示した HTML は、メッセージの下のチップからプレビューのタブで開く（[ファイルの配信](adr/file-serving.md)）。fixture は `docs/preview/` に HTML・CSS・JS を分けて置いている。

1. `frontend` ペインの最後のメッセージにある `mock.html HTML` のチップを押す。そのペインのセルのタブ列の末尾に `mock.html のプレビュー` が増え、そのセルがプレビューになる。他のセルがあれば、そのまま残る。
2. iframe の `一覧` を押すと中身が切り替わる（`docs/preview/mock.js` が動いている）。枠・余白・色は `docs/preview/mock.css` が当たっている。
3. ペインのタブ（`frontend`）を選ぶと会話に戻り、プレビューのタブはそのセルの末尾に残る。もう一度プレビューのタブを選ぶと戻る。対象ペインをタブから外すと、プレビューのタブも消える。
4. プレビューのタブをそのセルの右端へドラッグすると、プレビューだけのセルができる。左セルは `frontend` の会話と入力欄のまま、右セルがプレビューになり、current は `frontend` に残る。プレビューのタブをもう一度 `frontend` のタブ列へ戻すと 1 セルに戻る。
5. プレビューのタブの ×（PC は hover / focus、モバイルは常時）と中クリックでも閉じられる。ヘッダーの `閉じる` と同じく、タブが消えてペインのタブが選ばれた状態に戻る。
6. モバイル幅では分割できず、開いたプレビューはそのペインのセルに残る。広い画面でプレビューを別セルに分割してから狭めても、対象ペインのセルにプレビューのタブが投影され、会話のタブと切り替えられる。広い画面に戻すと分割は元の位置のまま。
7. 再読み込みするとプレビューは残らない（中身は保存しない）。

### ツリーから開く

1. `frontend` のファイルツリーで `docs/preview/mock.html` を開く。会話の上にプレビューが出て、ヘッダーは `mock.html` になる。
2. 既定はプレビューで、`docs/preview/mock.js` のタブ切り替えが動く。ヘッダー右端の `HTML のソースを表示`（`<>`）を押すと行番号付きのソースに切り替わり、目のアイコンでプレビューに戻る。
3. 別のファイルを開くとプレビューに戻る。`会話に戻る` で閉じる。
4. 390px で `docs/preview/mock.html` を開くとツリーが閉じる。プレビューを表示したまま `ファイル` を押すと、`docs` と `docs/preview` は開いたまま、`mock.html` が選択中の行として戻る（一覧は開き直しで取り直す）。プレビューを閉じると選択は消えるが、展開は残る。

### 本文の行リンクから開く

1. `frontend` の最後のメッセージにある `README.md:12` を押す。新しいタブは開かず、会話の上にプレビューが出る。
2. Markdown でもソース表示で開き、12 行目に帯が付く。`会話に戻る` で閉じると焦点は押したリンクへ戻り、もう一度押すと同じ行が開く。

### 根のラベル

チップの種別欄は、チェックアウトのファイルでは `HTML` のまま、チェックアウト以外の根のファイルでは `HTML · /tmp` のように根を添える。既定の fixture の `mock.html` はチェックアウトにあるので、ラベルは付かない。同じベース名を `/tmp` 側にも置くときだけ、fixture に次を足す。

1. `frontend` の `mock.html HTML` のチップを押す。ヘッダーは `mock.html` で、根のラベルは付かない。
2. `e2e/fixtures/scenario.ts` の `createScenario` で、架空 Herdr の root（`e2e/fake-herdr.ts` の `mkdtemp`）の下、`work/` の外に `mock.html` をコピーする（例: `<root>/tmp-preview/mock.html`）。`work/*` の外に置くのは、他のペインのチェックアウトと解決先が紛れないようにするため。自ペインのチェックアウトの外なので、root 1（`/tmp`）で解決する。
3. fixture のセッションに、その絶対パスを本文に書いた `assistant` のメッセージを 1 通、最後に足す。
4. `bun run e2e:serve` で起動し、`frontend` を開くと、チップが `mock.html HTML` と `mock.html HTML · /tmp` の 2 つになる。ヘッダーは `mock.html · /tmp` になり、iframe の `title` も同じ文字列を含む。
5. 足したメッセージが最後になるので、「HTML のプレビュー」の手順 1 の「最後のメッセージにある」は、その `a7-preview` のメッセージを指すと読み替える。新しいメッセージを `a7-preview` より前に置くなら、この読み替えは要らない。
6. 確認したら fixture の変更は戻す。

### 描けない HTML の案内

HTML が配信できないスクリプトを読み込むと、iframe の上に 1 行の案内が出る。既定の `docs/preview/mock.html` は `./mock.js` だけを読むので出ない。

1. `frontend` の `mock.html` を、チップまたはファイルツリーから開く。案内の行は出ず、iframe の `一覧` の切り替えが動く。
2. 案内を出すには、fixture の `docs/preview/mock.html` の script を配信できない参照に差し替える（例: `<script type="module" src="./mock.ts"></script>`）。開き直すと iframe の上に案内が出て、中身は白いままになる。チャットのチップから開いた場合は、`再読み込み` でもう一度 HEAD を送り、案内は残る。
3. `<script src="./mock.js"></script>` に戻すと、開き直しで案内が消える。CSS と JS の応答自体には案内を出さない。
4. 確認したら fixture の変更は戻す。案内の行が出たままの画面を、他の手順のスクリーンショットに使わない。

`/tmp` は追加根の既定なので、fixture に置いてもチップとプレビューになる（[ファイルの配信](adr/file-serving.md)）。`HWC_PREVIEW_ROOTS` はさらに別の場所を足す設定で、fixture では使わない。追加根の検出と配信は BFF の unit / API テストで確認する。

### 根の外にあるファイルの案内

チェックアウトと `/tmp` の外に書かれた HTML と画像はチップにならず、メッセージの下に 1 行の案内が出る。既定の fixture には置いていないので、確かめるときだけ足す。

1. `e2e/fixtures/scenario.ts` の `createScenario` で、チェックアウトと `/tmp` の外（例: `/var/tmp/hwc-demo/outside/shell-agent.html`）にファイルを作る。
2. fixture のセッションに、その絶対パスを本文に書いた `assistant` のメッセージを 1 通足す。
3. `bun run e2e:serve` で起動し、`frontend` ペインで案内の行を確認する。

確認したら fixture の変更は戻す。案内の行は全メッセージに出る振る舞いなので、既定の fixture に入れると他のスクリーンショットにも写る。

## ワークツリーの概要

一覧のワークツリー見出しには、ブランチの最新 PR のタイトルを出す。チップは open と merged のとき、ツリーのメニューは state を問わない。

1. `アクティブ` を開く。`acme-dashboard` の帯は 1 行目に `Add an empty state to the dashboard` と `#481`、2 行目に `feat/empty-state` が出る。
2. `#481` のリンク先が `https://github.com/example/acme-dashboard/pull/481` であることを確かめる。
3. `acme-dashboard (docs)` の帯は 1 行目に `Write the quickstart guide`、2 行目に `docs/quickstart` が出る。チップは `#482` で、緑色のマージ記号が番号の手前に付く（merged）。
4. `すべて` に切り替える。`acme-dashboard` の見出しの 2 行目が同じタイトルになる。`…` を開くと `PR #481 を開く` があり、リンク先が同じ URL である。
5. `acme-dashboard (docs)` の見出しは、タイトルの手前にマージの記号だけが出る（番号は帯とメニュー）。
6. PR の無い `scratch` の見出しは、今までどおりペイン数だけを出す。

## GitHub のメニュー

スペースメニューの `GitHub ›` から、リポジトリのトップ・Issue 一覧・PR 一覧・Actions を開く。広い画面（900px 以上）は隣のカード、狭い画面は下からのシートになる。`PR #481 を開く` は今までどおり最上位にある。

1. 1280px 幅で `acme-dashboard` の見出しのメニューを開く。`GitHub` にホバーすると右隣にカードが開き、見出しの `GitHub` が親の項目と同じ高さに並ぶ。リンク先は `https://github.com/example/acme-dashboard` と、その `/issues` `/pulls` `/actions`。
2. `GitHub` をクリックしてもカードは開いたまま。もう一度クリックすると閉じる。メニューのほかの項目を押すとカードだけが閉じる。
3. `GitHub` にフォーカスして `→`（または `Enter`）でカードの先頭へ移り、`←` か `Esc` でカードを閉じて `GitHub` へ戻る。もう一度 `Esc` でメニューが閉じ、フォーカスはメニューを開いたボタンへ戻る。
4. 390px 幅で同じメニューの `GitHub` を押すと、下からシートが開く（行は 56px）。`Esc`・背景・閉じるボタンではシートだけが閉じ、メニューは残る。リンクを選ぶと、シートとメニューの両方が閉じる。
5. git 管理外の `scratch` のメニューには、`GitHub` の項目が出ない。

## パスをコピー

一覧のスペースメニュー、ペイン詳細の右端メニュー、ファイルツリーの行のメニューに、パスをコピーする入口がある。

1. `acme-dashboard`（リポジトリ本体）の見出しのメニューを開く。ラベルの下に、ブランチ `feat/empty-state` と `…/work/acme-dashboard` が出る。コピーアイコンを押すと絶対パス全文がクリップボードに入り、メニューは開いたままになる。
2. `acme-dashboard (docs)` のメニューは、ブランチ `docs/quickstart` の下に、リポジトリのルートではなく `…/work/acme-dashboard-docs` を出す。`acme-dashboard (checks)`（linked worktree）のメニューのブランチ行は、帯の省略表示と違い、`worktree/review-checks` を `worktree/` 付きの全文で出す。名前が幅に収まらないときは `…` で切らずに折り返す。
3. `scratch`（git 管理外）のメニューは、ブランチ行を出さず、先頭ペインの cwd に落ちた `…/work/scratch` だけを出す。
4. ペイン詳細を開き、右端の「…」を開く。ペイン ID の下に「スペースのパスをコピー」があり、押すとそのペインのスペースのパスが入る。
5. ファイルツリーを開き、フォルダの行の右端の「…」を開く。フォルダ名の下に末尾が `/` の絶対パスが出て、コピーアイコンでその文字列が入る。同じメニューの `新しいスペース` は、そのフォルダを作業ディレクトリにしたスペースの作成ダイアログを開く。
6. ファイルの行の「…」を開くと、同じ見出しで末尾が `/` でない絶対パスが出て、コピーできる。メニューの項目はコピーだけで、`新しいスペース` は無い。

## ライブ更新

Herdr がイベントを出さない cwd とブランチを、可視中だけ取り直して追う（[Herdr 連携](adr/herdr-socket.md)）。既定は 3 秒で、設定の「ライブ更新」から変えられる。

1. `scratch` の `notes` を開き、ファイルツリーを開く。根が `…/work/scratch` で、実ファイルが無いので「空のディレクトリ」と出る。入力欄に `cd <root>/work` を送る（`<root>` は起動ログの `hwc e2e fixture:` のパス）。何もせずに 4 秒ほど待つと、ツリーの一覧が `acme-dashboard` / `acme-dashboard-checks` / `acme-dashboard-docs` / `plain-checkout` / `sandbox` / `scratch` に入れ替わり、一覧の `scratch` のスペースメニューのパスも `<root>/work` に変わる（再読み込みはしない）。
2. `plain-checkout` の `shell` を開き、`git checkout feat/live` を送る。4 秒ほどで、ペイン見出しと一覧の行のブランチが `feat/live` に変わる。上流が無いので数字は出ない。
3. 設定の「ライブ更新」を開き、「オフ」を選ぶ。設定の一覧に戻ると行の値が「オフ」になっている。`shell` で `git checkout feat/off-test` を送っても、5 秒待ってブランチは `feat/live` のまま。
4. 「3 秒」に戻すと、その場で取り直してブランチが `feat/off-test` に変わる。設定の行の値も「3 秒」に戻る。
5. 設定を閉じて再読み込みしても、選んだ間隔が残る（`localStorage` の `hwc-live-update`）。

## detached HEAD からの復帰

メインチェックアウトが detached HEAD になると、ブランチが読めず、フェッチ・プル・GitHub リンク・PR のリンクが消える。メニューで理由を出し、デフォルトブランチへ戻せることを確かめる（[git と GitHub](adr/git-github.md)）。既存のスペースはどれもブランチを前提にしているので、手順の中で `plain-checkout` を detached にする。

1. `plain-checkout` の `shell` を開き、`git checkout --detach` を送る。4 秒ほどで、一覧の行のブランチが消える。`plain-checkout` のスペースメニューを開くと、`HEAD がブランチから外れています` の注記と `デフォルトブランチに切り替え` が出る。
2. `acme-dashboard (checks)`（linked worktree）のメニューにはブランチがあるので、注記も切り替えも出ない。
3. `plain-checkout` のメニューで `デフォルトブランチに切り替え` を押す。実行中は `切り替えています…` になり、成功するとメニューが閉じる。次の状態でブランチが `main` に戻り、注記と切り替えは消える。再起動コマンドは動かない。
4. `<root>/git-state.json` の `plain-checkout` の項目に `"orphanHead": true` を足し、`shell` に `git checkout --detach` を送って再び detached にする。メニューの `デフォルトブランチに切り替え` を押すと、切り替えずに `HEAD のコミットがどのブランチにもありません。切り替えると取り残されます。` が出て、ブランチは外れたまま。

## 一覧の足元の利用枠

足元は左に名前、右に設定の歯車、その間に利用枠の 1 行（アイコンと 2 本の棒。月枠を持つ OpenCode Go だけ 3 本）を置く。値は BFF が各 CLI から取り、SSE の状態（`usage`）で届く。コミットハッシュと「接続済み」は足元に出ない（revision は設定で見られる）。取得の方針は [docs/adr/usage-sources.md](adr/usage-sources.md)。

E2E で値が出るのは、取得元（reader）がある Claude・Codex・OpenCode Go・Antigravity。応答は `<root>/usage/` の `claude-auth.json`・`claude-usage.txt`・`codex-account.json`・`codex-rate-limits.json`・`agy-auth.json`・`agy-usage.json`・`opencode-go-usage.json`・`opencode-go-status.json`（`<root>` は起動ログの `hwc e2e fixture`）と、OpenCode の `<root>/opencode/opencode.db`（SQLite の `credential` 表）にあり、毎回読み直す。`sqlite3` は無いので、`opencode.db` は `bun -e 'import { Database } from "bun:sqlite"; new Database(process.argv[1]).run(process.argv[2])' <root>/opencode/opencode.db "<SQL>"` で書き換える。`<root>/usage/calls.log` には、偽の Claude・Codex・Antigravity・OpenCode Go が応答した利用枠の呼び出しが 1 行ずつ残る（OpenCode Go は `opencode-go <path>`）。取得が起きたかは、この行数で確かめる。Claude の `claude-usage.txt` は、実機の `/usage` の `result` を写した文章で、`Current session` と `Current week (all models)` の 2 行のほかに、直近の要求数やスキル名の行がある（値は架空）。Antigravity の `agy-usage.json` は、実機の `/usage --output-format json` を写した JSON で、`gemini-5h`・`gemini-weekly` と、`reset_time` が epoch の `3p-5h`・`3p-weekly` が並ぶ。`response` の TSV は読まない対象で、bucket と食い違う値（5%）が入っている。`gemini-5h` は残り 0.7931（約 20.7% 使用）、`gemini-weekly` は残り 0.3412（約 65.9% 使用）で、広げた行リストとシートの数値は切り捨てて `20%` と `65%` を出す。足元の棒は切り捨てず、20.69% と 65.88% の幅で塗る。OpenCode Go の `opencode-go-usage.json` は、実機（OpenCode 2.4.4）の応答と同じ形（`status` が `ok` 以外のときの `percent` は未確認）の `usage.rolling`（12.5%）・`weekly`（47%）・`monthly`（83%）で、`monthly` は月枠。`percent` は百分率で、棒は 12.5%・47%・83% の幅、数値は `12%`・`47%`・`83%`。`opencode-go-status.json` の `{"status": 200}` を書き換えると、架空サービスがその HTTP ステータスで返す（3xx は `"location"` も付ける）。架空サービスは、`opencode.db` の `credential` のキー（`E2E_OPENCODE_GO_KEY`）と一致する素の `Authorization` だけを通し、違えば 401 を返す。

1. 接続して最初のスナップショットを受けると、足元に Claude・Codex・Antigravity・OpenCode Go のアイコンと、それぞれ棒が出る（OpenCode Go だけ 3 本、ほかは 2 本）。Claude は上が 41%、下が 63%。Codex の上の棒は破線で、下の棒は 28%。Antigravity の棒は、上が 20.69%、下が 65.88% の幅で塗られる（数値にすると `20%` と `65%`）。OpenCode Go の棒は、上が 12.5%、中が 47%、下（月）が 83% の幅で塗られ、下だけ橙になる（数値にすると `12%`・`47%`・`83%`）。`calls.log` に `claude auth status`、`claude /usage`、`codex account/read`、`codex account/rateLimits/read`、`opencode-go /inference/go/v1/usage`、`agy models`、`agy /usage` が 1 回ずつ記録される。`agy models` は `agy /usage` より先に記録される。新しいペインのモデル候補（`agy models`）は、`calls.log` に記録されない。
2. 900px 以上で 1 行を押すと、アイコン列が上向きの矢印へフェードで入れ替わり、その場で行リストが上へ伸びる。列の見出しは「5 時間」「週」、Claude は `41%` と `63%`、Codex の 5 時間は `なし`、週は `28%`、Antigravity は `20%` と `65%`、OpenCode Go は `12%` と `47%`。OpenCode Go の行の下に、見出しも文字も付けない 1 行が足され、5 時間と週の 2 列ぶんの長さの棒（83%、橙）と `83%` が出る（月を持たない提供者には出ない）。行リストの下に `たった今取得`（時間が経てば `5分前に取得`）と `更新` が出る。棒や数値にカーソルを載せると、`週：あと 4日23時間でリセット` のような吹き出しが出る（足した 1 行の吹き出しは `月：…`）。もう一度押すと閉じる。
3. 900px 未満の一覧で 1 行を押すと、下からシートが出る。プロバイダーごとのカードに 5 時間と週の使用率、棒、リセットまでの時間が並び（Codex の 5 時間は `なし`、`上限なし`）、OpenCode Go のカードだけ月が 3 つ目として下の段に折り返し、下に取得時刻と `更新` がある。開いたまま数秒待っても、シートは開き直さず焦点も動かない。`Esc` かシートの外を押すと閉じ、焦点は 1 行へ戻る。幅 320px でも 1 行は歯車に重ならず、歯車の左端を押すと設定が開く。
4. 手動の更新は、前回の試行から 60 秒空くまで取らない。`更新` を押すと、押したことが分かる最短の時間だけボタンがスピナー付きの `更新中…` になり、その間は押せない。`更新中…` が `更新` に戻ってから、`codex-rate-limits.json` の `usedPercent` を書き換えてすぐ `更新` を押しても、値は変わらず、`calls.log` も増えない。60 秒以上空けて押すと、値が変わり、`calls.log` が 7 行増える（Codex の 2 行と、Claude の `claude auth status`・`claude /usage` の 2 行と、OpenCode Go の 1 行と、Antigravity の `agy models`・`agy /usage` の 2 行）。自動（接続し直す・画面が見える状態へ戻る・自分がオンにして保存できた後）は、前回の試行から 15 分空くまで取らない。この確認は、応答を書き換えてから、間隔を空けて操作する。
5. 画面が見える状態へ戻ったときの取得は、ブラウザで `document.dispatchEvent(new Event("visibilitychange"))` を発火し、`POST /api/usage/refresh` が `{"mode":"auto"}` で 1 回送られることで確かめる（`window.fetch` を差し替えて数える）。`document.visibilityState` を `hidden` にして発火すると、送られない。設定でオフ→オンにしたときも、オンにして保存できた直後に 1 回だけ送られ、オフにしたときと、保存に失敗したときは送られない。
6. 取得に失敗したときは、前回の値が薄く残る。`codex-rate-limits.json` を退避して間隔を空けて `更新` を押すと、Codex の行の値（5 時間は `なし`、週は `28%`）は変わらず薄くなる。シートでは、カードに `取得に失敗` が出る。ファイルを戻して間隔を空けて `更新` を押すと、通常の表示に戻る。起動前から読めないときは、アイコンが薄く、棒が空で数値が `—` になる。
7. 未認証は足元に出ない。`codex-account.json` を `{"account": null, "requiresOpenaiAuth": true}` に書き換えて、間隔を空けて `更新` を押すと、Codex が足元から消える（前回の値も残らない）。`{}` のように外枠を壊すと、未認証ではなく失敗になり、前回の値が薄く残る。
8. リセット時刻を過ぎた枠は、古い値を出さず `—` になる。`codex-rate-limits.json` の `resetsAt` を過去の Unix 秒にして取得し直すと確かめられる。
9. 使用率の色は、`usedPercent` を書き換えて取得し直して確かめる。70% 以上で橙、90% 以上で赤、100% は `上限`。上位の枠が尽きていると、下位の枠の棒は使用率によらず赤になり、数値はその枠自身の段階の色のまま残る（12% の数値は黒のまま）。`opencode-go-usage.json` の `usage.monthly.percent` を `100` にすると、OpenCode Go の週（`47%`）と 5 時間（`12%`）の棒が赤くなり、足元の 3 本も赤くなる。シートの note は `月の上限で停止` になり、`あと 20日` は月の列にだけ残る。行の吹き出しは `5 時間：月の上限で停止`、`週：月の上限で停止`。`usage.weekly.percent` を `100` にすると、5 時間の棒だけが赤くなり、月の棒はそのまま。塗りが 0% でも分かるよう、止められている棒は空の側（トラック）も停止の色に寄る（`usage.rolling.percent` を `0` にしても 5 時間の棒が赤く見える）。枠の無い枠（`なし`）と、リセット時刻を過ぎた枠（`—`）は止めず、停止理由も出さない（`codex-rate-limits.json` の `rateLimits.primary.usedPercent` を `100` にすると、Codex の 5 時間は `なし` のままで、吹き出しも `上限なし`）。リセット時刻を過ぎた枠は止めないので、`usage.monthly.resetsAt` を過去にすると赤は消える。
10. 数値の向きを残りにすると（[利用枠の表示設定](#利用枠の表示設定)）、足元の棒は満ちた量が `100 − 使用率` になり、広げた行リストとシートの列見出しは `5 時間 残り` と `週 残り`（OpenCode Go のシートの月は `月 残り`）になる。数値は `100 − usedPercent` を切り上げる。`usedPercent` を 69.6・89.6・99.6・100 にして取得し直すと、使った量では `69`・`89`・`99`・`上限`、残りでは `31`・`11`・`1`・`上限`。色は向きによらず、69.6 は通常、89.6 は橙、99.6 と 100 は赤。`なし`・`—`・リセットまでの時間は向きによらず同じで、足元の 1 行には数値が出ないので見出しも付かない。
11. 接続が途切れている間は、1 行の代わりに接続の状態が出る。`/api/events` の応答を 503 に差し替えて再読み込みすると `再接続中` になる。シートを開いたまま途切れた場合は、シートが閉じて `再接続中` が出る。つながり直してもシートは開き直さない。
12. Claude の取得に失敗したときは、Claude だけが前回の値のまま薄くなり、シートのカードには `取得に失敗` が出る。`claude-usage.txt` を `Current session` と `Current week (all models)` を含まない文章（`Total cost: $0.00` など）に書き換えて、間隔を空けて `更新` を押すと確かめられる。2 行のうち片方だけを消しても同じで、消えた枠が `なし` になることはない。元に戻して間隔を空けて `更新` を押すと、通常の表示に戻る。
13. Claude が未接続のときは、足元に出ない（前回の値も残らない）。`claude-auth.json` を `{"loggedIn": false}` に書き換えるか、`{"loggedIn": true, "authMethod": "api_key"}` のように `claude.ai` 以外の認証にして、間隔を空けて `更新` を押すと、Claude が足元から消える。`calls.log` には `claude auth status` だけが増え、`claude /usage` は増えない。`authMethod` を消す、`claude-auth.json` を JSON でない文章にする、のどちらかでは、未接続ではなく失敗になり、前回の値が薄く残る。
14. Claude の認証が切れたときは、失敗として前回の値が薄く残り、`claude /usage` は増えない。`claude-auth.json` の `loginExpiresAt` を過去の日時にして、間隔を空けて `更新` を押すと確かめられる。`loginExpiresAt` を消すか読めない値にすると、期限切れとは決めず `/usage` まで取る。
15. Claude のリセット時刻が読めない行は、使用率だけが出て、吹き出しは `5 時間：リセット時刻は不明` のようになる。`claude-usage.txt` の `resets ...` を消して、間隔を空けて `更新` を押すと確かめられる。使用率の `N% used` が読めない行は、失敗になる。
16. Antigravity の取得に失敗したときは、Antigravity だけが前回の値のまま薄くなり、シートのカードには `取得に失敗` が出る。`agy-usage.json` の `gemini-5h` の `window` を `"daily"` に書き換える（`gemini-5h` と `gemini-weekly` は、`window` が読めないと失敗）、`gemini-5h` の `remaining_fraction` を消す（5 時間枠の bucket があるのに読めない）、`groups` を空にする（どちらの枠も無い）、`gemini-5h` の bucket を入れた group の `buckets` を配列でなく `{"entry": {...}}` にする（読めない group は「枠なし」にせず失敗）のいずれかにして、間隔を空けて `更新` を押すと確かめられる。元に戻して間隔を空けて `更新` を押すと、通常の表示に戻る。
17. Antigravity が未接続のときは、足元に出ない（前回の値も残らない）。`agy-auth.json` を `{"signedIn": false}` に書き換えて、間隔を空けて `更新` を押すと、Antigravity が足元から消える。`calls.log` には `agy models` だけが増え、`agy /usage` は増えない。このとき新しいペインのモデル候補も、実機と同じく取れなくなる。`{"signedIn": true}` に戻して間隔を空けて `更新` を押すと、値が戻る。
18. Antigravity の枠は bucket の有無で決まる。`gemini-5h` と `3p-5h` の bucket を `agy-usage.json` から消して取得し直すと、5 時間が `なし` になり、週は変わらない。`gemini-weekly` の `reset_time` を epoch（`1970-01-01T00:00:00Z`）や `soon` に書き換えると、週の使用率だけが出て、吹き出しは `週：リセット時刻は不明` になる。同じ window の bucket を `gemini-` で始まる別の `id` で足すと、使用率の高いほうが出る。
19. OpenCode Go のキーが架空サービスに通らないときは、失敗として前回の値が薄く残る。`opencode.db` の `credential` のキーを `update credential set value = json_object('type', 'key', 'key', 'other')` で別の文字列に書き換えるか、`opencode-go-status.json` を `{"status": 401}` や `{"status": 500}` にして、間隔を空けて `更新` を押すと、OpenCode Go だけが薄くなり、シートのカードに `取得に失敗` が出る。元に戻して間隔を空けて `更新` を押すと、通常の表示に戻る。
20. OpenCode Go が未認証のときは、足元に出ない（前回の値も残らず、取得も起きない）。`credential` の行を無効にする（`update credential set active = 0`）か、`type` を `key` 以外にする（`update credential set value = json_object('type', 'oauth')`）か、`key` を空にして（`json_object('type', 'key', 'key', '')`）、間隔を空けて `更新` を押すと、OpenCode Go が足元から消える。`calls.log` に `opencode-go` の行は増えない。`opencode.db` ファイルごと消すのは未認証ではなく設定の不備で、失敗として前回の値が薄く残り、取得も起きない。`value` を JSON でない文字列にしても同じく失敗になる。
21. OpenCode Go の契約が無い・期限切れのときは、足元に出ない（前回の値も捨てる）。`opencode-go-status.json` を `{"status": 403}` にして、間隔を空けて `更新` を押すと、OpenCode Go が消える。`{"status": 200}` に戻して間隔を空けて `更新` を押すと、値が戻る。
22. リダイレクトは追わない。`opencode-go-status.json` を `{"status": 302, "location": "/inference/go/v1/elsewhere"}` にして、間隔を空けて `更新` を押すと、`calls.log` に増えるのは `opencode-go /inference/go/v1/usage` の 1 行だけで、`/inference/go/v1/elsewhere` は記録されず、OpenCode Go は失敗として薄く残る。追うと、架空サービスがリダイレクト先で 200 を返すので、`/elsewhere` の行が増えて値が通常の表示に戻ってしまう。
23. OpenCode Go の応答の形が変わったときは、失敗になる。`opencode-go-usage.json` を `{"usage": {"rolling": {"percent": "12"}, "weekly": {"percent": 47}}}`（`percent` が数でない）、`{"usage": {}}`、`{"usage": {"monthly": {"percent": 83}}}`、`{"usage": {"rolling": {"percent": 12}, "weekly": {"percent": 47}, "monthly": {"percent": "83"}}}`（月の `percent` が数でない）のどれかに書き換えて、間隔を空けて `更新` を押すと、OpenCode Go が薄くなる。`weekly` を消す（`null` にしても同じ）と週が `なし`、`rolling` を消す（同）と 5 時間が `なし` になり、残った枠は変わらない。`monthly` を消す（同）と、足元の棒は 2 本になり、行リストの下の 1 行とシートの月も出ない（`なし` にはならない）。`resetsAt` を消すか読めない値にすると、使用率だけが出て、吹き出しは `5 時間：リセット時刻は不明` になる。
24. 本物のキーを本物の URL へ送らないための起動の防御は、`e2e/opencode-usage-env.ts` が持ち、欠け方ごとの拒否を `bun run test`（`e2e/opencode-usage-env.test.ts`）が確かめる。起動で確かめるには、`e2e/serve.ts` の `opencodeUsageEnv` に渡す引数の `url` か `dbPath` を一時的に `undefined`（または本物の `https://opencode.ai/inference/go/v1/usage`）に書き換えて `bun run e2e:serve` を実行する。`hwc ready` を出さず（BFF を import せず）に終了コード 1 で終わり、ポートは待ち受けられず、架空サービスにも HTTP は届かない。確かめたら書き換えを戻す。
25. 最新の取得に失敗したプロバイダーのアイコンには、足元の 1 行と広げた行リストで、右下に赤い警告の三角が付く。前回の値が薄く残っていても、警告は薄くならない。足元の `利用枠` ボタンの名前には、失敗したプロバイダーが入る（`利用枠（取得に失敗: OpenCode Go）`）。シートのカードの `取得に失敗` にも三角が付く。手順 19 の 401 で確かめ、元に戻して間隔を空けて `更新` を押すと、すべて消える。

## 利用枠の表示設定

足元に利用枠を出すプロバイダーは、設定の「利用枠」でプロバイダーごとにオンとオフを切り替える。契約していないものを切るための設定で、CLI が入っているかとは関係なく選べる。全端末で共通で、状態ディレクトリの `usage-providers.json` にあり、E2E では起動のたびに全部オンから始まる。画面は SSE の状態（`usageProviders`）を読むだけで、保存の応答は使わない。足元に値が出るのは取得元のあるプロバイダーだけ（[一覧の足元の利用枠](#一覧の足元の利用枠)）。

数値の向き（使った量 / 残り）だけは端末ごとの好みで、ブラウザの `localStorage`（`hwc-usage-direction`）に置く。BFF には送らず、状態も変わらない。全プロバイダーに同じように効く。

1. 設定の一覧に「利用枠」があり、現在値は `4 / 4`（オンの数 / 全体）。開くと Claude・Codex・Antigravity・OpenCode Go の順にスイッチが並ぶ（Pi は無い）。
2. Codex をオフにすると、足元の 1 行から Codex が消える。一覧の現在値は `3 / 4`。再読み込みしても、オフのままになる。同じセッションで別のタブも開いておくと、再読み込みしなくても、そちらの足元が同じように変わる。オンに戻すと、残っていた値がすぐ出る。前回の試行から 15 分以内なら取り直さず、`calls.log` は増えない。
3. 値が出ているプロバイダーが複数あるときは、オフにしたものが足元の 1 行にも、広げた行リストにも、狭い画面のシートにも出ず、残りで幅を等分する。行リストは、行の数だけ高さが縮む。この確認は、Claude か Codex の片方をオフにして行う。オンに戻した値は、前回の試行から 15 分以内なら取り直さずにすぐ出る。
4. すべてオフにすると、利用枠の 1 行が足元から消え、名前と設定の歯車だけが残る。
5. 保存に失敗したときは、スイッチを元のままにして `設定を保存できませんでした。` を出す。ブラウザの `fetch` を差し替えて `PUT /api/usage-providers` を 500 にすると確かめられる。次に保存できたとき、メッセージは消える。
6. 保存中は、すべてのスイッチが押せない。Codex の `PUT` だけを 12 秒遅らせて押すと、同じ画面でも、設定を閉じて開き直した後でも、保存が済むまでスイッチはロックされたままになる。済むと反映され、ロックが外れる。保存が失敗で終わったときも、開き直した画面に `設定を保存できませんでした。` が出る（`PUT` を 9 秒後に 500 で返すと確かめられる）。次に保存できると消える。保存の応答は状態に使わないので、反映は別タブの足元と同じ SSE の状態で確かめる。
7. SSE が使えない間は、スイッチが押せない。`/api/events` だけを 503 にして再読み込みすると、足元は `再接続中` になり、設定の利用枠は全スイッチがロックされて `接続が切れている間は変更できません。` が出る。押しても `PUT` は送られない。つながり直すとロックが外れる。
8. 設定の利用枠の下に「数値の向き」があり、`使った量` が選ばれている。既定のままなら、足元・広げた行リスト・シートは今までと同じ見え方。`残り` を選ぶと、足元の棒、広げた行リストの数値と見出し、狭い画面のシートの数値と見出しが、設定を閉じなくてもすぐ切り替わる（Codex の週が 28% なら `72%`）。`使った量` に戻すと元の見え方になる。
9. 向きは再読み込みしても保たれる。同じ状態でも、別のブラウザ（別の端末の代わり。別の Playwright セッションで PIN を入れて開く）では `使った量` のまま。`PUT /api/usage-providers` は送られず、SSE が使えない間（手順 7）も切り替えられる。
10. 最新の取得に失敗したプロバイダーの行には、名前の隣に警告の三角と `取得に失敗` が出る（足元の利用枠の手順 19 の 401 で起こす）。足元と同じ状態を読むので、元に戻して取り直すと消える。そのプロバイダーをオフにすると、足元と同じく失敗の表示も出なくなる。

## MCP の有効無効

設定の「MCP」で、hwc が提供する MCP ごとにオンとオフを切り替える。いまは `hwc` の 1 つで、既定はオフ。全端末で共通で、状態ディレクトリの `mcp.json` にあり、E2E では起動のたびにオフから始まる。画面は SSE の状態（`mcp`）を読むだけで、保存の応答は使わない。スイッチが開閉する入口は [MCP の入口](#mcp-の入口)。

1. 設定の一覧の「再起動」の下に「MCP」があり、現在値は `0 / 1`（オンの数 / 全体）。開くと `hwc` の見出しとスイッチ（オフ）があり、その下に「このサーバーが提供する MCP です。」で始まる注記が出る。見出しの名前の下は `ツール 4 件`。その下に「呼び出し履歴」がある（[呼び出し履歴](#mcp-の呼び出し履歴)）。
2. `hwc` をオンにすると、一覧の現在値は `1 / 1`。再読み込みしても、オンのまま。別のブラウザ（別の端末の代わり。別の Playwright セッションで PIN を入れて開く）で設定の「MCP」を開いておくと、再読み込みしなくても、そちらのスイッチと一覧の値が同じように変わる。オフに戻すと `0 / 1`。
3. 保存に失敗したときは、スイッチを元のままにして `設定を保存できませんでした。` を出す。ブラウザの `fetch` を差し替えて `PUT /api/mcp` を 500 にすると確かめられる。次に保存できたとき、メッセージは消える。
4. SSE が使えない間は、スイッチが押せない。`/api/events` だけを 503 にして再読み込みすると、`接続が切れている間は変更できません。` が出て、押しても `PUT` は送られない。503 の応答ではブラウザが再接続しないので、差し替えを外して再読み込みするとロックが外れる。

### MCP のツール一覧

設定の「MCP」は、提供するツールを読み取り専用で入れ子に並べる。定義は入口の `tools/list` と同じもので、BFF が `GET /api/mcp/tools` で返す（[MCP](adr/mcp-server.md)）。有効無効にかかわらず見える。

1. `hwc` は、名前の下に `ツール 4 件`、左に矢印がある。見出しを押すと、名前の頭にそろえて字下げされた `delegate`、`delegate_reply`、`launch_agent`、`list_roles`（等幅）が順に出て、もう一度押すと畳まれる。入れ子に線は無い。
2. `delegate` を押すと、説明が全文、改行を残して出る（スキルの一覧と違い 3 行で切らない）。もう一度押すと閉じる。スイッチを押しても、開閉の状態は変わらない。
3. スイッチがオフのとき 4 つのツール名の文字は薄く、オンにすると通常の濃さに戻る。「無効」の札は出ない。
4. `GET /api/mcp/tools` を `{"hwc":[]}` に差し替えて開き直す（Playwright の `page.route`）と、件数の代わりに `ツールなし` が出て、矢印は無く、押せない。名前の頭は `ツール 4 件` のときと同じ位置。500 に差し替えると `ツールを読み込めません`。
5. 幅 390px と 1280px、ライトとダークで、字下げと文字の色が崩れない。Pi の詳細の「グローバルスキル」は、これまでどおり説明を 3 行で畳んで開閉する。

## MCP の入口

`POST /mcp`（Streamable HTTP）は `/api/*` の外にあり、PIN の代わりに、設定の「MCP」のスイッチで開閉する（[MCP](adr/mcp-server.md)）。架空 Herdr はエージェントを起動しない。curl で入口を叩き、起動引数は架空ペインの出力で確認する。

1. スイッチがオフの間、`initialize` を送ると 403 `{"error":"mcp_disabled"}` が返る。`GET /mcp` は 405 で、`Allow: POST` が付く。
2. PIN で入って設定の「MCP」をオンにすると、Cookie なしの `initialize` が 200 で返り、`serverInfo.name` は `hwc`、`protocolVersion` は要求した版（`2025-06-18`）のまま。`tools/list` は `delegate`、`delegate_reply`、`launch_agent`、`list_roles` の 4 つを返す。`id` の無い `notifications/initialized` は 202 で、本文は空。
3. `Origin` ヘッダを付けると、オンのままでも 403 `{"error":"forbidden_origin"}`。
4. 未知のメソッド（`server/discover`）は、200 で `error.code` が `-32601`。
5. 本文が JSON でなければ 400 で `-32700`。配列（バッチ）は 400 で `-32600`。
6. スイッチをオフに戻すと、次の呼び出しから 403 になる。BFF の再起動は要らない。

## MCP の委譲と返却

`tools/call` の `delegate` と `delegate_reply` は、`X-Hwc-Pane` ヘッダのペインを呼び出し元として、`target` のペインへ送る（[MCP](adr/mcp-server.md)）。agy のヘッダなしの呼び出しは後述。架空 Herdr の `w1` は本体チェックアウト、`w2` と `w4` は linked worktree、`w3` は worktree でない。スイッチをオンにして、Cookie なしで叩く。

1. 呼び出し元 `w1:p1` から `w1:p5`（同じスペース）、`w2:p2`（本体 → linked）、`w4:p1` へ送ると、`isError` なしで `{"sent":true,...}` が返る。本文の前置きは、ユニットテストで確かめている。
2. 呼び出し元 `w2:p2`（linked）から `w1:p5`（本体）へは送れる。`w4:p1`（linked 同士）へは `edge_denied`。`w1:p1` から `w3:p2`（worktree でないスペース）も `edge_denied`。
3. `isError: true` で `code` を返し、何も送らない場合は次のとおり。自分自身は `self_target`、存在しないペインは `pane_not_found`、エージェントのいないペインは `no_agent`、応答待ちの相手（`w2:p1`）は `target_blocked`。
4. `X-Hwc-Pane` と `_meta` のどちらもないか、ヘッダが存在しないペインを指せば `caller_unknown`。`target` か `prompt` が空なら `invalid_arguments`。
5. `delegate` の `reply` は、省略・`true`・`false` のどれでも `{"sent":true,...}` が返る。`"false"`（文字列）、`null`、`0` は `invalid_arguments`。案内の有無は、ユニットテストで確かめている。
6. `delegate_reply`（`target`・`status`・`body`）を呼び出し元 `w2:p2` から `w1:p1` へ、`status` を `completed` でも `blocked` でも送ると、`{"sent":true,...}` が返る。親が作業中（`working`）でも送れる。
7. `delegate_reply` の辺と拒否は、`delegate` と同じ規則。`w4:p1` から `w2:p2`（linked 同士）と、`w1:p1` から `w3:p2` は `edge_denied`、自分自身は `self_target`、存在しないペインは `pane_not_found`、応答待ちの `w2:p1` は `target_blocked`、呼び出し元を特定できなければ `caller_unknown`。`status` が `completed` と `blocked` 以外、`body` が空か空白だけ、`target` が無ければ `invalid_arguments`。
8. スイッチをオフにすると、`tools/call` も 403 になり、何も送られない。
9. 確認ダイアログの出ている相手には送らない。`scratch`（`w3`）の呼び出し元 `w3:p1`（シェル）から、同じスペースの `pi-trust`（`w3:p5`）と `folder-trust-saved`（`w3:p3`）へ `delegate` を呼ぶと、状態は `idle` のままだが、`isError: true` で `target_blocked` が返り、何も送られない。メッセージは「相手は確認ダイアログ（信頼確認・承認・質問）を表示している」で始まる。`delegate_reply` も同じ。`w3:p5` の「信頼して続行」で確認を消すと、同じ `delegate` が `{"sent":true,...}` で返る。確かめになるのはこの 2 つだけ。`claude-trust`（`w3:p14`）は、fixture が `blocked` のため、確認の判定の前に、状態で断られる（メッセージは「承認や質問への回答を待っている」）。別のスペースの `w1:p1` からは、辺が無く `edge_denied`。

## MCP の起動

`tools/call` の `launch_agent` は、`X-Hwc-Pane` ヘッダのペインと同じスペースに新しいタブを作り、委譲ロールの構成か、呼び出し元と同じエージェント（Claude・Antigravity・Pi）の起動既定で起動する（[MCP](adr/mcp-server.md)）。架空 Herdr は起動に応答するだけで、エージェントは動かない。スイッチをオンにして、Cookie なしで叩き、タブの増減は PIN で入った `GET /api/state` で確かめる。

1. 呼び出し元 `w1:p1`（Pi）で、`arguments` を `{"name":"確認"}` にして呼ぶと、`isError` なしで `{"launched":true,"target":"w1:p6","agent":"pi","role":null,"note":"role の指定が無いので、…"}` が返る（ペイン ID は、そのときの状態で変わる）。`w1` に新しいタブが 1 つ増え、`確認` という名前の Pi のペインが 1 つ入る。`arguments` を省略しても、`{}` でも起動する。
2. 呼び出し元 `w2:p1`（Claude）なら増えるのは `w2` のタブで、`agent` は `"claude"` が返り、`w1` は変わらない。
3. 返ったペイン ID を `target` にして、`delegate` を呼び出し元 `w1:p1` から送ると、`{"sent":true,...}` が返る。
4. `list_roles` は、設定の「委譲ロール」の名前と使いどころを順に返し、プロンプトは含まない。画面で編集すると、次の呼び出しに反映される。
5. `{"role":"レビュー"}` で呼ぶと、`note` なしで `"role":"レビュー"` が返り、タブ名は `レビュー` になる。呼び出し元と違うプロバイダーのロールは、そのプロバイダーが起動する。プロンプトに改行を含むロールでも起動でき、端末出力の起動引数に `--append-system-prompt-file`（Pi は `--append-system-prompt`）と `<root>/state/system-prompts/` のパスが出る。ロールの有無にかかわらず、Herdr の最小のノートを含むファイルが渡る。
6. 設定に無い名前（`{"role":"設計"}`）でも起動し、`"role":null` と、求めた名前と使えるロールを含む `note` が返る。
7. `isError: true` で `code` を返し、何も作らない場合は次のとおり。呼び出し元を特定できなければ `caller_unknown`。呼び出し元が差し込み未対応のエージェントやシェル（例: `w1:p2` のシェル、`w1:p3` の Codex）なら `unsupported_agent`。`name` か `role` が文字列でない、または `name` が 80 文字を超えるなら `invalid_arguments`。
8. スイッチをオフにすると、`launch_agent` も 403 になり、タブは増えない。
9. モデルと effort は引数に無く、ロールか起動既定を使う。Herdr に断られたときや起動に失敗したときの返し方は、ユニットテストで確かめている。
10. ノートの出し分けは、PIN で入った状態で `POST /api/panes/w1:p1/create-tab` に `{"agent":"claude"}` を送り、返った `paneId` の `GET /api/panes/<paneId>/output` の起動引数を見る。MCP を ON にしていると `--mcp-config` と `--append-system-prompt-file` が出て、そのパスの `<root>/state/system-prompts/` のファイルに `list_roles` と `--wait` の行が入る。OFF にして同じ操作をすると `--mcp-config` が消え、ファイルから `list_roles` の行だけが消える（ハッシュが変わるのでパスも別になる）。
11. Codex と OpenCode のノートは、手順 10 と同じく PIN で入った状態で `POST /api/panes/w1:p1/create-tab` に `{"agent":"codex"}` を送り、返った `paneId` の `GET /api/panes/<paneId>/output` の起動引数を見る。`--config developer_instructions="You are running inside a Herdr pane. …"` が 1 行で出て、改行は `\n` のエスケープになっている。MCP の ON / OFF で変わらず、`list_roles` は含まない。
12. `{"agent":"opencode"}`（モデルなし）でも同じ GET で、起動引数が `--session ses_e2e_<n>` になる。架空サービス（接続情報は、起動ログに出る `<root>` の下の `opencode/service.json`、`opencode:e2e-only` の Basic 認証）の `GET /api/experimental/session/ses_e2e_<n>/instructions/entries` が、キー `hwc-herdr` で同じノート（`list_roles` なし）を返す。モデルを指定した起動でも同じになる。
13. 返却の経路は、委譲の戻り値の `reply` と、起動のしかたで決まる（[MCP](adr/mcp-server.md)）。スイッチをオンにして、Cookie なしで `delegate` を呼び出し元 `w1:p1`（Pi）から送る。fixture の `w1:p3`（hwc の外で起動した Codex）へは、`{"sent":true,"agent":"codex","reply":"unavailable","note":"…返却は頼んでいません…"}` が返り、送った本文に返却の案内は付かない。
14. PIN で入った状態で `POST /api/panes/w1:p1/create-tab` に `{"agent":"codex"}` を送り、返った `paneId` の `GET /api/panes/<paneId>/output` の起動引数に、`--config mcp_servers.hwc.url="http://127.0.0.1:31000/mcp"`・`env_http_headers`・`enabled_tools=["delegate_reply"]`・`default_tools_approval_mode="approve"` が出る。そのペインへの `delegate` は `"reply":"asked"` で返る。スイッチをオフにして起動し直した Codex には引数が出ず、そのペインへの `delegate` は `unavailable` になる。
15. `{"agent":"opencode"}` で作ったペインへの `delegate` は `"reply":"asked"` で返る。案内の 1 行は shell のコマンドで、架空 Herdr は送った本文を端末出力に写さないので、コマンドは `<root>/state/mcp-reply/` のヘルパーで確かめる。`<bun の絶対パス> <ヘルパー> <返す側のペイン ID> w1:p1 completed`（案内の 1 行に出るコマンドと同じ形）に、ヒアドキュメントで引用符・バックスラッシュ・改行を含む本文を渡すと、`{"sent":true,"target":"w1:p1",…}` が出て終了コード 0 になる。存在しないペイン ID（`w9:p9`）を返却先にすると、`{"sent":false,"code":"pane_not_found",…}` が出て終了コード 1 になる。
16. 手順 14・15 で作った Codex と OpenCode のペインから、`delegate` を呼び出し元として送ると、`isError: true` で `code` が `unsupported_agent` になり、何も送らない。同じペインから `delegate_reply` を送ると届く。

## agy からの MCP

1. MCP が OFF の状態で、PIN を通り `POST /api/panes/w3:p1/create-tab` に `{"agent":"agy","model":{"provider":"agy","id":"beam-small"},"effort":"low"}` を送る。返ったペインの `GET /api/panes/<paneId>/output` に `--add-dir <root>/state/agy-plugins/<ハッシュ>` と `--model beam-small-low` が出て、`--settings` の許可ルールは付かない。渡したディレクトリの `.agents/plugins/hwc/` に `plugin.json` と `rules/AGENTS.md`（`list_roles` の無い Herdr ノート）があり、`mcp_config.json` は無い。
2. ON にして同じ起動をすると、`--add-dir <root>/state/agy-plugins/<ハッシュ>`（別ハッシュ）と `--settings` の許可ルールが出る。渡したディレクトリの `.agents/plugins/hwc/` に `plugin.json`・`mcp_config.json`・`rules/AGENTS.md`（`list_roles` 入りの Herdr ノート）があり、`mcp_config.json` の `tools` のキーは `tools/list` の名前と一致する。
3. Cookie と `X-Hwc-Pane` なしで `tools/call` を送る。`params._meta` に `{"antigravity.google/conversation_id":"<AGY_CHAT_SESSION>"}` を足す。ID は `e2e/fixtures/scenario.ts` の定数（`w3:p6`）。`delegate` と `delegate_reply` を `w3:p12` に送ると `sent: true`、自分（`w3:p6`）への委譲は `self_target` になる。
4. 同じ `_meta` で `launch_agent` に `{"role":"レビュー"}` を送ると、`w3` にロールの構成で起動する。ロールを省くか存在しない名前を送ると、呼び出し元と同じ `agy` が起動既定で起動し、`note` が返る。Antigravity プロバイダーでプロンプトを持つロールを指定すると、渡したプラグインの `rules/AGENTS.md` 先頭にそのプロンプトが入る。

架空 Herdr では agy 自体は動かない。実 CLI ではプラグインの読み込みと許可、会話 ID の一致、未信頼フォルダの確認画面、`launch_agent` が応答するまでの時間を別に確認する。

## MCP の呼び出し履歴

設定の「MCP」の下に、hwc が受けた `tools/call` を新しい順に並べる（[MCP](adr/mcp-server.md)）。記録は `<root>/state/mcp/calls.jsonl` にあり、500 件を超えると古いものから消える。状態ではないので、SSE ではなく、開いたときと見出しの行の「更新」を押したときに `GET /api/mcp/calls` を読む。

1. スイッチをオンにして、Cookie なしで `delegate` を呼び出し元 `w1:p1` から `w1:p5` へ送り、続けて呼び出し元 `w2:p2`（linked worktree）から `w4:p1`（別の linked worktree）へ送る。設定の「MCP」の下の「呼び出し履歴」が `2 件` になる。開くと新しい順に `delegate → w4:p1` が `失敗（edge_denied）` で呼び出し元 `w2:p2`、`delegate → w1:p5` が `成功` で呼び出し元 `w1:p1`、それぞれ時刻と送った本文の文字数が出る。
2. 本文の先頭が出る。120 文字で切り、改行は空白に畳み、2 行までで畳む。`delegate_reply` なら `blocked` などの `status` が、`launch_agent` なら `role` と `name` が出る（`role` を省いたときは `ロールなし / <name>`、`name` を省いたときは `role` だけ）。
3. 「更新」を押すと、その間に増えた記録が出る。開いたまま別の `tools/call` を送っても、押すまで件数は変わらない。読み込み中は `読み込み中`、押した直後も同じで、済むと件数に戻る。
4. `initialize`、`tools/list`、未知のツール名（`echo`）、スイッチをオフにした後の `tools/call` では件数が増えない。
5. `_meta` の agy の会話 ID（`w3:p6`）で `delegate` を送ると、呼び出し元は解決後のペイン ID `w3:p6` で出る。どのペインにも解決できない会話 ID なら `呼び出し元不明` になる。
6. `<root>/state/mcp/calls.jsonl` に 501 行を書いて開き直すと、`500 件` で、いちばん古い 1 行は出ない。行の `at` を昨日にすると、時刻が `M/D HH:MM` になる。
7. `GET /api/mcp/calls` を 500 に差し替えて開き直すと `呼び出し履歴を読み込めませんでした。` が出て、「更新」を押すと戻る。
8. 幅 390px と 1280px、ライトとダークで、時刻・ツール名・結果が 1 行に収まり、横スクロールしない。長い `role` やペイン ID は折り返す。

承認で止まった試行はサーバーに届かないので、記録にも載らない。取りこぼしは実 CLI で確かめる。

## 委譲ロール

設定の「委譲ロール」は、`launch_agent` が起動する構成を持つ（[MCP](adr/mcp-server.md)）。状態ディレクトリの `delegate-roles.json` にあり、E2E では起動のたびに初期の 2 つから始まる。

1. 設定の一覧の「MCP」の下に「委譲ロール」があり、現在値は `2 件`。開くと「実装」「レビュー」に `初期` の札が付き、2 行目は `Claude · 既定（CLI の既定）`。MCP がオフの間は、下に `MCP の hwc がオフなので、いまは使われません。編集はできます。` が出る。
2. 「レビュー」を開くと、バーは「ロールを編集」で、名前は入力欄でなく文字。プロバイダーは `Claude`（下に `初期値`）・`Antigravity`・`Pi`・`Codex`・`OpenCode` で、3 つと 2 つの 2 段に並ぶ（幅 390px でも名前がほかのボタンに重ならず、選んだ面は押したボタンに付く）。別のプロバイダーを選んでも印は Claude に残る（追加したロールには付かない）。無変更の間は「保存」と「初期値に戻す」が押せない。モデルが既定の間は、エフォートを選べない。
3. モデルを選ぶと、エフォートを選ぶまで保存できない。保存すると一覧の 2 行目にモデルと effort の札が出て、プロンプトを入れたロールには `· プロンプトあり` が付く。
4. 「初期値に戻す」はフォームを戻すだけで、「キャンセル」で保存済みの値が残る。
5. 「ロールを追加」では、名前が空の間は「名前から作る」と「保存」が押せない。既存の名前を打つと `同じ名前のロールがあります。` が出る。プロバイダーを切り替えると、モデルとエフォートは既定に戻る。
6. 追加したロールには「削除」があり、確認ダイアログを挟む。
7. `GET /api/agents` を差し替えて Claude を未導入にすると、プロバイダーの `Claude`（下に `未導入`）が選べない。
8. 候補に無いモデルを `PUT /api/delegate-roles` で入れると、そのモデルを選んだまま `このモデルは、いまの候補にありません。` が出る。
9. 一覧の「書き出す」を開くと、JSON のテキストと「ファイルに保存」「コピー」「閉じる」が出る。`ファイルに保存` で `hwc-delegate-roles.json` がダウンロードされ、中身は画面のテキストと同じ。
10. 「取り込む」でそのファイルを選ぶと、テキスト欄に中身が入り、いまのロールとの差分が自動で出る。`roles` に `調査` を足したファイルなら `追加: 調査` が出て、「取り込む」で一覧が 3 件になり、`3 件のロールを取り込みました。` が出る。
11. 貼り付けでも同じ。JSON を貼り付けて「確認」を押すと差分が出る。並び順だけが違うファイルでは `並び順が変わります。` が出る。
12. 壊れた JSON や初期のロールが欠けた JSON を選ぶと、理由が出て「取り込む」は出ず、保存済みのロールは変わらない。
13. 候補に無いモデルを含む JSON を選ぶと `いまの候補に無いモデル: … は、そのまま取り込みます。` が出て、取り込み後もモデルと effort は変わらない。
14. 幅 390px でも書き出し・取り込みができ、横スクロールしない。
15. 一覧の行を長押しまたはドラッグして移動先へ落とすと並び替わる。「初期」の付くロールも動かせ、設定を開き直しても順序が残る。行を短く押すと編集画面が開き、上下キーでも 1 件ずつ移動できる。
16. `PUT /api/delegate-roles` を 500 に差し替えて並び替えると、元の順序のまま「保存できませんでした。」が出る。

## 一覧に出すモデル

設定のエージェント詳細で、一覧に出すモデルをプロバイダーごとに選ぶ（[起動](adr/agent-launch.md)）。全端末で共通で、状態ディレクトリの `model-allowlist.json` にあり、E2E では起動のたびに制限なしから始まる。Pi の候補には、プロバイダーが 2 群になるよう `PI_EXTRA_MODELS`（`workshop` の 2 件）を足してある。ほかのエージェントの候補は増えない。

1. 設定の「Pi」を開くと、既定モデルの下に「一覧に出すモデル」があり、「すべてのモデルを一覧に出しています（7 件）。」が出る。スイッチはオフ。
2. スイッチをオンにすると `0 / 7 件を一覧に出します。` になり、`example`（5 件）と `workshop`（2 件）の 2 群が開いて、「すべて」と「1 つ以上選んでください。」が出る。この間は「保存」を押せない。
3. `workshop` の `drafter` だけを選ぶと `1 / 7` になり、既定に `example/beam-small` があれば「非表示にすると起動できなくなる設定があります: エージェントの既定。」が出る。検索欄に `draft` と入れると `workshop` の 2 行だけになり、群は開いたまま。
4. 「保存」を押すと保存され、再読み込みしても `1 / 7` のまま。既定モデルの候補を開くと `workshop/drafter` だけになる。委譲ロール「実装」を Pi の `example/beam-small` にしていると、ロールの編集画面で「このモデルは、いまの候補にありません。」が出る。
5. ダイアログで `workshop/draft-large` を選び、別端末相当の `PUT /api/model-allowlist` で `workshop/drafter` だけを許可してから「作成して起動」を押すと、`create-tab` の時点で 400 `model_not_allowed` になり、タブは増えない（起動予定のモデルを `deferStart` で先に検査する）。直接 `POST /api/panes/w1:p1/create-tab` を叩いても同じ。MCP をオンにして `launch_agent` を呼んでも `isError` で `code` が `model_not_allowed` になり、タブは増えない。
6. 「元に戻す」でスイッチが保存済みの状態に戻る。スイッチをオフにして「保存」を押すと制限が外れ、モデルの候補が 7 件に戻る（`model-allowlist.json` から `pi` の項目が消える）。
7. `GET /api/model-allowlist?agent=pi` は、絞る前の候補（`models`）と保存済みのキー（`allowed`）を分けて返す。`GET /api/models?agent=pi` は絞った候補だけを返す。候補を読めないときは `models` が `null` になり、保存済みのキーは変更できる。
8. `PUT /api/model-allowlist` に空の配列や形の違うキーを送ると 400 で、保存済みの値は変わらない。応答を 500 に差し替えると「保存できませんでした。」が出て、スイッチは元のまま。

## 一覧の開閉

広い画面（900px 以上）だけの操作。一覧を閉じる `<` と開く `>` は背景を持たず、触れたときだけ面が出る。

1. 一覧の先頭の行（絞り込みの左）に `一覧を閉じる` がある。押すと一覧が左へ畳まれ、詳細の左上（タブバーの左端）に `一覧を開く` が出て、焦点がそちらへ移る。`Enter` で押すと一覧が開き、焦点は `一覧を閉じる` へ戻る。
2. 畳んでいる間、左上のセルのタブ列は `一覧を開く` の右から始まる（左余白 56px）。一覧を開くと通常の余白（12px）に戻り、畳む・開く動きに合わせて動く。
3. ファイルツリーを開いていても、`一覧を開く` はツリーの行に隠れず、ツリーの行にも重ならない。
4. 畳んだ状態で再読み込みしても畳んだまま（`localStorage` の `hwc-sidebar-collapsed`）。900px 未満では `一覧を閉じる` も `一覧を開く` も出ない。

## 一覧と詳細の切り替え

900 CSS px 未満は一覧と詳細を 1 画面ずつ切り替え、以上は両方を並べる。

1. 390px で一覧のペインを開くと、一覧は隠れて詳細だけになる。`一覧へ戻る` で一覧だけに戻る。
2. ブラウザのズームなどで有効幅が 899.2 CSS px になる状態（例: 1124px を 125% に拡大）でも、1 と同じになる。898.4 CSS px も同じ。

## 設定

設定の入口は一覧の足元の歯車 1 つ。開いている間も歯車のままで、面と色で現在地を示す。

1. 900px 以上の幅で、一覧の足元の歯車を押す。設定の左上に「✕ 設定」のバーが出て、歯車が選択中の色になる。左の列に「設定」の見出しは重ねない。
2. `Esc` を押すと設定が閉じ、焦点が歯車へ戻る。バーの ✕ でも同じように閉じる。
3. 設定を開いたまま一覧のペインを押すと、設定は閉じてそのペインが開く。焦点は押した行に残る。
4. 900px 未満では、バーのボタン（カテゴリを開いている間は `<`、一覧では ✕）も `Esc` も 詳細 → 一覧 → 元の画面の順に戻る。設定を閉じた後、焦点は一覧の足元の歯車へ戻る。
5. 一覧のメニューや、設定の中の確認ダイアログが開いている間の `Esc` は、そちらだけを閉じる。設定は開いたままになる。
6. 「定型文」「委譲ロール」でフォームを開いている間は、バーの名前が「定型文を追加」「定型文を編集」「ロールを追加」「ロールを編集」に変わる。
7. エージェントの行のマークは本家の配色になる。Pi は 3 色（コーラル・青・黄）、Claude はオレンジ、Codex は黒（ダークでは白）、OpenCode はグレーの輪郭と内側のシェード。左の列で Claude を開いて現在地にしても、マークだけはブランド色のまま（面と名前は現在地の色）。同じマークが、一覧の行・セルのタブ列・入力欄のチップ・作成ダイアログのカード・委譲ロールの一覧の行頭とプロバイダー選択でも同じ色になる。
8. 900px 以上の幅で一覧を開いたまま設定を開く。境目の線を挟んだドラッグ（幅の変更）が使える。一覧の先頭の行に `一覧を閉じる`（`<`）は出ない。畳むと設定中は `一覧を開く` が無く、開き直せなくなるため。
9. 900px 以上で一覧の先頭の `一覧を閉じる` を押して一覧を畳み、900px 未満へ狭める。詳細が全画面なら `一覧へ戻る` で一覧を出し、足元の歯車で設定を開く。900px 以上へ広げると、設定の左上は ✕ だけで、`一覧を開く`（`>`）は出ない。✕ で設定を閉じると、詳細の左上に `一覧を開く` が出ており、押すと一覧が開く。900px 以上で一覧を畳むと足元の歯車は画面外かつ `inert` で触れられないため、畳むのは先に済ませる。

### エージェントのグローバルスキル

設定画面のエージェント詳細は、その CLI がグローバルに認識するスキルを読み取り専用で並べる（[グローバルスキル](adr/agent-skills.md)）。E2E では `HWC_SKILLS_HOME` により、起動ログの `hwc e2e fixture: <root>` の下の `home/` だけを読み、実ホームのスキルは出さない。

1. 設定 → エージェント → Pi を開く。「グローバルスキル 3 件」が出て、押すと由来ごとの見出し（`~/.agents/skills` に 2、`~/.pi/agent/skills` に 1）の下に、`gh` / `review` と `imagegen` が並ぶ。見出しにホバーしても、塗りが角丸からはみ出さない。
2. `review` を押すと、その行に説明が 3 行で畳まれて出る（SKILL.md では `>-` で折り返している）。`gh` を押すと `review` は閉じ、`gh` の 1 行の説明が出る。もう一度押すと閉じる。
3. Claude を開くと「2 件 · 無効 1」で、`xlsx` に「無効」が付き、名前が沈む（`settings.local.json` の `skillOverrides`）。`review` は description を書いていないので、行は押せず矢印も出ない。`xlsx` は押すと説明が出る。
4. Codex を開くと「2 件 · 無効 1」で、`gh` に「無効」が付く（`config.toml` の `[[skills.config]]`）。
5. OpenCode を開くと 3 件で、無効は無い。`review` は `~/.claude/skills` と `~/.agents/skills` の両方にあるが、ID が同じなので登録順で後に来る `~/.agents/skills` の 1 行だけになる。スキルの追加・削除はできない。
6. 一覧を開いたまま別のエージェントへ移ると、一覧は畳まれた状態に戻る。
7. キーボードで見出しや行へフォーカスすると、輪郭は行の内側に収まる。

## ファイルツリーの表示

設定の「表示」で、ファイルツリーの位置・文字の大きさ・アイコンを端末ごとに選ぶ。幅は設定ではなく、並べたツリーの境目をドラッグして決める（[状態の置き場](adr/state-storage.md)）。

1. 設定の「表示」を開き、最下部へスクロールする。「ファイルツリーの位置」の下に「文字の大きさ」（小 / 標準 / 大）が並び、「標準」が選ばれている。幅の項目は無い。「サンプル」に、`invoice-summary.test.ts` などの行が実際のツリーと同じ寸法で出る。文字の大きさの下には「アイコン」（なし / 色分け）があり、「なし」が選ばれている。サンプルの下の注記が、幅はツリーの境目のドラッグで変えると案内する。
2. 標準の文字は、設定を足す前と同じ `--text-body`（1280px では 15px、390px では 17px）。文字を「大」にすると、サンプルの文字が標準の 1.2 倍（1280px では 18px）になり、行の高さは 44px のまま変わらない。「小」にすると標準の 0.85 倍になる。サンプルの幅は保存した幅（既定は 260px）になる。
3. 1280px の幅でペインを開き、ファイルツリーを開く。ツリーが 260px で会話の脇に並ぶ。境目（`role="separator"`、名前は「ファイルツリーの幅」）にポインタを重ねると、アクセント色の帯が出る。境目を右へドラッグすると、ツリーが追いかけて広がり、見出しの区切り線もツリーの幅に揃う。離した後 `localStorage` の `hwc-file-tree-width` に px の数値が入る。ドラッグ中は書かない。
4. ドラッグの範囲は 180px から 480px。どちらへ大きく動かしても、その外へは出ない。境目にフォーカスして `←` / `→` を押すと 16px ずつ動く。設定で「ファイルツリーの位置」を「右」にすると、境目はツリーの左にあり、左へ動かすとツリーが広がる（`←` も広がる）。
5. 1100px へ狭める（セルは 748px）。幅が 300px のとき、ツリーは並んだまま。境目を左右どちらへ大きく動かしても、ツリーは「セル − 420px」（328px）で止まり、重ね表示へ切り替わらない。保存した幅が 329px 以上のセルでは、ツリーは会話の上に重なり、境目は出ない。
6. 指の操作（Chrome DevTools の `Input.dispatchTouchEvent`）でも、境目のそばを掴んで動かすとツリーの幅が変わり、ページはスクロールしない。
7. 再読み込みしても選んだ値が残る（`localStorage` の `hwc-file-tree-size` / `hwc-file-tree-width` / `hwc-file-tree-icons`）。
8. 「アイコン」を「色分け」にすると、サンプルの行の左に種類の印が出る。`invoice-summary.test.ts` はコードの山括弧、`logo.svg` は画像、`package.json` は中括弧で、それぞれテーマの種類色になる。`src` と `server` は開いたフォルダ（面が薄く塗られる）、`routes` は閉じたフォルダになる。
9. 1280px の幅で `frontend` のファイルツリーを開く。フォルダの行はシェブロンの代わりにフォルダの形になり、開くと形が入れ替わる。`bin` / `docs` / `src` はフォルダ、`.gitignore` と `README.md` は書類、`package.json` と `docs/ci.yml` は中括弧、`bun.lock` は鍵、`src/main.ts` は山括弧で、種類の色が付く。`.gitignore` のような地の色のままの行と、淡色の行には色を付けない。

## ファイルツリーの git の印

ツリーの行の右端に、`git status` の変更を出す。ステージ済みは文字を同じ色の枠で囲み、未ステージは文字だけにする。
フォルダは、配下に変更があるときだけ点を出す。fixture の `acme-dashboard`（`frontend`）は、`git-state.json` の `changes` で変更を持つ。

1. `frontend` のファイルツリーを開く。`README.md` は枠付きの黄色い `M`（ステージ済みの変更）、`package.json` は枠付きの `M` と枠なしの `M` の 2 つ（ステージ済みと未ステージの両方）、`bun.lock` は枠なしの緑の `U`（未追跡）になる。変更の無い `.gitignore` には何も付かない。
2. `src` と `docs` のフォルダには点が出る。`bin` と淡色の `node_modules` には出ない。
3. `src` を開くと `main.ts` が枠なしの黄色い `M`（未ステージの変更）、`docs` を開くと `ci.yml` が枠付きの緑の `A`（ステージ済みの追加）、`notes.md` が枠なしの緑の `U`（未追跡）になる。
4. 行の名前が長くて省略されても、印は右端に残る。スクリーンリーダー向けの名前は「ステージ済み: 変更」「未ステージ: 変更」「未追跡」「ステージ済み: 追加」で、フォルダは「配下に変更あり」。
5. 「更新」を押しても、印は残る（取り直した一覧にも付く）。

## ファイルプレビューの差分

変更のあるファイルのプレビューは、見出しの右に差分のボタンが出る。押すと、最後のコミットとの差分（ステージ済みと未ステージをまとめたもの）を、左右に分けず 1 本の流れで出す。
スマホの幅では左右 2 欄にすると 1 行ずつが切れるため。fixture の `acme-dashboard`（`frontend`）は、`git-state.json` の `diffs` で変更の中身を持つ。
スマホの見た目は、`pw.sh open <url> --device="iPhone 15"` で確かめる。

1. `frontend` のファイルツリーを開き、`src/main.ts` を選ぶ。見出しの右に差分のボタン（四角を上下に割って上に「+」、下に「−」を置いた形）が出る。変更の無い `.gitignore` を選ぶと出ない。
2. 差分のボタンを押す。上に「最後のコミットとの差分 +1 −1」の集計が出て、本文は `@@ -1 +1 @@` の行、赤の `-export const ready = false;`、緑の `+export const ready = true;` になる。行頭に `+` / `-` が付き、色が無くても読める。左の 2 列は旧・新の行番号で、削除は旧だけ、追加は新だけ。ボタンは薄く塗られ、もう一度押すと本文へ戻る。
3. `README.md` を選んで差分を開くと、hunk が 3 つ出る。2 つ目の長い表の行は折り返さず、横にスクロールする。そのあいだ行番号の列と上の集計は左端に残り、色帯は行の幅いっぱいに伸びる。
4. 差分を開いたまま、Markdown のソース表示のボタン（山括弧）を押すと、差分が閉じて README のソースが出る。
5. ステージ済みの追加の `docs/ci.yml` は全行が追加（`@@ -0,0 +1,13 @@`）、未追跡の `docs/notes.md` も全行が追加（`@@ -0,0 +1,3 @@`）で出る。変更の無い `.gitignore` と、画像には差分のボタンが出ない。
6. 差分は、BFF が `git diff` を読んで返す。`.env` などの配信しないファイルと、チェックアウトの外は 404 で、差分から中身は読めない。

## ファイルツリーの更新

ツリーを開いたまま、根と展開中のディレクトリの一覧を取り直す。ファイルの追加・削除は fixture の `<root>/work/acme-dashboard` で行う。

1. `frontend` のツリーを開く。900px 以上では見出しの「ファイル」の隣に「更新」が出る。900px 未満では見出しに出ず、右端の「…」メニューに「ファイルツリーを更新」が出る。ツリーを閉じると、この項目も出ない。`docs` を開いて `ci.yml` が見えている状態にする。
2. `<root>/work/acme-dashboard/refresh-check.txt` を作り、「更新」（900px 未満では「…」メニューの「ファイルツリーを更新」）を押す。ツリーは閉じずに `refresh-check.txt` の行が増え、`docs` の展開状態は保たれる。ファイルを消して再度押すと行が消える。
3. 応答を保留して、取得中の表示を確かめる。`**/api/panes/*/tree*` を `run-code` の `page.route` で遅延させ、根は 1 秒、`docs` は 8 秒で返す。更新を押した 3 秒後は「ファイルツリーを更新中」のままで、`ci.yml` の行は残る。9 秒後には更新が終わり、行も残る。900px 未満でも、更新中に「…」メニューを開くと「ファイルツリーを更新中…」が出て押せない。
4. `docs` を 12 秒遅らせると、10 秒の期限で `docs` だけ「読み込めませんでした」と「再試行」になり、更新の表示は戻る。根の行は残る。
5. 900px 以上で、更新中に更新ボタンへフォーカスして Enter / Space を押しても、`/tree` の GET は増えない。`f` で閉じると「ファイル」へフォーカスが戻る。更新中に `docs` の行メニューを開き、応答から `docs` を消すと、メニューは閉じて「ファイル」へフォーカスが戻る。
6. ツリーが会話に重なる幅（390px など）では、ツリーを開閉しても見出しの「ファイル」の位置が変わらない（更新は「…」メニューの中だけにある）。並べて表示する幅では、ツリーの列の分だけ「ファイル」が右へ動く（更新の有無とは別）。
7. ブラウザのズームなどで有効幅が 899.2 CSS px になる状態（例: 1124px を 125% に拡大）でも、見出しの更新と「…」メニューの項目が同時に出ない。ツリーを開くとメニュー項目だけが出る。

## ソースコードの文字の大きさ

設定の「表示」で、ファイルプレビューのソース表示の文字の大きさ（小 / 標準 / 大）を端末ごとに選ぶ。

1. 設定の「表示」の「ファイルツリーのアイコン」の下に「ソースコードの文字の大きさ」があり、「標準」が選ばれている。
2. `.ts` などのファイルをツリーから開く。標準の本文と行番号は `--text-mono`（1280px では 15px 前後）。「大」にすると 1.35 倍、「小」にすると 0.75 倍になり、本文と行番号の行がずれない。
3. `.md` のプレビュー本文と会話・端末出力の文字は、どの段階でも変わらない。Markdown と HTML のソース表示（目のアイコンで切り替え）は大きさに従う。
4. 再読み込みしても選んだ段階が残る（`localStorage` の `hwc-code-font-size`）。

## 読み幅

広い画面では、本文・ペインの見出し・入力欄・実行中や閲覧のみの行を読み幅の列に中央寄せする。

1. 900px 以上の幅でペインを開く。本文・見出し・入力欄・実行中の段階の行の左端と右端が一致し、中央の 832px に収まる。
2. タブをセルの端へドロップして 2 枚にすると、各セルは 24px の余白に揃う。
3. 900px 未満では左右 16px のまま変わらない。

## 通知

設定画面の「通知」から、司令塔の完了と要対応を Discord Webhook へ送る（[Discord 通知](adr/discord-notification.md)）。E2E では `HWC_E2E_DISCORD_WEBHOOK_SINK` により、送信は実 Discord ではなく架空のファイルへ記録する。**実 Discord へは送らない。**

起動ログの `hwc e2e fixture: <root>` が示す `<root>/discord-webhook.jsonl` が sink。送信のたびに `{"content":"..."}` が 1 行追記される。

1. 設定を開く。「通知」は未登録で、Discord の欄に URL 入力と「登録」が出る。スイッチはオフ。
2. `https://discord.com/api/webhooks/1234567890/e2e-discord-token` を入れて「登録」を押す。「登録済み」と末尾 4 文字（`…oken`）だけが出て、URL 全文は画面にも応答にも出ない。
3. 再読み込みして設定を開く。登録済みのまま復元される（`<root>/notifications.json`）。
4. 「テスト通知」を押す。成功の文言が出て、`<root>/discord-webhook.jsonl` に「hwc のテスト通知です。このチャンネルに完了通知と要対応の通知が届きます。」が 1 行追記される。
5. スイッチと「完了通知の対象」を切り替える。「すべての作業」を選んで再読み込みすると、選んだ状態が残る。「要対応の通知は、この対象に関係なく送ります。」が出ている。
6. 「変更」は空の入力から始まり、「キャンセル」で元の登録済み表示に戻る。「削除」は確認の後、未登録になり、スイッチの状態は変わらない。
7. 読み込み失敗は、ブラウザのリクエスト差し替えで `/api/notifications` に 502 を返して確かめる。「通知の設定を読み込めませんでした。」と「再試行」が出て、「未登録」とは出さない。
8. 自動送信は、`acme-dashboard` で通知を有効にし、`/done` を送って親と子を `done` にする。山ごとに 1 回だけ sink に追記され、`done` のまま留まっても増えない。実 Herdr には `/done` が無いので、フィクスチャ専用の入力で確かめる。
9. 要対応は、`acme-dashboard` の `review` を開き、フィクスチャ専用の `/blocked` を送る。`hwc: acme-dashboard が対応を待っています\nペイン: review\nブランチ: feat/empty-state` が 1 行追記される。`/blocked` をもう一度送っても増えない。`/done` で解除してから `/blocked` を送ると、もう 1 行追記される。「完了通知の対象」が「PR がある作業だけ」でも送られる。

## pi の ask_user

mypi の `ask_user` は、セッションの隣の pending `<session path>.ask.json` をカードにし、answer `<session path>.ask.answer.json` で答える（[pi 連携](adr/pi-integration.md)）。E2E では `new`（`w1:p4`、pi、空の会話）の入力欄にフィクスチャ専用の `/ask` または `/ask-text` を送る。架空 Herdr が pending を置いて `blocked` を流し、answer が現れると pending を消して `blocked → working → idle` を流す。

1. `new` を開き、`/ask` を送る。会話の末尾に「pi からの質問」のカードが出て、質問文の改行が保たれ、「そのまま進める」が `推奨💡` 付きで先頭に並び、続いて「いったん止める」「その他（自由入力）」が出る。カードは外側の帯 1 枚で、選択肢は枠付きの箱にせず罫線で区切った行になる。入力欄・引用・添付・`/` の候補は閉じ、「pi の質問です。カードから答えると、入力欄が戻ります。」が出る。
2. 選択肢を 1 つ選んで「この内容で答える」を押す。押した直後に、選んだラベルが「送信中」のユーザーバブルとして出る。「回答を送りました。応答を待っています。」に変わり、3 秒ほどで pending が消えてカードが閉じ、`blocked → working → idle` の後、入力欄が戻る。会話には質問（エージェント）と回答（ユーザー）のバブルが残り、質問には選択肢・選択済み・推奨、回答には「選択肢」または「自由入力」の種別が付く。質問の選択肢は押せない記録で、丸い印は無く、選んだ行だけがチェックと太字の本文色で読め、ほかは薄くなる（入力時の選択中を表すアクセント色は使わない）。`<root>/agent/sessions/empty/session.jsonl.ask.answer.json` が、答えている間に `{ "v": 1, "id": ..., "answer": { "kind": "option", "label": "そのまま進める" } }` になっていることを確かめる（架空 Herdr は 3 秒後に消す）。
3. `/ask` で「その他（自由入力）」を選び、textarea に本文を入れて答えると、text 回答になる。`/ask-text` を送ると、カードには選択肢が無く、最初から textarea が出る。改行とタブを含む本文を入れて答えると、answer は `{ "kind": "text", "text": "..." }` になり、前後の空白だけが trim される。空欄では「この内容で答える」を押せない。textarea の Enter は本文の入力欄と同じ規則に従い、PC の幅では「この内容で答える」に、Shift+Enter は改行になる（変換確定中の Enter では送らない）。390px 幅（`--mobile`）では Enter は改行のままになる。
4. カードの「端末出力を見る」で端末出力に切り替わり、「会話に戻る」でカードへ戻る。端末出力を見ている間は「pi の応答待ちです。回答は Herdr のターミナルで行ってください。」になる。
5. 回答の送信に失敗したときは、カードに入力と失敗の行が残る（書き込み失敗はブラウザのリクエスト差し替えで確かめる）。同じ質問への 2 回目の送信は 409 になり、answer は上書きされない。

## データを変える

`e2e/fixtures/scenario.ts` を編集する。ワークスペース、タブ、ペイン、端末出力、pi セッション、ブランチはすべてここで作る。`acme-dashboard (checks)`（`w4`）は、別スペースの同名ペイン（`review` と `shell`）を並べるために置いている。`w1` の `review` / `shell` と同じ名前で、スペースだけが違う。

1 回だけ確かめる失敗や空の状態は、fixture を増やさずに `/api/...` の応答を差し替えて作れる（下の「応答を差し替える」）。

実在のユーザー名・ホスト名・リポジトリ名・パスを書かない。スクリーンショットに写る値はすべて架空にする。

### 実行中のモデルカタログを変える

モデル上限の追従は、起動ログの `hwc e2e fixture: <root>` が示す架空カタログだけを書き換えて確かめる。実際の Pi の agent dir は使わない。

1. `bun run e2e:serve` で起動し、設定画面の revision が `e2e` であることを確認する。
2. `frontend` ペインを表示する。初期データには圧縮後の usage があり、コンテキストは `14k/200k (7.0%)` になる。狭い表示では割合だけになる。
3. 起動ログから得た `<root>` を使い、表示中モデルの上限だけを変更する。

   ```bash
   FIXTURE_ROOT='<root>'
   bun -e '
     const file = Bun.file(process.argv[1]);
     const store = await file.json();
     store.anthropic.models.find(model => model.id === "claude-sonnet-4-5").contextWindow = 1_000_000;
     await Bun.write(file, JSON.stringify(store));
   ' "$FIXTURE_ROOT/agent/models-store.json"
   ```

4. ペインを可視状態に保ち、次のポーリングで `14k/1.0M (1.4%)` に変わることを確認する。working は 2 秒 / idle は 5 秒周期なので、待ち時間は最大 5 秒程度に通信・処理時間を加えたものとする。BFF の再起動・会話 JSONL への追記・ブラウザのリロードは行わない。
5. 同じ操作で `contextWindow` を `200_000` に戻し、上限と割合も元に戻ることを確認する。

override の追加・変更・削除や読み取り失敗からの復旧、ETag の安定性は BFF の unit / API テストで確認する。

### Claude のコンテキスト使用量

fixture の `w2:p2`（`quickstart`）は、mod が書く live ファイル（`<root>/claude/live/<session uuid>.json`）に `context: { tokens: 122_600, window: 1_000_000 }` を持つ（[Claude 連携](adr/claude-integration.md)）。速度は `null` のままで、メーターだけを確かめる。

1. `acme-dashboard (docs)` の `quickstart` を開く。入力欄の左下のモデル表示の横に `123k/1.0M (12.3%)` とバーが出る。390px では `12.3%` だけになる。
2. メーターを押す（PC はポインタを載せる）と、使用量 `122,600` と設定枠 `1,000,000` が出る。
3. live ファイルの `at` は起動時のままなので、表示までの時間が 2.5 秒を超えていてもメーターが出る。速度だけが鮮度で消える（[Claude 連携](adr/claude-integration.md)）。
4. `<root>` の live ファイルを消す。5 秒以内の取得でメーターが消え、モデル表示だけになる。

### blocked + 応答待ちの作り方

応答待ちは、hook が書く sidecar `<root>/claude/pending/<session uuid>.json`（`<root>` は起動ログの `hwc e2e fixture: <root>`）に置く。実機の Claude Code は、待ちの間は transcript に質問の tool_use を書かない（[Claude 連携](adr/claude-integration.md)）ので、transcript は待ちに入る前の会話で終わらせる。fixture の `w2:p1` がこの形で、架空 Herdr のペインを `blocked` にし、`agent_session` は `CLAUDE_PENDING_SESSION`、sidecar は `e2e/fixtures/scenario.ts` の `claudePendingSidecar`、transcript は `claudePendingTranscript`。

1. 質問のカード: sidecar の `pending` を `kind: "question"`（`toolUseId`、`tool: "AskUserQuestion"`、`questions[].{question,header,multiSelect,options[].{label,description}}`）にする。外側の `sessionId`、`at`（24 時間以内）、`toolUseId`、`tool` も要る。読むときに 4 問、1 問 10 選択肢、質問文 2000 文字を超えた分を切り、制御文字を落として改行を空白にする。`questions` が配列でない、`options` が空、`label` が空の `pending` は、カードにならない。
2. 承認のカード: `pending` を `{ "kind": "tool", "toolUseId": "...", "tool": "Bash", "summary": "..." }` にする。要約は 1 行（200 文字まで）で、`Write` の `content` のような input 全体は sidecar にも画面にも載らない。要約を `null` にすると名前だけになる。
3. カードなし: sidecar のファイルを消す、`pending` を `null` にする、`at` を 24 時間より前にする、`sessionId` を別のものにする、のいずれか。解決済みは、transcript に `toolUseId` が同じ tool_result を持つ user entry を足す（Esc は hook を呼ばないので、sidecar が残っていてもカードは戻らない）。`blocked` のまま pending が無い（末尾が user の本文など）と、カードは出ずに端末出力になる。fixture の `w2:p2`（待機）はカードが出ない。
4. フォールバック（実機では使われない）: sidecar が無いときは、transcript の active branch の末尾が tool_result を持たない assistant の tool_use ならカードにする。CLI が待ちの間に tool_use を書く版が出たときのための経路で、E2E では `claudePendingTranscript` の末尾にその tool_use を一時的に足し、sidecar を消して確かめる。確認後に戻す。
5. 表示中に sidecar や transcript を書き換えると、5 秒間隔の取得で次のスナップショットに変わる。実 Herdr では `agent_status` と sidecar がずれる瞬間があるので、カードは `blocked` の間だけ出す。

### 応答を差し替える

失敗の表示や空の状態は、`/api/...` の応答を画面側で差し替えて確かめる。1 回だけ見る確認に使い、何度も見る状態は fixture に移す。URL の `:` は `%3A` にエンコードされるので、ペイン id は `*` で受ける（`**/api/panes/*/chat`）。

1. 決まった応答に差し替えるなら CLI の `route` で足りる。次の例は、Herdr が作成に失敗したときの応答（`worktree_create_failed`）に置き換える。

   ```bash
   playwright-cli route "**/api/workspaces/*/create-worktree" \
     --status=502 --body='{"error":"worktree_create_failed"}' --content-type=application/json
   ```

   この状態で `acme-dashboard` のメニューから「新しいワークツリー」を作ると、ダイアログに「ワークツリーを作成できませんでした。もう一度お試しください。」が出て、「キャンセル」「作成して起動」が残る（`worktreeFailureNotice` の文言）。スペースは増えない。同じ手順を `worktree_open_failed` に変えると、文言は「チェックアウトは作成されましたが、スペースを開けませんでした。Herdr のワークツリーを確認してください。」に変わり、`canRetryWorktree` が false なので「閉じる」だけになる。

2. 実応答の中身だけを変えるなら `run-code` の `page.route` で取り直す。`GET /api/panes/:id/chat` は ETag を返すので、ブラウザが付けた `if-none-match` をそのまま送ると BFF は 304（本文なし）を返し、`json()` が落ちる。**`if-none-match` を外して 200 を取り直す。**

   ```js
   await page.route("**/api/panes/*/chat", async (route) => {
     const headers = { ...route.request().headers() };
     delete headers["if-none-match"];
     const response = await route.fetch({ headers });
     const body = await response.json();
     await route.fulfill({ response, json: { ...body, canRewind: false } });
   });
   ```

   最後の行は、ここでは会話の `canRewind` を落としている。変える値を差し替えれば、その応答を使う表示だけが変わる。

3. 確かめ終わったら差し替えを外して実応答に戻す。CLI の `route` は `route-list` で張ったままの URL を確かめて `unroute "<URL>"`、`run-code` の `page.route` は `page.unroute("<URL>")`（まとめて外すなら `page.unrouteAll()`）で外す。`run-code` の実行が終わっても差し替えは残るので、外し忘れると次の確認が偽の応答を見て通る。

   解除してから表示が元に戻るかは、差し替えた応答が実応答と同じ `etag` を持つかで決まる（手順 1 と 2 の違いではない）。client は最後に受け取った本文の `etag` を覚えて次の取得の `if-none-match` に使うので、実応答の `etag` をそのまま持つ本文に差し替えると（実応答をコピーした `route`、`route.fulfill({ response, json })`）、解除後も 304 が返って差し替え後の本文が実応答として残る。このときは、解除してから再読み込みする（ペインを開き直すだけでもよい）。`etag` を持たない応答（502 などのエラー）に差し替えたときは、覚えている `etag` は実応答のままなので、解除だけで元の表示に戻る。

## 禁止

- 実 Herdr につながった BFF（:30000）の画面をスクリーンショットに撮らない。
- 実 pi セッションを fixture にコピーしない。
- 架空環境の確認なしに、E2E の画像を PR へ貼らない。
