# Codex の会話は App Server の読み取り API から読み、hwc からは --no-daemon で起動する

- Status: Accepted

## Context

Herdr の SessionStart 連携は Codex に `agent_session: { agent: "codex", source: "herdr:codex", kind: "id", value: "..." }` を返す。Codex CLI 0.166.0 の保存形式には legacy と paginated があり、JSONL だけを読むと paginated の本文を取りこぼす。App Server の読み取り専用 API（`thread/read`、`thread/turns/list`）は両方を扱い、resume・購読・既読更新をせずに履歴を取れる。

共有 App Server の SessionStart フックは、接続元のペインではなくデーモンの環境変数で動く。そのため会話 ID が別のペインに報告されるか、報告されない。

Codex は未登録のフォルダを開くと `Folder access` の確認で止まる。この間に文字や停止キーを送ると別の操作として解釈され得る。確認は、フォルダ内の設定や hooks による自動実行を許可する判断でもある。

Codex は起動時に新しい版があると `Update available` の確認を出し、答えるまで TUI を止める。hwc の端末表示は閲覧のみで、この確認に答えるキーの経路が無い。

## Decision

- hwc から新規起動する Codex には `--no-daemon` を渡し、SessionStart フックを起動元のペインの環境で動かす。モデルは `--model id`、effort を選んだときだけ `--config 'model_reasoning_effort="value"'` を足す。既定の provider・モデル・effort の設定は保存しない
- 組み立てた起動引数には、さらに `--config check_for_update_on_startup=false` を足して起動時の更新確認を出さない。更新は hwc の環境を変える操作（`npm install -g`）で、確認画面は端末で答えるしかない。hwc の外で起動した Codex には今までどおり出る
- 会話 ID が付く前の hwc 起動の Codex は、空の会話で始める。起動直後のバナーや入力欄の例を会話の代わりに出さないため。hwc が起動したかは、Herdr の agent 名が `agentNameForPane` から作った名前（起動し直しの接尾辞を含む）かで決める。BFF の記憶ではなく Herdr の状態から導くので、BFF を再起動しても変わらない。会話 ID が報告されれば読める会話が正になる。端末出力へは見出しのトグルで切り替えられる。hwc の外で起動した Codex は、会話 ID が付かないので空の会話にしない
- 会話は取得ごとに `codex app-server --stdio` を起動し、`initialize` / `initialized` の後に読み取り API だけを呼ぶ。保存済みの履歴を正とし、稼働中のスレッドを resume しない。`itemsView` は assistant 本文を省かない `full` を使う
- 出すのは `userMessage` の text と `agentMessage` の本文だけ。ツール・reasoning・system の item は出さない。`contextCompaction` は本文を出さず、区切りにだけ使う
- 読み取り API はコンテキスト使用量を返さないので、`context` は `null` にする。推測しない。`thread/turns/list` の item に `contextCompaction` があれば、最後の 1 つを `compaction` の区切りにする。CLI は要約と圧縮前の tokens を返さないので、`summary` は空文字、`tokensBefore` は `null` にする
- 読み取り用プロセスから `HERDR_*` と `CODEX_THREAD_ID` を外す。時間と出力量に上限を置き、終了時は必ず回収する。新しい常駐サービスは足さない
- モデル候補は同じ App Server の `config/read`（`model_provider`）と `model/list`、effort 候補は選んだモデルの `supportedReasoningEfforts` から読む
- 背景ターミナルは、ターンが終わっても入力欄の上に `N background terminal running · /ps to view · /stop to close` を残す。hwc はペインが `done` の間だけ `pane.read` の `detection` からその数を読む（[エージェント対応](../agent-support.md)）
- 入力・停止・コマンドは Herdr 経由のまま。App Server からプロンプトを送ったりスレッドを変更したりしない
- `Folder access` には「Trust and continue」だけを Web から答える。既知の注意文・選択肢・フッターが揃い、「Trust and continue」が選択中で、信頼対象の完全なパスを読めるときだけ答える。答え方は [入力](agent-input.md) に従う
- コマンドの承認（`Would you like to run the following command?`）だけを Web から答える。`pane.read` の `detection` にタイトル、`› 1. Yes, proceed (y)`（選択中）、0〜3 個の既知の中間選択肢（プレフィックス許可・このセッションでの許可・権限の許可・実行せずに続行）、末尾の `<N>. No, and tell Codex what to do differently (esc)`（N = 2〜5）、フッター `Press enter to confirm or esc to cancel` がこの順で揃い、その下に出力が続かず、`$ ` の行からコマンドを読めるときだけ承認待ちとする。タイトル・選択肢・フッターは狭い端末幅で折り返されても空白を畳んで照合する。選択肢はフッターから遡って読み、コマンド本文に同じ文言が入っていても選択肢とみなさない。プレフィックス許可はコマンドのパスで折り返されるので、行頭と末尾の形だけを確かめる。承認は Enter、拒否は Esc を 1 回だけ送り、中間の選択肢（今後は確認しないなど）は送らない。送ったあと、ダイアログが画面から消えるか別の承認に変わるまで待ち、確かめられなければ再送しない。id はタイトルからフッターまでの行を、行頭・行末の空白と空行も含めて比べて決める。折り返しなどで画面が変わり、同じ承認と確かめられないときは古い id では答えさせず端末へ倒す。フッターの下に出力が続く回答済みのメニューは、承認待ちにも入力のガードにもしない。答え方は [入力](agent-input.md) に従う

## Consequences

- Codex と BFF が同じユーザー・同じホスト・同じ `CODEX_HOME` を使う前提になる
- hwc の外で起動した Codex は、会話 ID が報告されず端末出力のままになる。hwc が起動しても会話 ID が報告されない Codex（`--no-daemon` 以前に起動したペイン、SessionStart フックが動かない環境）は、空の会話のまま変わらない。本文は端末表示のトグルで読む
- 取得のたびにプロセスを起動するコストを負う。ストリーミングの delta は購読しないので、保存済み item への反映とポーリングの間隔だけ表示が遅れる。圧縮の区切りも、完了した item が保存されてから出る
- 起動直後は SessionStart フックがまだ session id を報告しないので、最初のターンまでは読める会話が無い。hwc 起動のペインは空の会話を出し、最初のターンでフックが会話 ID を報告すれば、読める会話に切り替わる
- コマンドの承認は、画面を読めたときだけ Web のカードから答えられる。「今後は確認しない」と、ネットワーク・MCP などのほかの承認は端末で行う
- hwc から起動したペインでは更新の確認が出ないので、更新は端末で明示的に行う。hwc の外で起動した Codex が更新の確認で止まったときは、これまでどおり端末で答える
- 読み取り API と画面の文言は CLI の版で変わり得る。読めなければ端末出力へ戻り、確認画面と承認は推測で答えない

## Alternatives

- **JSONL を直接読む**: プロセスを起動しないが、paginated の本文を取りこぼす
- **共有 App Server に接続し続ける**: 起動コストは減るが、常駐の管理が増え、会話 ID の報告の問題も残る
- **App Server からプロンプトを送る**: TUI と hwc のどちらが正か曖昧になる
- **「今後は確認しない」も Web から選ぶ**: 押したあとの影響が会話と CLI の設定に残り、取り消し方の説明が要る。まず 1 回だけの承認に限る
- **更新の確認を Web のカードから答える**: 更新は hwc の環境を変える操作で、押したあとの影響が残る。hwc から起動するペインでは確認自体を出さないほうが小さく、外で起動したペインは端末で答えられる
