# Antigravity CLI は agy を Herdr の agent.start で起動し、会話は transcript.jsonl から読む

- Status: Accepted

## Context

Herdr は Antigravity CLI を kind `agy` として知っている。`herdr agent start --kind agy` で起動でき、Herdr が `~/.gemini/config/hooks/` に入れる hook が、最初のターンで `agent_session: { agent: "agy", source: "herdr:antigravity_cli", kind: "id", value: "<conversation id>" }` を報告する。起動直後は `null` のままで、ペインが `idle` になっても会話 ID は無い（agy 1.5.19 で確認）。

`agy --model <id>` でモデルを指定できる。候補は `agy models` が標準出力へ 1 行 1 モデルの `<id>\t<表示名>` で返す（進捗は標準エラー出力）。ネットワークを使い、2〜3 秒かかる。reasoning の段階は id の末尾に `-low` `-medium` `-high` `-xhigh` `-max` として含まれ、別の値としては返らない（`gemini-4-neon-high`。1.5.20 で観測したのは `max` を除く 4 つで、`max` は `--effort` の語彙に合わせた）。モデルごとに持つ段階が違い（`gemini-4-neon` は 4 段階、`gemini-4-carbon` は `xhigh` が無い）、段階を持たない id もある（`gemini-pro-orchestrator`。`-neon` `-argon` はコードネームで段階ではない）。`--effort`（`low|medium|high|xhigh|max`）でも指定できるが、段階を含む id に足したときの意味は CLI から読み取れない（agy 1.5.20 で確認）。

会話は `~/.gemini/antigravity-cli/conversations/<id>.db`（SQLite の protobuf blob）と、`brain/<id>/.system_generated/logs/transcript.jsonl` に残る。前者は内部形式で、後者は 1 行 1 ステップの JSONL。`transcript.jsonl` はステップが終わってから追記され、応答の途中や中断したターンの assistant は書かれない。行の種類は `USER_INPUT`、`PLANNER_RESPONSE`（モデルの応答。本文の `content`、`model`、tokens、ツール呼び出し）、`GENERIC`（ツールの結果）、`SYSTEM_MESSAGE`。利用者の入力は `<USER_REQUEST>` で包まれ、後ろに時刻や設定変更の注記が付く。ツールの結果・thinking・ツール呼び出しの引数は、長いと `truncated_fields` を付けて切り詰められるが、利用者の入力と応答本文は切り詰められない（agy 1.5.19 で確認）。`/new`（`/clear`）は新しい会話 ID を作り、Herdr の `agent_session` は次のプロンプトで切り替わる。

信頼していないフォルダで起動すると、`Do you trust the contents of this project?` で止まり、`agent.start` は `agent_not_ready`（`blocked`）を返す。画面は `Accessing workspace:` の次に信頼対象の完全なパス、タイトル、`Antigravity CLI requires permission to read, edit, and execute files here.`、`> Yes, I trust this folder` / `No, exit`、`↑/↓ Navigate · enter Confirm` を出し、その下に右寄せで status line（`auto · Gemini 4 Neon · high` など）を出す。起動直後は mode がまだ出ず、`Gemini 4 Neon · high` のように区切りが 1 つだけの status line になる。既定は `Yes` で、Enter で確定する。

モデルがツールを実行する前に、agy は承認のダイアログ（`Run this command?`）を開くことがある（共有リポジトリへ公開するスクリプトの実行など）。画面は `Command` の見出しと理由、`Requesting permission for:` の下に折り返されたコマンド、`Run this command?`、`> 1. Yes, run command` / `2. Yes, and always allow in this conversation for commands that start with '<path>'` / `3. ... (Persist to settings.json)` / `4. No, cancel`、フッター `↑/↓ Navigate · tab Amend · ctrl+g edit/expand command`、status line `esc to cancel ...` を出し、既定のカーソルは 1 番にある。Enter が 1 回だけの承認、Esc が取り消しになる。Herdr はこの間ペインを `blocked` にする（agy 1.5.20 / Herdr 0.9.5 で確認）。

