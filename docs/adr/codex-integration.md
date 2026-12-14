# Codex の会話は App Server の読み取り API から読み、hwc からは --no-daemon で起動する

- Status: Accepted

## Context

Herdr の SessionStart 連携は Codex に `agent_session: { agent: "codex", source: "herdr:codex", kind: "id", value: "..." }` を返す。Codex CLI 0.166.0 の保存形式には legacy と paginated があり、JSONL だけを読むと paginated の本文を取りこぼす。App Server の読み取り専用 API（`thread/read`、`thread/turns/list`）は両方を扱い、resume・購読・既読更新をせずに履歴を取れる。

共有 App Server の SessionStart hook は、接続元のペインではなくデーモンの環境変数で動く。そのため会話 ID が別のペインに報告されるか、報告されない。

Codex は未登録のフォルダを開くと `Folder access` の確認で止まる。この間に文字や停止キーを送ると別の操作として解釈され得る。確認は、フォルダ内の設定や hooks による自動実行を許可する判断でもある。

Codex は起動時に新しい版があると `Update available` の確認を出し、答えるまで TUI を止める。hwc の端末表示は閲覧のみで、この確認に答えるキーの経路が無い。

## Decision

- hwc から新規起動する Codex には `--no-daemon` を渡し、SessionStart hook を起動元のペインの環境で動かす。モデルは `--model id`、effort を選んだときだけ `--config 'model_reasoning_effort="value"'` を足す。既定の provider・モデル・effort の設定は保存しない
- 組み立てた起動引数には、さらに `--config check_for_update_on_startup=false` を足して起動時の更新確認を出さない。更新は hwc の環境を変える操作（`npm install -g`）で、確認画面は端末で答えるしかない。hwc の外で起動した Codex には今までどおり出る
- hwc から起動する Codex には、Herdr ペインでの作法を書いたノートを `--config developer_instructions=<TOML の文字列>` で足す。MCP の委譲の案内は含めない。複数行は `\n` のエスケープで 1 行にする。Herdr は制御文字を含む引数を断り、約 4 KB を超える行を切るため（[エージェントの起動](agent-launch.md)）。利用者の `config.toml` に `developer_instructions` があれば、その起動の間だけノートに置き換わる（ファイルは変えない）。方式の選択と採らなかった方式は [MCP](mcp-server.md) に従う。hwc の外で起動した Codex には足さない。委譲ロールで起動した Codex は、ロールの指示を同じ `developer_instructions` にノートの前へ連結して載せる。引数 1 行に収まらないロールは、タブを作る前に断る（[MCP](mcp-server.md)）
- hwc の MCP のスイッチが有効なときに hwc から起動する Codex には、結果を返すための `delegate_reply` だけを出した hwc の MCP を `--config mcp_servers.hwc.*` で足す。サンドボックスの外で動き、承認なしで届く。`delegate` と `launch_agent` は出さない。起動したペインはプロセス内で預かり、BFF を再起動した後と、手で起動した Codex には返却を頼まない（[MCP](mcp-server.md)）
- 起動のたびに選べる `autoReview` が真のときは、`--approve-for-me` を足す。これは CLI の Auto-review（`approvals_reviewer = "auto_review"` と `on-request`）で、承認の要求を別のレビュアーエージェントが判定する。サンドボックスの境界は外れない（`-a never` や `--dangerously-bypass-approvals-and-sandbox` とは別物で、これらは渡さない）。このフラグは `workspace-write` を前提にするので、利用者の `~/.codex/config.toml` が `read-only` でも、この起動では `workspace-write` になる。拒否が続いたときの中断や、`/approve` での取り消しは CLI 側の振る舞いのままで、hwc は関与しない
- 会話 ID が付く前の hwc 起動の Codex は、空の会話で始める。起動直後のバナーや入力欄の例を会話の代わりに出さないため。hwc が起動したかは、Herdr の agent 名が `agentNameForPane` から作った名前（起動し直しの接尾辞を含む）かで決める。BFF の記憶ではなく Herdr の状態から導くので、BFF を再起動しても変わらない。会話 ID が報告されれば読める会話が正になる。端末出力へは見出しのトグルで切り替えられる。hwc の外で起動した Codex は、会話 ID が付かないので空の会話にしない
- 会話は取得ごとに `codex app-server --stdio` を起動し、`initialize` / `initialized` の後に読み取り API だけを呼ぶ。保存済みの履歴を正とし、稼働中のスレッドを resume しない。`itemsView` は assistant 本文を省かない `full` を使う
- 出すのは `userMessage` の text と `agentMessage` の本文だけ。ツール・reasoning・system の item は出さない。`contextCompaction` は本文を出さず、区切りにだけ使う
- 例外として、`commandExecution` を会話のツール呼び出しとして出す（規則は [会話のツール呼び出し](chat-tool-calls.md)）。`fileChange`・`mcpToolCall` は出さない。使うのは `command`・`cwd`・`status`・`exitCode`・`startedAtMs` だけで、出力（`aggregatedOutput`）は出さない。状態は CLI が書いた値をそのまま持ち、`declined` を「拒否」として出す。承認の理由と判断そのものは `thread/read` に残らず、`item/autoApprovalReview/*` は通知だけで履歴に入らない（スキーマも UNSTABLE と明記している）ので、出さない
- 読み取り API はコンテキスト使用量を返さないので、`context` は `null` にする。推測しない。`thread/turns/list` の item に `contextCompaction` があれば、最後の 1 つを `compaction` の区切りにする。CLI は要約と圧縮前の tokens を返さないので、`summary` は空文字、`tokensBefore` は `null` にする
- 読み取り用プロセスから `HERDR_*` と `CODEX_THREAD_ID` を外す。時間と出力量に上限を置き、終了時は必ず回収する。新しい常駐サービスは足さない
- モデル候補は同じ App Server の `config/read`（`model_provider`）と `model/list`、effort 候補は選んだモデルの `supportedReasoningEfforts` から読む
- 背景ターミナルは、ターンが終わっても入力欄の上に `N background terminal running · /ps to view · /stop to close` を残す。hwc はペインが `done` の間だけ `pane.read` の `detection` からその数を読む（[エージェント対応](../agent-support.md)）
- 入力・停止・コマンドは Herdr 経由のまま。App Server からプロンプトを送ったりスレッドを変更したりしない
- hwc の `/new` は、Codex には `/clear` を送る。`/new` は Git リポジトリの中で `Where should the new conversation run?`（今の worktree か、新しい worktree か）を尋ね、答えるまで新しい会話が始まらない（0.177.4 で確認）。`/clear` は同じ作業ディレクトリで確認なしに新しい会話を始める。置き換えるのは、添付の無い `/new` を送信するときだけ
- `Folder access` には「Trust and continue」だけを Web から答える。既知の注意文・選択肢・フッターが揃い、「Trust and continue」が選択中で、信頼対象の完全なパスを読めるときだけ答える。答え方は [入力](agent-input.md) に従う
- コマンドの承認（`Would you like to run the following command?`）だけを Web から答える。`pane.read` の `detection` にタイトル、`› 1. Yes, proceed (y)`（選択中）、0〜3 個の既知の中間選択肢（プレフィックス許可・このセッションでの許可・権限の許可・実行せずに続行）、末尾の `<N>. No, and tell Codex what to do differently (esc)`（N = 2〜5）、フッター `Press enter to confirm or esc to cancel` がこの順で揃い、その下に出力が続かず、`$ ` の行からコマンドを読めるときだけ承認待ちとする。タイトル・選択肢・フッターは狭い端末幅で折り返されても空白を畳んで照合する。選択肢はフッターから遡って読み、コマンド本文に同じ文言が入っていても選択肢とみなさない。プレフィックス許可はコマンドのパスで折り返されるので、行頭と末尾の形だけを確かめる。承認は Enter、拒否は Esc を 1 回だけ送り、中間の選択肢（今後は確認しないなど）は送らない。送った後、ダイアログが画面から消えるか別の承認に変わるまで待ち、確かめられなければ再送しない。ID はタイトルからフッターまでの行を、行頭・行末の空白と空行も含めて比べて決める。折り返しなどで画面が変わり、同じ承認と確かめられないときは古い ID では答えさせず端末へ倒す。フッターの下に出力が続く回答済みのメニューは、承認待ちにも入力のガードにもしない。答え方は [入力](agent-input.md) に従う

