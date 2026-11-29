# Antigravity CLI は agy を Herdr の agent.start で起動し、会話は読まない

- Status: Accepted

## Context

Herdr は Antigravity CLI を kind `agy` として知っている。`herdr agent start --kind agy` で起動でき、Herdr が `~/.gemini/config/hooks/` に入れる hook が、最初のターンで `agent_session: { agent: "agy", source: "herdr:antigravity_cli", kind: "id", value: "<conversation id>" }` を報告する。起動直後は `null` のままで、ペインが `idle` になっても会話 ID は無い（agy 1.5.19 で確認）。

`agy --model <id>` でモデルを指定できる。候補は `agy models` が標準出力へ 1 行 1 モデルの `<id>\t<表示名>` で返す（進捗は標準エラー出力）。ネットワークを使い、約 2 秒かかる。reasoning の段階は `--effort` でも指定できるが、候補の id にも `-low` `-high` のように含まれ、別の段階としては返らない。

会話は `~/.gemini/antigravity-cli/conversations/<id>.db`（SQLite の protobuf blob）と、`brain/<id>/.system_generated/logs/transcript.jsonl` に残る。前者は内部形式で、後者は 1 行 1 ステップの JSONL。

信頼していないフォルダで起動すると、`Do you trust the contents of this project?` で止まり、`agent.start` は `agent_not_ready`（`blocked`）を返す。

## Decision

- kind は Herdr と同じ `agy`、表示名は Antigravity。変換表を持たない
- hwc の画面からは、モデルを明示して `agent.start` で起動する。引数は `--model <id>` だけ。候補は `agy models` の id と順序をそのまま使い、提供元は固定値 `agy` を識別にだけ使う
- effort は選択肢にしない。モデルの id が段階を含み、`--effort` との組み合わせの意味が CLI から読み取れないため。`--effort` は渡さない
- 候補を読む `agy models` は、新しいペインの cwd で `HERDR_*` を外して実行し、時間に上限を置く。読めなければ候補は出ず、起動できない（[起動](agent-launch.md)）
- 会話は読まない。ペインは端末出力として扱い、入力・停止は共通の経路を使う（[入力](agent-input.md)）。停止の Esc は、実行中の agy を中断して `done` に戻すことを確かめた
- 信頼確認には答えない。`agent_not_ready` は [起動](agent-launch.md) に従い成功として扱い、端末で答える
- 設定画面のグローバルスキル一覧は出さない（[スキル](agent-skills.md)）

## Consequences

- 入力欄にはアイコンだけが出て、モデルや使用量は出ない。会話の表示・引用・添付・コマンド候補は使えない
- 候補を読むたびに `agy` を起動する。未ログインやネットワーク断では候補が出ず、再取得になる
- 起動時の信頼確認は端末で行う。信頼済みでないフォルダでは、起動が確認画面で止まる
- `agy models` の出力形式が変わると、候補は読めなくなる。推測では補わない

## Alternatives

- **`--effort` を別の段階として出す**: id に段階が含まれるため二重になる。`gemini-4-neon-high` に `--effort low` を足したときの結果を hwc から確かめられない
- **CLI の既定モデルで起動する**: 選ぶ手間は無いが、[起動](agent-launch.md) の「モデルを明示する」に反する
- **`conversations/<id>.db` を読む**: protobuf の内部形式に依存する。会話を読むなら `transcript.jsonl` を使う