モデルが `ask_question` を呼ぶと、TUI は質問ごとに 1 ページのダイアログ（`Question N/M:`）を開いて答えを待つ（agy 1.5.20 で確認）。呼び出しは `PLANNER_RESPONSE` の `tool_calls` に入り、ダイアログが開いている間にもう transcript に書かれている。引数 `questions` は、`question`・`options`（文字列の配列）・`is_multi_select` を持つ要素の配列を JSON 文字列にしたもの。答えは後続の `GENERIC` 行に `A<番号>: <答え>` として並び、複数選択の答えは `, ` でつなぐ。

- 各ページのカーソルは先頭の項目から始まり、選択肢の次に `Write-in...` の項目がある。`↓` `↑` で動かす
- 単一選択は Enter で選んで次のページへ進む。複数選択は space で切り替え、Enter でそのページを確定して次へ進む。どちらも最後のページの Enter は全体の確定になる。`→` `←` はページを移るだけで、答えは確定しない
- `Write-in...` で Enter を押すと `Your answer:` の入力欄が開き、本文を打って Enter で確定する。答えは打った本文になる。複数選択でも、切り替えではなく本文だけが答えになる
- Esc は質問の取り消しではなく「スキップ」で、結果は `A1: User Skipped` になり、モデルは次のターンを続ける
- 1 回のキー送信に、ページをまたいだキー列を続けて入れても、順に処理される

Herdr（0.9.5）が `blocked` と検出するのは、選択肢を 1 つ選ぶページ（フッターが `enter Select`）だけ。複数選択のページと `Write-in` の入力中は `done` のままで、そのとき通常の入力を送ると、Enter がダイアログの確定になり、空の答えで確定する。

## Decision