## Consequences

- Codex と BFF が同じユーザー・同じホスト・同じ `CODEX_HOME` を使う前提になる
- hwc の外で起動した Codex は、会話 ID が報告されず端末出力のままになる。hwc が起動しても会話 ID が報告されない Codex（`--no-daemon` 以前に起動したペイン、SessionStart hook が動かない環境）は、空の会話のまま変わらない。本文は端末表示のトグルで読む
- 取得のたびにプロセスを起動するコストを負う。ストリーミングの delta は購読しないので、保存済み item への反映とポーリングの間隔だけ表示が遅れる。圧縮の区切りも、完了した item が保存されてから出る
- 起動直後は SessionStart hook がまだ会話 ID を報告しないので、最初のターンまでは読める会話が無い。hwc 起動のペインは空の会話を出し、最初のターンで hook が会話 ID を報告すれば、読める会話に切り替わる。SessionStart hook は新しい会話の最初のターンで走るので、`/new` の後も同じく最初の発言まで Herdr は旧会話 ID を返す。BFF はその間、全端末へ空の会話を返す（[入力](agent-input.md)）
- `/clear` は端末の画面も消すので、直前の会話は端末表示でも読み返せない。新しい worktree で始めるときは、端末で `/new` を打つ
- コマンドの承認は、画面を読めたときだけ Web のカードから答えられる。「今後は確認しない」と、ネットワーク・MCP などのほかの承認は端末で行う
- 実行中の effort だけを変える口が無い。`/effort` `/reasoning` `/thinking` のコマンドは無く、`/model` はモデルと effort の 2 段のピッカーで矢印キーが要る（0.174.0 で確認）。汎用のキー入力を持たない方針（[入力](agent-input.md)）に反するので、hwc からは切り替えない
- 承認のモードは起動のたびに決める。ペインの中で切り替える手段は無く、`autoReview` を選ばずに起動したペインの承認は今までどおりカードと端末で答える
- 実行の記録は、承認されたかどうかではなく、CLI が記録した「実行した・拒否された・失敗した」を示す。自動レビューが何を理由に拒否したかは読めない
- 実行の記録は、件数に加えてバイト数（256 KiB）でも切る。要約の長さの上限で通常は届かない最終防衛として残す。どちらで落としても、落としたことを会話の `truncated` とは別に伝える
- 実行の記録は、会話と同じく保存済みの item から読む。ターンの途中では、item が書かれてから出る
- hwc から起動したペインでは更新の確認が出ないので、更新は端末で明示的に行う。hwc の外で起動した Codex が更新の確認で止まったときは、これまでどおり端末で答える
- 読み取り API と画面の文言は CLI の版で変わり得る。読めなければ端末出力へ戻り、確認画面と承認は推測で答えない

