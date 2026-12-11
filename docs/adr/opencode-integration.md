# OpenCode の会話はローカルサービスの HTTP API から読み、候補を読むときだけ hwc がサービスを起動する

- Status: Accepted

## Context

Herdr は OpenCode のペインに `agent_session: { agent: "opencode", source: "herdr:opencode", kind: "id", value: "ses_..." }` を返す。OpenCode は TUI とバックグラウンドサービスを分け、会話はサービスが持つ。サービスは `$XDG_STATE_HOME/opencode/service.json`（既定は `~/.local/state/opencode/service.json`）に `url` と `password` を書き、`opencode:<password>` の Basic 認証で HTTP API を提供する。

会話の保存先には SQLite（`opencode.db`）もあるが、1GB を超え、スキーマは内部実装で、実行中セッションの読み出し経路としても安定していない。サービス API は TUI が見ているものと同じ射影を返す。

モデルと effort の候補もサービスの API から読む。サービスが止まっていると候補を読めず、hwc から OpenCode を起動できない。サービスを起動するには端末で `opencode service start` を打つしかなく、スマホからは操作できない。

## Decision

- 会話はサービスの HTTP API から読む。`service.json` は要求のたびに読み、`url` が `http` かつ loopback のときだけ使う。パスワードは BFF の中だけに置く
- 会話は `GET /api/session/:id/context`（最後の compaction 以降）、選択モデルは `GET /api/session/:id`、context window は `GET /api/model` の `limit.context` から取る
- 出すのは user と assistant の `text` パートだけ。reasoning・tool・shell・system・synthetic は出さない。例外は応答待ちの質問で、次の項に従う
- 入力の送信は Herdr の `pane.send_input` を使う。サービスの API からメッセージを送らない
- 質問（`question` ツール）は、サービスが保留している form として読み、サービスの API で答える。`GET /api/session/<id>/form` のうち `metadata.kind` が `question` の先頭 1 件を応答待ちにする（form の `id` が `toolUseId`、field が 1 問で、`description` が質問文、`title` が見出し）。答えられるのは `string`（`options` あり。単一選択）と `multiselect` だけで、`custom` が真の質問だけが自由入力を受ける。それ以外の field、`hidden` や `when` の付いた field、4 問・10 択を超える form は応答待ちにせず、端末出力に倒す（一部だけ出すと、答えられない項目を残したまま TUI が待ち続ける）。回答は `POST /api/session/<id>/form/<formID>/reply` に `{ answer: { <field.key>: 値 } }` を送る。値は単一選択と自由入力が文字列、複数選択が文字列の配列で、選択肢は `label` ではなく `value`。サービスは全問に答えているかを検証せず、一部だけの回答も受理する（204）ので、BFF が送る直前に form を読み直し、`toolUseId`・質問文・ラベルと照合して、全問が揃うときだけ送る。204 が成功、404 と 409 は「もう待ちではない」。保留でなくなった form は一覧から消える（2.5.1 で確認）。TUI にキーも本文も送らず、入力欄にも触れない。Herdr の `blocked` は答える条件にしない（待ちの正はサービスの form）。form を読めないときは応答待ちを出さず、`blocked` の間は端末出力を見せる（[入力](agent-input.md)）
- モデル候補は `GET /api/model?location[directory]=...` の `enabled: true` のモデル、effort 候補はそのモデルの `variants[].id` から読む。無料かどうかは `cost` の全項目が 0 かで判定して候補に印を付ける（`-free` の名前は慣習で、0 円でも付かないモデルがある）。モデルを指定した起動は `POST /api/session` で新しいセッションを作り、`--session <id>` で開く
- effort だけの切り替えは、入力欄ではなくサービスの API で書く。`POST /api/session/<id>/model` に、セッションの provider と model の ID を変えず、変更後の `variant` を `{ model: { providerID, id, variant } }` の形で送る（`model` で包まないと 400。2.5.1 で確認）。サービスは `variant` を検証せず保存する（存在しない値も 204）ので、BFF が候補の `variants[].id` と照合する。省略すると `default` に戻る。完了は `GET /api/session/<id>` の `model.variant` で確かめる。稼働中の TUI は 2 秒以内に表示が追従し、次のターンも書いた `variant` で動く（2.5.1 で確認）。`variant` は候補の語のまま、起動時の選択と同じく effort として扱う。この書き込みは `variant` だけでなくモデルも指すので、書き込みの中でセッションを読み、読んですぐ書く（間に状態の取り直しなどを挟まない）。セッションが持つモデルが、候補を確かめたモデルと違えば書かない（取得の間に端末で別のモデルへ変えられると、戻してしまう）。照合は表示用の読み取りと分け、`/context` は読まない。セッションにモデルが無いときは照合できず、候補のモデルをそのまま書く。入力欄に触れないので下書きの誤爆は無い（[入力](agent-input.md)）
- hwc から起動する OpenCode には、Herdr ペインでの作法を書いたノートを、新しいセッションの指示エントリ（`PUT /api/experimental/session/<id>/instructions/entries/hwc-herdr`）で足す（[MCP](mcp-server.md)）。モデルを指定しない起動も、モデルなしで新しいセッションを作って足し、`--session <id>` で開く。足せなくても起動は続ける。モデルを指定した起動でセッションを作れないときだけは、指定を守るために起動を失敗にする。実験的な API なので、変わると知識が無いまま動く。委譲ロールで起動した OpenCode は、ロールの指示を同じエントリにノートの前へ連結して置き、置けなければ起動を失敗にする。`/new` のあとのセッションにはロールの指示も付かない（[MCP](mcp-server.md)）
- 委譲された OpenCode が結果を返す経路は、shell から hwc の入口へ `delegate_reply` を送るヘルパーで、依頼の前置きがコマンドを案内する。OpenCode のシェルツールは共有サービスの環境で動くため、返す側のペイン ID はコマンドの引数で渡す。承認を求められる設定の利用者は、返却が承認待ちで止まる（[MCP](mcp-server.md)）
- 候補を読む操作でサービスが未起動と分かったら（`service.json` が無い、または接続が拒否された）、BFF が `opencode service start` を 1 回実行して読み直す。同時に来た読み取りは 1 回の起動を待ち合わせる。起動はホームディレクトリで、`HERDR_*` を除いて行う。会話の読み取りからは起動しない
- 背景シェルは、ターンが終わっても footer に `↓ N shell` を残す。hwc はペインが `done` の間だけ `pane.read` の `detection` からその数を読む（[エージェント対応](../agent-support.md)）
- hwc はサービスを止めない

## Consequences

- 会話の表示は `/api` と `service.json` の形に依存する。`/api` は experimental と明記されている。変わったら端末出力に戻る
- BFF と OpenCode が同じユーザー・同じマシンで動く前提になる
- 圧縮前のトークン数は API から取れないので、圧縮の区切りに数字は出ない
- 質問の読み書きは `/api` の form に依存する。形が変わると応答待ちが出ず、端末で答える。答えた質問と答えは、text パートだけを読む会話には残らない
- サービスの起動直後は、場所ごとの最初のモデル一覧が空で返ることがある（2.5.1 で確認）。effort の候補が読めなかったときは、再取得で読み直す
- OpenCode を開かない限りサービスは起動しない。起動したサービスは hwc を止めても残る

## Alternatives

- **SQLite を直接読む**: サービスが要らないが、内部スキーマと巨大なファイルに依存する
- **「サービスを起動」ボタンを出す**: 起動を利用者の操作に限れるが、OpenCode を開いた時点で使う意図ははっきりしており、毎回 1 回多く押させるだけになる
- **hwc の起動時にサービスも起動する**: 候補をすぐ読めるが、OpenCode を使わないときもサービスが常駐する