- kind は Herdr と同じ `agy`、表示名は Antigravity。変換表を持たない
- hwc の画面からは、`--model <id>` を指定して `agent.start` で起動する。`<id>` は選んだ model と effort から組み直した、`agy models` が返した値。提供元は固定値 `agy` を識別にだけ使う。Herdr ペインでの作法を書いたノートと委譲ロールのプロンプトは `--add-dir` で渡すプラグインの `rules/AGENTS.md` に含め、MCP が有効なら同じプラグインの `mcp_config.json` と許可設定も足す（[MCP](mcp-server.md)）
- model と effort は分けて選ぶ。id の末尾が `-low` `-medium` `-high` `-xhigh` `-max` のものは、接尾辞を除いたものを model、接尾辞を effort として、同じ model の行を 1 つの候補にまとめる。model の並びは `agy models` が返した順。effort の並びは弱い順（`low` `medium` `high` `xhigh` `max`）に直す。`agy models` の行は段階の強さ順に並ばず（`high` `xhigh` `medium` `low`）、返した順のままでは強い段階が先頭に来るため。接尾辞が段階の語彙に無い id（`-neon` など）は分けず、effort なしの model として出す
- 組み直した `<model>-<effort>` が `agy models` に無ければ、起動を失敗にする。段階を持つモデルは effort なしでは起動できない（接尾辞を除いた id は、CLI が知るモデルではない）。`--effort` は渡さない。段階を含む id に足したときの意味が分からず、組み直した id なら、CLI が返した値だけを渡せるため
- 候補を読む `agy models` は、新しいペインの cwd で `HERDR_*` を外して実行し、時間に上限を置く。model の一覧・effort の一覧・起動のそれぞれで読み、起動は 1 回の出力で model と effort の両方を確かめる。読めなければ候補は出ず、起動できない（[起動](agent-launch.md)）
- 会話は、Herdr が報告する会話 ID から `brain/<id>/.system_generated/logs/transcript.jsonl` を読み取り専用で読む。ID は UUID の形だけを通し、パスに連結する前に確かめる。`conversations/<id>.db` は読まない。保存先は `~/.gemini/antigravity-cli`。agy には保存先を変える環境変数が無いので、E2E だけが `HWC_AGY_HOME` で差し替える
- 出すのは `USER_INPUT` の `<USER_REQUEST>` の中身と、`PLANNER_RESPONSE` の本文だけ。ツールの呼び出しと結果、thinking、system の行は出さない。モデルと effort は最新の応答の `model` を、起動時の選択と同じ規則で分けたもの（`gemini-3.8-flash-low` なら `gemini-3.8-flash` と `low`）。コンテキストは窓が無いので推測せず `null`、圧縮の区切りも持たない
- 会話 ID は最初のプロンプトの後にしか報告されない。起動の完了は会話 ID を待たず、エージェントが検出されれば開く。hwc が起動したペインは、会話 ID が付くまで空の会話で始め、見出しのトグルで端末出力へ切り替えられる（hwc 起動の判定は [Codex 連携](codex-integration.md) と同じ）。hwc の外で起動したペインは端末出力のまま、最初の送信の後に会話ビューへ切り替わる
- 入力・停止・添付は共通の経路を使う（[入力](agent-input.md)、[添付](attachments.md)）。停止の Esc は、実行中の agy を中断して `done` に戻すことを確かめた。添付は本文の注記のパスで渡り、agy が注記のファイルを読めることを確かめた
- フォルダ信頼確認の既定の `Yes, I trust this folder` だけを Web から答える。判定は `pane.read` の `detection` で、最後に現れた `Accessing workspace:` の次の行に完全なパスがあり、タイトル・注意文・`> Yes, I trust this folder`・`No, exit`・`↑/↓ Navigate · enter Confirm` が揃い、`> Yes` が選択中のときだけ答える。タイトルと注意文は端末幅で折り返されるので空白を畳んで照合する。フッターの下の status line は 0 または 1 行だけ許す。パスが折り返されて完全なパスを 1 行で読めないときは答えない。答え方は [入力](agent-input.md) に従い、Enter を 1 回だけ送る。`agent_not_ready` は [起動](agent-launch.md) に従い成功として扱う
- Herdr が管理する linked worktree の中で、起動するペインの cwd がそのチェックアウトの中にあるときだけ、cwd を信頼済みにして起動し、確認を出さない。hwc が切った worktree は同じリポジトリで作業を続ける場所で、起動のたびに同じ確認をさせても判断は変わらない。Herdr は本体のチェックアウトにも worktree 情報を付ける（`managed`）ので、`is_linked_worktree` が真のものだけを対象にする。内外は、チェックアウトと cwd をそれぞれ OS の実体解決（シンボリックリンクと `..` をたどる）で比べる。リンクのまま字句で比べたり、先に `..` を畳んだりすると、チェックアウトの中に見える外へのリンクを信頼してしまう。チェックアウトの外へ cd したペインや、どちらかを解決できないときは信頼せず、確認を出す。agy は同じ `--settings` を複数渡すと最後の 1 つだけを読むので、プラグインの `permissions` と同じ JSON に `trustedWorkspaces` を足す。`--settings` はセッション限りの上書きで `settings.json` には保存されない
- 背景タスク（ターンが終わっても走り続けるもの）は、ペインが `done` の間だけ `pane.read` の `detection` から status line 末尾の `· N task(s) · /tasks` を読む。0 のときと、custom statusLine や折り返しで項目が無い画面では出さない。画面そのものが読めないときは前回の値を保つ（消えたと決めつけない）。2 秒ごとに読み、数が変わったときだけ状態を配り直す（[エージェント対応](../agent-support.md)）
- 承認のダイアログは、`pane.read` の `detection` に `Run this command?` と `> 1. Yes, run command`、`2.` `3.`、`4. No, cancel`、フッター、`esc to cancel` が揃い、カーソルが 1 番にあるときだけ承認待ちとして読む。タイトル・選択肢・フッター・status line の固定文言と `Requesting permission for:` は、狭い端末幅で折り返されても空白を畳んで照合する。`2` `3` の行はコマンドのパスが入って折り返されるので、行頭だけを確かめる。コマンドは `Requesting permission for:` から `Run this command?` までを 1 行にしたものを表示にだけ使い、送るキーはここから作らない。id はダイアログの同じ描画が続く間は同じで、コマンド・選択肢・status line の行を、行頭・行末の空白と空行も含めて比べて決める。折り返し位置が変わった画面は、意味の違う空白の変化と区別できないので、古い id では答えさせず端末へ倒す（記録は残し、元の描画に戻れば同じ id と submitted を使う）。別のコマンドの承認に変わったときは新しい id を振る。読み切れない画面、承認のダイアログらしいのに答えられない画面、空の画面では記録を消さない（消すと、次の読み取りで新しい id が振られて未回答になり、二度目を送れてしまう）。status line の下に出力が続く回答済みのメニューは、承認待ちにも入力のガードにもしない
- 承認には `enter`（1 回だけの承認）か `esc`（取り消し）を 1 回だけ送る。`2` `3`（この会話では常に許可・settings へ保存）は送らない。送った後、ダイアログが画面から消えるか別の承認に変わるまで待ち、確かめられなければ 502 を返して再送しない。読み切れない画面と空の画面は「閉じた」とみなさない（再描画の途中で、ダイアログが消えたとは限らない）。押した後に画面が変わっていたら 409 で、端末で答える
- 承認のダイアログが画面にある間は、通常の入力と停止を `confirmation_pending` で拒否する（[入力](agent-input.md)）。本文の Enter が承認の確定になってしまうため。停止は `working` と `blocked` の間だけ画面を読み、それ以外の状態は従来どおり何もせず成功を返す（読めないペインで停止が失敗しないように）
- `GET /api/panes/:id/output` が返す interaction は、会話中の agy では承認だけを読む。信頼確認の読み取りは空の画面を `terminal` と返すので、会話中に走らせると会話が一瞬端末表示に落ちるため。質問のダイアログは会話のカードで答えるので interaction には含めず、入力と停止のガードだけが止める条件にする。信頼確認の判定は質問のダイアログを検出しない（[入力](agent-input.md)）
- 承認の判定で `detection` が読み切れないときは、信頼確認と同じく `terminal` を返して端末表示に倒す。ダイアログが無いとは言えないため、その間の送信もしない
- `ask_question` の待ちは、transcript の末尾が `ask_question` 1 つだけを呼ぶ `PLANNER_RESPONSE` のときに pending にする。`toolUseId` はステップ番号から作る（`agy:<step_index>`）。同じステップの他のツールの結果と区別できないものや、引数が切り詰められて読めないもの、質問が 4 問・選択肢が 10 を超えるものは読まない。切ると、末尾の `Write-in` の位置が画面とずれて別の項目を押す。BFF は会話を返すとき、`pane.read` の `detection` にダイアログ（`Question N/M:` と `↑/↓ Navigate`、または `enter Submit · esc Back`）があり、`M` が質問数と合うときだけ pending を返す。agy を終了した・再開したなどで transcript の末尾だけが質問のまま残っても、待ちにしない。Herdr の `agent_status` は条件にしない
- 質問にはダイアログをキーで操作して答える。BFF が pending を読み直し、画面が 1 ページ目で、先頭の項目にカーソルがあり、質問数が合うときだけ、答えをキー列にして送る（単一選択は選ぶ項目まで `down` と `enter`、複数選択は項目ごとに `down` と `space` を押して `enter`、自由入力は選択肢の数だけ `down` を押して `enter`、本文、`enter`）。本文はキーとして解釈させず、1 行に揃えて `pane.send_input` で打つ。送った後、結果の行が書かれて pending が消えるまで待つ。キーの途中で失敗しても再送しない。答えられるのは、選択肢のラベルか自由入力のどちらか一方で、質問ごとに揃っているときだけ
- 質問のダイアログが画面にある間は、通常の入力を `confirmation_pending` で拒否する。Herdr の状態が `done` でも、送った本文の Enter が空の答えでダイアログを確定させるため。画面の判定は、承認と同じ読み取りで行う（[入力](agent-input.md)）。Web の入力欄は、カードが出ている間は閉じる
- 答えが出た質問は、質問と回答の組として会話へ出す（Claude の AskUserQuestion と同じ形）。結果の行の答えが選択肢のラベルなら選択肢の回答、それ以外なら自由入力として読む。スキップと、答えの欠けた結果は出さない
- 設定画面のグローバルスキル一覧は出さない（[スキル](agent-skills.md)）