## Alternatives

- **JSONL を直接読む**: プロセスを起動しないが、paginated の本文を取りこぼす
- **共有 App Server に接続し続ける**: 起動コストは減るが、常駐の管理が増え、会話 ID の報告の問題も残る
- **`/new` を送って、確認に Enter で答える**: 画面の文言を照合してからキーを送る経路が増え、版が変わると再び止まる
- **App Server からプロンプトを送る**: TUI と hwc のどちらが正か曖昧になる
- **「今後は確認しない」も Web から選ぶ**: 押した後の影響が会話と CLI の設定に残り、取り消し方の説明が要る。まず 1 回だけの承認に限る
- **更新の確認を Web のカードから答える**: 更新は hwc の環境を変える操作で、押した後の影響が残る。hwc から起動するペインでは確認自体を出さないほうが小さく、外で起動したペインは端末で答えられる
- **BFF が承認のダイアログに Enter を自動で送る**: ポリシーは変わらず、同じ操作で何度も止まる。画面を読めない版・折り返し・未知の承認では端末へ倒すので、自動化したつもりのペインが黙って止まる。読む契機も client の可視中に限られるため、画面ロック中は誰も押せない。CLI が持つ Auto-review を起動時に選ぶほうが、境界も判断も CLI 側に残る
- **Auto-review を既定にする**: 気づかないまま無承認に近い作業が走る。起動のたびに押させ、既定は今までどおりにする
- **`-a never` や `--dangerously-bypass-approvals-and-sandbox` を選べるようにする**: サンドボックスも外れ、Web からの入力がそのまま任意のコマンド実行になる。Auto-review ではこれらを渡さない
- **Auto-review の判断を BFF がログに貯める**: 通知は履歴に残らず、形状も UNSTABLE。画面や通知から写した記録は正にならないので、CLI が履歴に残す実行の記録だけを出す
