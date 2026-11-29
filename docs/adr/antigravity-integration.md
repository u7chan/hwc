# Antigravity CLI は agy を Herdr の agent.start で起動し、会話は transcript.jsonl から読む

- Status: Accepted

## Context

Herdr は Antigravity CLI を kind `agy` として知っている。`herdr agent start --kind agy` で起動でき、Herdr が `~/.gemini/config/hooks/` に入れる hook が、最初のターンで `agent_session: { agent: "agy", source: "herdr:antigravity_cli", kind: "id", value: "<conversation id>" }` を報告する。起動直後は `null` のままで、ペインが `idle` になっても会話 ID は無い（agy 1.5.19 で確認）。

`agy --model <id>` でモデルを指定できる。候補は `agy models` が標準出力へ 1 行 1 モデルの `<id>\t<表示名>` で返す（進捗は標準エラー出力）。ネットワークを使い、2〜3 秒かかる。reasoning の段階は id の末尾に `-low` `-medium` `-high` `-xhigh` `-max` として含まれ、別の値としては返らない（`gemini-4-neon-high`。1.5.20 で観測したのは `max` を除く 4 つで、`max` は `--effort` の語彙に合わせた）。モデルごとに持つ段階が違い（`gemini-4-neon` は 4 段階、`gemini-4-carbon` は `xhigh` が無い）、段階を持たない id もある（`gemini-pro-orchestrator`。`-neon` `-argon` はコードネームで段階ではない）。`--effort`（`low|medium|high|xhigh|max`）でも指定できるが、段階を含む id に足したときの意味は CLI から読み取れない（agy 1.5.20 で確認）。

会話は `~/.gemini/antigravity-cli/conversations/<id>.db`（SQLite の protobuf blob）と、`brain/<id>/.system_generated/logs/transcript.jsonl` に残る。前者は内部形式で、後者は 1 行 1 ステップの JSONL。`transcript.jsonl` はステップが終わってから追記され、応答の途中や中断したターンの assistant は書かれない。行の種類は `USER_INPUT`、`PLANNER_RESPONSE`（モデルの応答。本文の `content`、`model`、tokens、ツール呼び出し）、`GENERIC`（ツールの結果）、`SYSTEM_MESSAGE`。利用者の入力は `<USER_REQUEST>` で包まれ、後ろに時刻や設定変更の注記が付く。ツールの結果・thinking・ツール呼び出しの引数は、長いと `truncated_fields` を付けて切り詰められるが、利用者の入力と応答本文は切り詰められない（agy 1.5.19 で確認）。`/new`（`/clear`）は新しい会話 ID を作り、Herdr の `agent_session` は次のプロンプトで切り替わる。

信頼していないフォルダで起動すると、`Do you trust the contents of this project?` で止まり、`agent.start` は `agent_not_ready`（`blocked`）を返す。画面は `Accessing workspace:` の次に信頼対象の完全なパス、タイトル、`Antigravity CLI requires permission to read, edit, and execute files here.`、`> Yes, I trust this folder` / `No, exit`、`↑/↓ Navigate · enter Confirm` を出し、その下に右寄せで status line（`auto · Gemini 4 Neon · high` など）を出す。既定は `Yes` で、Enter で確定する。

## Decision