## Consequences

- 入力欄にモデルと effort は出るが、使用量・コンテキストは出ない。コマンド候補、モデルの切り替え、過去の発言の編集、実行中の段階（activity）は使えない。承認は 1 回だけの可否を Web から答えられ、「常に許可」と settings への保存、`ask_question` と承認以外の応答待ちは端末で行う
- 応答は 1 ステップが終わってから書かれるので、長い応答は終わるまで会話に出ない。送った発言は、応答より先に会話へ出る
- 読めない構成（保存先が違う、ファイルが無い）では、端末出力のままになる
- 候補を読むたびに `agy` を起動する。未ログインやネットワーク断では候補が出ず、再取得になる
- 信頼確認の既定の Yes は Web から答えられる。Herdr が管理する linked worktree の中では確認が出ず、起動直後に `blocked` にならないので、要対応の Discord 通知も飛ばない（[Discord](discord-notification.md)）。本体のチェックアウト、チェックアウトの外へ cd したペイン、worktree として登録していないフォルダでは、確認画面を読めれば Web から続行でき、文言や折り返しで読めないときだけ端末で答える
- `agy models` の出力形式が変わると、候補は読めなくなる。推測では補わない
- id の末尾が段階を表すという命名に頼る。命名が変わっても、組み直した id が一覧に無ければ起動を拒むので、一覧に無い id が CLI へ渡ることはない。段階の語彙が増えたときは、分けない model として出るだけで、起動はできる
- effort は id の末尾なので、段階だけを変える操作はモデルの選び直しになる。実行中の effort は切り替えない
- effort の一覧を読むたびに `agy` を起動する（2〜3 秒）。モデルを選んでから effort が出るまで待つ
- 質問に答えるには、ダイアログの操作（`↓` / space / Enter の意味、Write-in の項目の位置）に頼る。操作が変わると結果の行が書かれず、答えが届いたと確かめられないので 502 を返す。ダイアログが先頭に無いとき（端末で先に動かした・折り返しで読めない）は 409 で、端末で答える
- 質問と承認のたびに、会話を返す前に画面を 1 回読む（ダイアログが無いときの待ちを落とすため）。読めないときは待ちにしない
- 承認の画面は文言と選択肢の並びに依存する。読めない版や、折り返しでコマンドを読めない画面では答えず、端末に倒す

## Alternatives

- **`--effort` で段階を渡す**: `gemini-4-neon-high` に `--effort low` を足したときの結果を hwc から確かめられない。段階を含まない id を CLI は受け付けるとも限らない
- **id を 1 つの選択肢のまま出す**: 実装は要らないが、他のエージェントと effort の選び方が違い、段階だけを変える操作がモデルの選び直しになる。effort の表示も出せない
- **CLI の既定モデルで起動する**: 選ぶ手間は無いが、[起動](agent-launch.md) の「モデルを明示する」に反する
- **`conversations/<id>.db` を読む**: protobuf の内部形式に依存する。会話を読むなら `transcript.jsonl` を使う
- **`transcript_full.jsonl` を読む**: ツールの結果なども切り詰めずに持つが、hwc が出す本文は `transcript.jsonl` と同じ。大きいファイルを毎回読むだけになる
- **承認は端末で行う（以前の判断）**: 誤操作で任意のコマンドを承認させないため。スマホからは作業が止まるので、画面を厳密に照合し、1 回だけの承認と取り消しに限って Web から送る
- **「常に許可」や settings への保存も Web から選ぶ**: 押した後の影響が会話と CLI の設定に残り、取り消し方の説明が要る。まず 1 回だけの承認に限る
- **起動時に承認を無効化する（`--dangerously-skip-permissions` など）**: Web からの入力で任意のコマンドが無承認で走る。採らない
- **`settings.json` の `trustedWorkspaces` に worktree のパスを追記する**: 確認は出なくなるが、消した worktree のパスが設定に溜まり続け、hwc が利用者の設定を書き換えることになる。起動のたびに `--settings` で渡せば、そのセッションだけに効く
- **Esc でダイアログを閉じて、選んだ内容を通常の発言として送る（Claude と同じ）**: Esc は `User Skipped` という結果になり、モデルが次のターンを走らせる。答えを送る前に、スキップに対する応答が始まり、同じ質問をもう一度開くことがある
- **Herdr の `blocked` の間だけ待ちとして扱う**: 複数選択のページと `Write-in` の入力中は `blocked` にならない。その間は入力欄が開き、送った本文が空の答えでダイアログを確定する
- **`agy` を `--print` / `acp` で動かして会話を取る**: 実行中の TUI とは別のプロセスになり、TUI の会話を読めない