- kind は Herdr と同じ `agy`、表示名は Antigravity。変換表を持たない
- hwc の画面からは、モデルを明示して `agent.start` で起動する。引数は `--model <id>` だけ。`<id>` は選んだ model と effort から組み直した、`agy models` が返した値。提供元は固定値 `agy` を識別にだけ使う
- model と effort は分けて選ぶ。id の末尾が `-low` `-medium` `-high` `-xhigh` `-max` のものは、接尾辞を除いたものを model、接尾辞を effort として、同じ model の行を 1 つの候補にまとめる。model の並びは `agy models` が返した順。effort の並びは弱い順（`low` `medium` `high` `xhigh` `max`）に直す。`agy models` の行は段階の強さ順に並ばず（`high` `xhigh` `medium` `low`）、返した順のままでは強い段階が先頭に来るため。接尾辞が段階の語彙に無い id（`-neon` など）は分けず、effort なしの model として出す
- 組み直した `<model>-<effort>` が `agy models` に無ければ、起動を失敗にする。段階を持つモデルは effort なしでは起動できない（接尾辞を除いた id は、CLI が知るモデルではない）。`--effort` は渡さない。段階を含む id に足したときの意味が分からず、組み直した id なら、CLI が返した値だけを渡せるため
- 候補を読む `agy models` は、新しいペインの cwd で `HERDR_*` を外して実行し、時間に上限を置く。model の一覧・effort の一覧・起動のそれぞれで読み、起動は 1 回の出力で model と effort の両方を確かめる。読めなければ候補は出ず、起動できない（[起動](agent-launch.md)）
- 会話は、Herdr が報告する会話 ID から `brain/<id>/.system_generated/logs/transcript.jsonl` を読み取り専用で読む。ID は UUID の形だけを通し、パスに連結する前に確かめる。`conversations/<id>.db` は読まない。保存先は `~/.gemini/antigravity-cli`。agy に移す環境変数が無いので、E2E だけが `HWC_AGY_HOME` で差し替える
- 出すのは `USER_INPUT` の `<USER_REQUEST>` の中身と、`PLANNER_RESPONSE` の本文だけ。ツールの呼び出しと結果、thinking、system の行は出さない。モデルと effort は最新の応答の `model` を、起動時の選択と同じ規則で分けたもの（`gemini-3.8-flash-low` なら `gemini-3.8-flash` と `low`）。コンテキストは窓が無いので推測せず `null`、圧縮の区切りも持たない
- 会話 ID は最初のプロンプトの後にしか報告されない。起動の完了は会話 ID を待たず、エージェントが検出されれば開く。会話が読めるまでは端末出力のまま、最初の送信の後に会話ビューへ切り替わる
- 入力・停止・添付は共通の経路を使う（[入力](agent-input.md)、[添付](attachments.md)）。停止の Esc は、実行中の agy を中断して `done` に戻すことを確かめた。添付は本文の注記のパスで渡り、agy が注記のファイルを読めることを確かめた
- フォルダ信頼確認の既定の `Yes, I trust this folder` だけを Web から答える。判定は `pane.read` の `detection` で、最後に現れた `Accessing workspace:` の次の行に完全なパスがあり、タイトル・注意文・`> Yes, I trust this folder`・`No, exit`・`↑/↓ Navigate · enter Confirm` が揃い、`> Yes` が選択中のときだけ答える。タイトルと注意文は端末幅で折り返されるので空白を畳んで照合する。フッターの下の status line は 0 または 1 行だけ許す。パスが折り返されて完全なパスを 1 行で読めないときは答えない。答え方は [入力](agent-input.md) に従い、Enter を 1 回だけ送る。`agent_not_ready` は [起動](agent-launch.md) に従い成功として扱う
- 設定画面のグローバルスキル一覧は出さない（[スキル](agent-skills.md)）

## Consequences

- 入力欄にモデルと effort は出るが、使用量・コンテキストは出ない。コマンド候補、モデルの切り替え、過去の発言の編集、実行中の段階（activity）、応答待ちの表示は使えない
- 応答は 1 ステップが終わってから書かれるので、長い応答は終わるまで会話に出ない。送った発言は、応答より先に会話へ出る
- 読めない構成（保存先が違う、ファイルが無い）では、端末出力のままになる
- 候補を読むたびに `agy` を起動する。未ログインやネットワーク断では候補が出ず、再取得になる
- 信頼確認の既定の Yes は Web から答えられる。信頼済みでないフォルダでは、確認画面を読めれば Web から続行でき、文言や折り返しで読めないときだけ端末で答える
- `agy models` の出力形式が変わると、候補は読めなくなる。推測では補わない
- id の末尾が段階を表すという命名に頼る。命名が変わっても、組み直した id が一覧に無ければ起動を拒むので、一覧にない id が CLI へ渡ることはない。段階の語彙が増えたときは、分けない model として出るだけで、起動はできる
- effort の一覧を読むたびに `agy` を起動する（2〜3 秒）。モデルを選んでから effort が出るまで待つ

## Alternatives

- **`--effort` で段階を渡す**: `gemini-4-neon-high` に `--effort low` を足したときの結果を hwc から確かめられない。段階を含まない id を CLI は受け付けるとも限らない
- **id を 1 つの選択肢のまま出す**: 実装は要らないが、他のエージェントと effort の選び方が違い、段階だけを変える操作がモデルの選び直しになる。effort の表示も出せない
- **CLI の既定モデルで起動する**: 選ぶ手間は無いが、[起動](agent-launch.md) の「モデルを明示する」に反する
- **`conversations/<id>.db` を読む**: protobuf の内部形式に依存する。会話を読むなら `transcript.jsonl` を使う
- **`transcript_full.jsonl` を読む**: ツールの結果なども切り詰めずに持つが、hwc が出す本文は `transcript.jsonl` と同じ。大きいファイルを毎回読むだけになる
- **`agy` を `--print` / `acp` で動かして会話を取る**: 実行中の TUI とは別のプロセスになり、TUI の会話を読めない
