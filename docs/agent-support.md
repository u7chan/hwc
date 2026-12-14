# エージェント対応状況

hwc が各エージェント CLI のどこまでを Web から扱えるかを 1 ページで把握するための表。仕様の正は実装と ADR で、この表は俯瞰用。実装や ADR を変えたら、同じ変更でこの表も更新する。

最終確認: 2026-11-23（Herdr 0.9.5、`bun run e2e:serve` の架空 Herdr）。Codex は 2026-12-02 に実 Herdr + Codex CLI 0.172.0 / 0.173.0（gpt-6-luna、承認への回答を含む）、生成中の端末出力も 2026-12-02 に 0.173.0（gpt-6-luna）、`/new` が実行先を尋ねること、`/clear` は尋ねずに新しい会話を始め、最初の発言まで Herdr が旧会話 ID を返すことは 2026-12-14 に 0.177.4 で確認。OpenCode は 2026-11-27 に実 Herdr + OpenCode 2.4.2 で、Antigravity は 2026-11-29 に実 Herdr + agy 1.5.19（起動・停止・会話の読み取り・添付・信頼確認）で、質問への回答は agy 1.5.20 で確認。Claude の起動時の信頼確認の画面（ホーム・ワークツリー・↓ でのカーソル移動）は 2026-12-04 に実 Herdr + Claude Code 2.1.335 で確認。Codex の契約の利用枠は 2026-12-03 に実機の Codex CLI 0.172.0 で読み取りを確認（週の枠だけが返り、5 時間枠は無いアカウント）。Claude の契約の利用枠は 2026-12-04 に実機の Claude Code 2.1.335（Pro）で確認（Max など別のプランの表記は未確認）。Antigravity の契約の利用枠は 2026-12-04 に実機の agy 1.5.23 で確認（`gemini-5h` と `gemini-weekly` の 2 枠。未接続の状態は実機で作れず、`agy models` の終了コードとサインイン文言は Issue の調査に基づく）。OpenCode Go の契約の利用枠は 2026-12-04 に実機の OpenCode 2.4.4 で確認（キーは `opencode.db` の `credential` から読み、`rolling`・`weekly`・`monthly` が返る。`status` が `ok` 以外のときの `percent` は未確認）。Pi の MCP 差し込み・`launch_agent` → `delegate` → `delegate_reply` 往復・会話の委譲表示・スイッチ OFF 挙動・未信頼フォルダでの信頼確認後の接続順は 2026-12-06 に実 Herdr + Pi 1.8.0（`opencode-go/deepseek-v4.1-flash`）で確認。

凡例:

- ○: Web から使える
- △: 条件付き、または一部だけ
- ×: 非対応（端末出力で操作する）
- –: そのエージェントに概念が無い
- 未確認: 実装はあるが、実 Herdr + 実 CLI で確かめていない

| 機能                                     | Pi                       | Claude                  | Codex                        | OpenCode         | Antigravity      |
| ---------------------------------------- | ------------------------ | ----------------------- | ---------------------------- | ---------------- | ---------------- |
| 起動（新規ペイン / ワークツリー / 名前） | ○                        | ○                       | ○                            | ○                | ○                |
| 起動時のモデル指定                       | ○                        | ○                       | ○                            | ○（hwc が起動）  | ○                |
| 起動時の effort 指定                     | ○                        | ○                       | ○                            | ○（hwc が起動）  | ○                |
| Web での会話表示                         | ○                        | ○                       | ○（hwc 起動）                | ○                | ○                |
| 送信・停止                               | ○                        | ○                       | ○                            | ○                | ○                |
| 背景タスクの実行中表示（ターン終了後）   | –                        | ○                       | ○                            | ○                | ○                |
| モデル・effort の表示                    | ○                        | ○                       | ○                            | ○                | ○                |
| 実行中のモデル・effort の切り替え        | △（effort のみ）         | ○（hwc 起動）           | ×                            | △（effort のみ） | ×                |
| コンテキスト使用量・usage                | ○                        | △（hwc 起動）           | ×                            | ○                | ×                |
| 契約の利用枠（5 時間・週）               | –                        | ○                       | ○                            | ○（Go のみ）     | ○                |
| 1h プロンプトキャッシュの残り時間        | –                        | △（transcript）         | –                            | –                | –                |
| 圧縮の区切り                             | ○                        | ○（要約あり）           | ○（要約なし）                | ○                | ×                |
| 会話のツール実行表示                     | ○                        | ○                       | ○（`commandExecution` のみ） | ×                | ×                |
| 添付ファイル（画像以外も可）             | ○                        | △                       | △                            | △                | △                |
| メッセージ内の画像プレビュー             | ○                        | ○                       | ○                            | ○                | ○                |
| 引用返信                                 | ○                        | ○                       | ○                            | ○                | ○                |
| 過去の発言の編集                         | ○（mypi 拡張）           | ×                       | ×                            | ×                | ×                |
| `/new` `/compact` の候補                 | ○                        | △                       | △                            | △                | △（`/new` のみ） |
| 起動時の信頼確認                         | ○                        | ○                       | ○                            | –                | ○                |
| 応答待ち（質問・承認）の表示             | △（mypi 拡張、質問のみ） | ○（hwc 起動）           | △（承認のみ）                | △（質問のみ）    | ○（質問と承認）  |
| 質問への回答                             | ○（mypi 拡張）           | ○（hwc 起動）           | ×                            | 未確認           | ○（質問のみ）    |
| ライブ activity                          | △（pi 拡張）             | △（hwc 起動は速度付き） | ×                            | ×                | ×                |
| 別のエージェントへの引継ぎ（送信先）     | 未確認                   | 未確認                  | 未確認                       | 未確認           | 未確認           |

- 会話のツール実行表示は、CLI が履歴に残したツール呼び出しを、会話の並びに畳んだ塊で出す。1 件はツール名・引数の 1 行要約・状態・時刻で、出力本文は出さない。結果が記録されていない呼び出しと、専用の行が出るツール（質問・`launch_agent`）は載せず、`delegate` と `delegate_reply` は載せる。Codex は `commandExecution` だけで、`fileChange` と `mcpToolCall` は対象外。OpenCode と Antigravity は未対応。設定画面の「呼び出し履歴」（hwc の入口を通った呼び出し）とは別で、統合しない（[会話のツール呼び出し](adr/chat-tool-calls.md)、[MCP](adr/mcp-server.md)）
- 契約の利用枠は、一覧の足元に出す 5 時間枠と週枠の使用率とリセット時刻で、会話のコンテキスト使用量とは別。取得は client の要求に応じて BFF が各 CLI の公式の読み取りから行う（[利用枠の取得](adr/usage-sources.md)）。Codex は App Server の `account/read` と `account/rateLimits/read` で読み、サブスクリプションの枠を持たないアカウント（API キーなど）は出さない。Claude は `claude auth status` で接続を確かめてから `claude --safe-mode -p "/usage"` の 2 行（`Current session` と `Current week (all models)`）だけを読み、API キーでの利用や未ログインは出さない。Antigravity は `agy models` で接続を確かめてから `agy -p "/usage" --output-format json` の `gemini-` で始まる bucket だけを `window` で 5 時間枠と週枠に振り分けて読み（Antigravity 経由の Claude・GPT の枠 `3p-*` は読まない）、未接続は出さない。OpenCode は Go のプランに限り、公式 CLI に経路が無いので、OpenCode の `opencode.db` の `credential`（`integration_id` が `opencode` で有効な行）のキーで `https://opencode.ai/inference/go/v1/usage` を取り、`rolling`（5 時間）と `weekly` だけを読む。キーは保存・ログ・応答に出さず、リダイレクトは追わない。`opencode.db` が無い・該当の行が無い・403（契約が無い）は出さない
- 添付ファイルの UI 自体はエージェントのペインで使える（最初のプロンプトまで会話 ID が付かない Antigravity や Codex でも最初の送信から添付できる）が、hwc は実体を CLI へ渡さず、本文に `<attached_files>` のパス注記を足すだけ。Pi はこの経路を前提にしている（[添付](adr/attachments.md)）。Codex と OpenCode は、それぞれの CLI がそのパスを読めるか次第（[OpenCode 連携](adr/opencode-integration.md)、[Codex 連携](adr/codex-integration.md)）。Claude の注記は `$HWC_STATE_DIR/attachments/<pane-id>/` を指し、チェックアウトの外なので、CLI が読むときに権限確認が出たら端末で承認する（[添付](adr/attachments.md)）
- Pi と Codex、Antigravity、Claude のフォルダ信頼確認は、専用ビューで「信頼して続行」だけを回答できる（[Codex 連携](adr/codex-integration.md)、[pi 連携](adr/pi-integration.md)、[Antigravity 連携](adr/antigravity-integration.md)、[Claude 連携](adr/claude-integration.md)）。それ以外の選択肢は端末で行う。Claude はホームフォルダとワークツリーでも答えられ、ワークツリーではリポジトリ全体が信頼の範囲としてカードに出る。警告付きの確認は端末で答える
- Codex のコマンドの承認は、会話の末尾にカードを出し、1 回だけの承認（Enter）と拒否（Esc）を答える。「今後は確認しない」と、ネットワーク・MCP などのほかの承認は端末で行う。画面を読めないときは端末出力のままになる（[Codex 連携](adr/codex-integration.md)）
- Claude の `blocked` 中（質問・権限確認の待ち）は、hwc の入力欄を閉じる。待ちが読めないとき（hwc 外で起動した Claude など）は、本文は端末出力のままで、応答は Herdr のターミナルで行う。hwc から起動した Claude の質問は、待ちが読めればカードから答えられ（下）、権限確認（承認）は端末で行う。入力欄が戻れば `blocked` は解けている。起動時の信頼確認は、Pi と Codex、Antigravity と同じく専用ビューで「信頼して続行」と答える
- Claude の質問・承認の応答待ちは、hwc から起動したペインだけ、`blocked` の間に会話の末尾へカードを出す（[Claude 連携](adr/claude-integration.md)）。hwc が起動時に渡す hook が待ちを状態ディレクトリへ書き、会話を読むときに重ねる。待ちが読めれば会話を維持し、入力欄・引用・添付・コマンドを閉じる。質問は、カードの選択肢か「その他（自由入力）」で全問に答えて「この内容で答える」を押す。質問が 2 つ以上のときは 1 問ずつのページ（タブ）に分かれ、最後の「確認」ページで答えを見直してから押す。単一選択は選ぶと次のページへ自動で進み、確認から直したときは確認へ戻る。hwc は Esc でダイアログを閉じ、transcript に `tool_result` が現れてから、選んだ内容を通常の発言として送る（[Claude 連携](adr/claude-integration.md)）。閉じたと確かめられなければ本文は送らず、「端末で答えてください」を出す。承認は hwc からは送らない。カードの「端末出力を見る」で端末の画面を見て、「会話に戻る」で戻る。待ちが読めないとき（hwc 外で起動した Claude など）は今までどおり端末出力になり、応答は端末で行う。回答後は、Web でも TUI でも、質問と回答が会話のバブルとして残る。質問には選択肢と選択済みが付き、回答には選択肢か自由入力かの種別が付く
- pi の `ask_user` は、mypi 拡張があるペインで、セッションの隣の pending ファイル（`<session path>.ask.json`）を会話の末尾のカードにする（[pi 連携](adr/pi-integration.md)）。Herdr が `blocked` の間だけカードを出し、入力欄・引用・添付・コマンド・過去の発言の編集を閉じる。選択肢は推奨を先頭に並べ、その説明に `推奨💡` を付ける。選択肢がある質問は 1 つ選ぶか、`freeText` が true なら「その他（自由入力）」から textarea に答え、自由入力だけの質問は最初から textarea に答える。「この内容で答える」を押すと、押した間だけスピナーを出し、pending が消えるまでカードを無効のまま残す。hwc はキーも本文も送らず、answer ファイル（`<session path>.ask.answer.json`）を書く。pending が消えるとカードが閉じる。`blocked` が解けると入力欄が戻る。pending が消えても `blocked` のままなら端末出力になり、入力欄は戻らない。回答を書けなかったときはカードに失敗を出し、端末で答える。mypi の無いペインは pending が無いので、このカードは出ない。回答後は、セッションの `ask_user` の tool call / tool result から、質問と回答が会話のバブルとして残る。質問には選択肢・選択済み・推奨が付き、回答には選択肢か自由入力かの種別が付く
- Claude のモデルと effort は、入力欄の + メニューの「モデルとエフォートを変更」から、会話を読める待機中のペインで切り替えられる。確認ダイアログを許可する hook を持つのは hwc 起動のペインだけで、hwc 外で起動した Claude は、キャッシュが温かいと確認ダイアログで止まり、8 秒待って失敗する。選んだ値を BFF が `/model` と `/effort` にして送り、確認ダイアログは hwc の確認を通ったものだけ hook が許可する（[Claude 連携](adr/claude-integration.md)）。モデルを変えるときは「次の応答は会話全体を読み直すため、遅く、使用量も増える」を出す。Claude は選んだ値を自分の既定にも保存するので、端末から起動する `claude` の既定も変わる（hwc から起動するペインは起動時に指定するので影響を受けない）。`PreModelSwitch` の hook を足す前に起動したペインも同じで、作り直すまで失敗し得る
- Codex の会話表示は、hwc が `--no-daemon` で起動し、SessionStart hook が会話 ID を報告できたペインだけ。すでに起動している Codex や hwc 外で起動した Codex は端末出力になる。SessionStart hook は最初のターンで走るため、hwc が起動した Codex は、起動直後は「まだ会話はありません」の空の会話で始まり、見出しのトグルで端末出力を見られる。最初のターンで hook が会話 ID を報告すると、読める会話に切り替わる（[Codex 連携](adr/codex-integration.md)）
- ライブ activity は、pi は拡張がセッションの隣に sidecar を書く場合だけ（[pi 連携](adr/pi-integration.md)）、Claude は transcript の進行行から導く（[Claude 連携](adr/claude-integration.md)）。pi は拡張が無いペイン、Claude は形式が読めない版のペインでは表示されない。Claude の生成中の `tok/s` は、hwc が `--plugin-dir` で渡す mod が状態ディレクトリへ書いた速度を重ねる（hwc 起動のペインだけ。[Claude 連携](adr/claude-integration.md)）
- Claude のコンテキスト使用量は、同じ mod が書く `{ tokens, window }` を会話のスナップショットに重ねる（hwc 起動のペインだけ。usage の内訳は出さない。[Claude 連携](adr/claude-integration.md)）。1h プロンプトキャッシュの残り時間は、transcript の完了応答から導く（hwc 起動・hwc 外を問わない。[Claude 連携](adr/claude-integration.md)）。入力欄のモデル・effort の隣に出す（幅ごとの表示と出さない条件は [Claude の要点](#claude)）
- 過去の発言の編集は、mypi がセッションに `hwc-capabilities` を残した pi ペインだけ。対象はテキストだけの発言で、添付付き・最後の発言は編集できない（[pi 連携](adr/pi-integration.md)）
- 別のエージェントへの引継ぎは、会話ビューを持つペインの + メニュー「別のエージェントで続ける」から始める。同じスペースに新しいタブを作って選んだエージェントを起動し、BFF が中断の注記・`git status --short`・`git diff --stat HEAD`・会話の抜粋（user と agent の本文、16 KiB 以内）を 1 メッセージにして `agent.prompt` で送る（[入力](adr/agent-input.md)、[起動](adr/agent-launch.md)）。会話ビューの要件は引継ぎ元だけに課し、送信先は最初の送信まで会話 ID の無い Codex と Antigravity も選べる。引継ぎ元が `working` の間は項目が無効になる。質問・承認の待ちで入力欄が閉じている間は、案内の行から始められる。送るのは、引継ぎ元と新しいペインが同じ Git のチェックアウトで、起動の間にどちらも変わっていないときだけ。`/new` の後、新しいセッションが報告されるまでは会話ビューと同じく空として扱い、送らない。非 Git のチェックアウトでは送らない。送らなかったときと、届いたか分からないとき（再送しない）は、新しいペインに通知を出す。送信先が初回の確認画面で止まると Herdr が拒否し、送らない。拒否されたときだけ、通知の「もう一度送る」から同じ本文を送り直せる（起動したときと同じエージェントとセッションのペインで、会話がまだ空で、`working` でなく、起動と同じチェックアウトと引継ぎ元の状態のとき。手動の入力が通った後は送らない）。表の○は、実機で起動直後の送信が通ったことを確かめた送信先にだけ付ける
- コマンド候補のガードは会話スナップショットに依存する。Codex は context が無いため履歴の小ささは効かないが、compaction の区切りは取れるので圧縮済みの判定は効く。Claude は compaction の区切りが取れるので圧縮済みの判定が効き、hwc 起動時だけ context があるので履歴の小ささも効く。空の会話では `/new` と `/compact` の候補が消える。OpenCode は圧縮済みの判定がほぼ効かない（[pi 連携](adr/pi-integration.md)、[Claude 連携](adr/claude-integration.md)）

## エージェント別の要点

### Claude

- 会話は `CLAUDE_CONFIG_DIR`（既定 `~/.claude`）配下の `projects/<project>/<session uuid>.jsonl` を読む（[Claude 連携](adr/claude-integration.md)）。Herdr が返す `agent_session` の id から transcript を引き、`parentUuid` を辿った active branch を射影する。圧縮の境界では `logicalParentUuid` を辿り直し、圧縮前の会話も並べる。hwc 外で起動した Claude も、同じユーザー・同じホストなら履歴が出る
- 出すのは user の本文と assistant の text と、ツール呼び出し（`tool_use`。上の「会話のツール実行表示」）。`tool_result` の本文 / thinking / 内部エントリ / サブエージェントは出さない。例外は、回答済みの AskUserQuestion で、`tool_use` の質問と答えから、質問と回答のバブルを合成して出す（[Claude 連携](adr/claude-integration.md)）。背景タスクの完了通知（`<task-notification>`）は発話と区別した `task` の行にし、要約と状態だけを畳んだ 1 行で出す。id と出力ファイルのパスは出さない（[Claude 連携](adr/claude-integration.md)）。別のペインのエージェントから hwc の MCP で届いた依頼と返却（先頭が `[hwc:delegate from=…]` と `[hwc:delegate_reply from=… status=…]`。[MCP](adr/mcp-server.md)）は、user の行のまま、送り元と返却の状態を持たせ、固定の注記を外した本文で出す。作業中の相手に届いた分は、CLI が transcript に `queued_command` で残し、user の行にならないので、会話に出ない。`<attached_files>` の注記は strip して名前だけのチップにする。Claude Code が貼り付けに付ける `<pasted_content>` の包みは、開きと閉じの id が揃った組だけを外す（[Claude 連携](adr/claude-integration.md)）
- ターンが終わった後も背景の Bash やエージェントが走っている間、`done` のままフッターに `· 2 shells · ↓ to manage` が出る。数える対象で語が変わり（`shell` / `monitor` / `background agent` / `background task`）、数に合わせて複数形になる。hwc はその数を読み、一覧・アクティブ一覧・タブ列で「背景で実行中」と出す。本文の `N shells still running` は履歴なので数えない（[Claude 連携](adr/claude-integration.md)）
- 実行中の段階（「考えています」「Read を実行中」など）は、transcript の `api-request` / `tool_use` / `tool_result` から導く（[Claude 連携](adr/claude-integration.md)）。要求と応答の対応が取れない版・形のときは出さない。ツールのときだけ、対象（Bash・Agent（旧 Task）は `description`、Read / Edit / Write は `file_path`、Grep / Glob は `path`。パスは末尾の名前だけ）を段階の行の右へ添える。assistant の本文は会話と重なり、thinking の本文は transcript にほとんど載らない。どちらも帯には出さない。`input.command` と検索式（`pattern`）は出さない
- 生成中の `tok/s` は、hwc が `claude-mod/` を `--plugin-dir` で渡して起動したペインだけ。`--plugin-dir` は 2.1.265 以降、mod は 2.1.287 以降。2.1.265〜2.1.286 は起動できるが速度だけ出ない。2.1.265 未満では起動自体が失敗する。mod が `turn.step` の差分から見えている出力の速度を推定し、`<state root>/claude/live/<session id>.json` に書く。段階が `thinking` / `writing` / `tool-call` で、書き込みが 2.5 秒以内のときだけ BFF が段階に重ねる（[Claude 連携](adr/claude-integration.md)）。数字は画面に流れている出力の推定で、`usage.output_tokens` とは一致しない。thinking が隠れるモデル・設定では請求上の output より小さく出る
- コンテキスト使用量は、同じ mod が `$.session.usage()` から `{ tokens, window }` を読んで live ファイルへ書き、BFF が会話のスナップショットに重ねる（[Claude 連携](adr/claude-integration.md)）。`window` は CLI が解決した値（1M など）で、hwc はモデル別の表を持たない。速度の鮮度（2.5 秒）が切れても使用量は残るが、圧縮より前に読んだ値は出さない（次のターンが終わるまで不明）。読んだ時刻を書かない版の mod で起動済みのペインは、圧縮後に使用量を出さない。hwc 外で起動したペインでは出ない。usage の内訳は `null` のまま
- 1h プロンプトキャッシュの残り時間は、transcript の完了応答の `usage` と、対応する `api-request` の送信時刻から導く（[Claude 連携](adr/claude-integration.md)）。入力欄にタイマーのアイコンと `42:18`、満了後は `切れ` と出し、狭い幅では `42m` / `切れ` に縮める（アイコンは変えず、満了後は色で示す）。入力を 1 行に畳む分割セルでは、入力欄に出さずモデル詳細パネルにだけ残す。1h の全量書き込みを確かめられない場合、圧縮やモデル・effort の変更より前、未確認・失効済みのときは出さない。hwc 外で起動した Claude でも transcript を読めれば対象。表示は残り時間の目安で、次の要求がヒットする保証ではない
- 質問（AskUserQuestion）と権限確認の応答待ちは、`blocked` の間だけ会話の末尾にカードで出す。実機の Claude Code 2.1.328 は待ちの間 transcript に `tool_use` を書かないので、hwc が `--settings` で渡す hook（`PreToolUse` / `PermissionRequest` など）が `claude/pending/<session id>.json` へ書いた質問・選択肢・複数選択を読む。それ以外のツールは名前と 1 行の要約だけにする。Esc で閉じても hook は呼ばれないので、解決は transcript の `tool_result` で知る。質問にはカードから答え、承認は端末で行う（[Claude 連携](adr/claude-integration.md)）。hook は hwc から起動したペインにだけ入る
- モデルと effort は transcript の `model` と `perTurnEffort` から出す。hwc から起動したペインは必ずモデルを指定しているので、最初の assistant が現れるまで起動時の指定で補う（[起動](adr/agent-launch.md)）。hwc 以外から起動したペインは、最初の応答まで出ない。入力欄は `Opus` / `Opus 5.5` のように表示名で出し、パネルに識別子（エイリアスまたは `claude-opus-5-5`）を出す。エイリアスの間は「起動時の指定」と注記する（[Claude 連携](adr/claude-integration.md)）。モデルは CLI のエイリアス（`fable` / `opus` / `sonnet` / `haiku`）、effort は `low` / `medium` / `high` / `xhigh` / `max` から選ぶ（[Claude 連携](adr/claude-integration.md)）
- 作成ダイアログと設定画面の静的なモデル表示は、BFF が CLI の `list_models` からエイリアスの解決先（`opus` → `Opus 5.5`）を読み、プロセスメモリに 5 分だけキャッシュする（[Claude 連携](adr/claude-integration.md)）。候補はエイリアスのままで、ラベルを読めなければ family 名に戻る。稼働中ペインのチップは、transcript にモデルが載るまでエイリアスのまま
- 初回の trust prompt などで `agent_not_ready` が返っても、起動成功としてペインを残す（[起動](adr/agent-launch.md)）。応答は端末で行う（上の注意）
- 画像は v1 では出さない。画像だけを送った発言は本文が空になるため行にしない

### Codex

- 会話は App Server の `thread/read` と `thread/turns/list` から読む（[Codex 連携](adr/codex-integration.md)）。hwc から `--no-daemon` で起動し、SessionStart hook が会話 ID を報告できたペインが対象。既存の Codex や hwc 外で起動した Codex は端末出力になる
- 読み取り API がコンテキスト使用量を返さないため、使用量は `null`。圧縮は `contextCompaction` の item を区切りにし、要約と圧縮前のトークン数は出さない。モデルと effort は表示できる
- 起動直後は SessionStart hook がまだ会話 ID を報告しないため、最初のメッセージを送るまで会話は読めない。hwc が起動したペインは空の会話を出し、hwc 外で起動したペインは端末出力のまま
- `/new` は新しい会話を始める。CLI の `/new` は実行先の確認を出すので、hwc は Codex に `/clear` を送る（端末の画面も消える。[Codex 連携](adr/codex-integration.md)）。Herdr が新しい会話 ID を報告するのは次のターンの SessionStart hook。hwc はその間、全端末に空の会話を出し、最初の発言で新しい会話 ID に追従する（[入力](adr/agent-input.md)）
- 生成中は、会話の下に「生成中の端末出力」が自動で開く。出力はターンが終わるまで保存されないので、画面の発言 `›` と進捗行（`• <見出し> (… esc to interrupt)`。見出しは推論の要約に差し替わる）の間だけを出す。保留メッセージの節、起動画面、古いターン、入力欄、ステータス行は出さない。出力が画面を埋めて進捗行が消えたときは、見えている末尾を出す。ツールの実行結果などは混ざり得るが、履歴には載らない。完了や停止で閉じる
- 背景ターミナルが走っている間、入力欄の上に `N background terminal running · /ps to view · /stop to close` が出る。hwc はその N を読み、一覧・アクティブ一覧・タブ列で「背景で実行中」と出す（[Codex 連携](adr/codex-integration.md)）
- フォルダ信頼確認は専用ビューへ切り替える。会話中のコマンドの承認（`Would you like to run the following command?`）は、画面を読めれば会話の末尾のカードから「承認」（Enter）か「拒否」（Esc）を答える。「今後は確認しない」は端末で選ぶ（[Codex 連携](adr/codex-integration.md)）
- 実行したコマンドは、会話の並びに「実行 N 件」の畳んだ行として出る。拒否と失敗の件数は省略されない欄に置く。上限で古い実行を落としたときは、最も古い塊の見出しに「直近」を付ける。開くと左に 1 本の線が付き、状態（完了・拒否・失敗）・時刻・コマンドの 1 行要約（200 文字まで）・作業ディレクトリを並べる。承認の判断は CLI の履歴に残らないので出さない（[Codex 連携](adr/codex-integration.md)）
- 起動のたびに「承認を自動レビューに任せる」を選べる。選ぶと `--approve-for-me` で起動し、承認の要求を CLI 側のレビュアーが判定する。既定は選ばず、設定には保存しない。そのペインでは、入力欄のモデルの隣と実行ログの見出しに `[Auto]` を出す（[起動](adr/agent-launch.md)、[Codex 連携](adr/codex-integration.md)）
- 起動時に、Herdr ペインでの作法を書いたノートを `--config developer_instructions` で渡す。MCP の委譲の案内は含めない。利用者の `config.toml` に同じキーがあれば、その起動の間だけノートに置き換わる。hwc の外で起動した Codex には渡らない（[Codex 連携](adr/codex-integration.md)、[MCP](adr/mcp-server.md)）
- MCP のスイッチが有効なときに hwc から起動すると、`delegate_reply` だけを出した hwc の MCP も足す。別のペインから委譲された Codex は、これで結果を返せる。Codex 自身は `delegate` と `launch_agent` を呼べない。委譲ロールのプロバイダーに選べ、`launch_agent` が起動した Codex は、ロールの指示を同じ `developer_instructions` に載せる（引数 1 行に収まらない長いロールは断る）。スイッチを無効にして起動した Codex、BFF の再起動後、手で起動した Codex には返却を頼まず、委譲の戻り値の `reply` が `unavailable` になる（[MCP](adr/mcp-server.md)）
- 起動時の更新確認（`Update available`）は、hwc から起動したペインでは出さない（`--config check_for_update_on_startup=false`）。更新は端末で明示的に行う。hwc の外で起動した Codex に出たときは、Web からは答えられず端末で答える（[Codex 連携](adr/codex-integration.md)）

### OpenCode

- 会話はローカルサービスの HTTP API から読む（[OpenCode 連携](adr/opencode-integration.md)）。`service.json` が無い、loopback でない、API が失敗するときは端末出力へフォールバックする。ツール呼び出しは会話に出さない（未対応。[会話のツール呼び出し](adr/chat-tool-calls.md)）
- 停止は Esc を 2 回送る。OpenCode は 1 回目で「esc again to interrupt」の中断確認になる
- 質問（`question` ツール）は、サービスが保留している form から読み、会話の質問カードで答える。回答はサービスの API で送り、端末にキーも本文も送らない。承認（permission）は対象外で、`blocked` の間は入力欄を閉じ、端末で答える。カードにできない質問（数値・真偽値の項目、選択肢の無い入力、4 問・10 択を超える form）も端末で答える（[OpenCode 連携](adr/opencode-integration.md)）
- `/new` `/compact` は、TUI の候補メニューを開く Enter と、選んだ項目を確定する Enter の 2 回が必要。hwc は文字列を送った後に少し待って 2 回目を送る（[入力](adr/agent-input.md)）
- effort は、入力欄の + メニューの「エフォートを変更」から、待機中のペインで切り替えられる（モデルは変えない）。サービスの API で `variant` を書くので、端末の入力欄には触れない（[OpenCode 連携](adr/opencode-integration.md)）
- モデルと effort はサービス API の model と variants から選ぶ。サービスが未起動なら、候補を読むときに hwc が `opencode service start` で起動する。起動できなければ候補が出ず、再取得で起動し直す（[起動](adr/agent-launch.md)、[OpenCode 連携](adr/opencode-integration.md)）
- 起動時に、Herdr ペインでの作法を書いたノートを、新しいセッションの指示エントリで渡す。MCP の委譲の案内は含めない。`/new` の後のセッションには付かない（[OpenCode 連携](adr/opencode-integration.md)、[MCP](adr/mcp-server.md)）
- 別のペインから委譲された OpenCode は、依頼の前置きが案内するシェルのコマンドで結果を返す。OpenCode 自身は `delegate` と `launch_agent` を呼べない。委譲ロールのプロバイダーに選べ、`launch_agent` が起動した OpenCode は、ロールの指示をセッションの指示エントリに載せる（置けなければ起動しない。`/new` の後のセッションには付かない）。承認を求める設定では、返却が承認待ちで止まり、委譲元には届かない（[OpenCode 連携](adr/opencode-integration.md)、[MCP](adr/mcp-server.md)）
- 添付ファイルの実体は渡さず、本文のパス注記だけを送る
- `/new` は最初のメッセージを送るまで新しいセッションを作らない。hwc はその間、全端末に空の会話を出し、最初の発言で新しい `agent_session` に追従する。新しいセッションの effort は OpenCode の既定（`default`）に戻る（[入力](adr/agent-input.md)）
- ターンが終わった後も背景のシェルが走っている間、フッターに `↓ N shell` が出る。hwc はその N を読み、一覧・アクティブ一覧・タブ列で「背景で実行中」と出す（[OpenCode 連携](adr/opencode-integration.md)）
- 圧縮は完了したものだけを区切りにし、`tokensBefore` は `null`

### Antigravity

- 起動してモデルを選び、会話を Web で読んで送れる（[Antigravity 連携](adr/antigravity-integration.md)）
- hwc の MCP を有効にしてから起動すると、agy からも委譲・返却と子エージェントの起動ができ、agy 自身も委譲ロールの提供元・起動される子になれる（ロールのプロンプトと Herdr のノートは `--add-dir` のプラグイン内 `rules/AGENTS.md` で渡す）。会話に起動結果や返却の専用表示は出ない（[MCP](adr/mcp-server.md)）
- Herdr の kind は `agy`。`agy models` の id は段階を末尾に含む（`gemini-4-neon-high`）ので、hwc は model（`gemini-4-neon`）と effort（`high`）に分けて選ばせ、起動時に `--model <id>` へ組み直す。`--effort` は渡さない。段階を持たないモデル（`gemini-pro-orchestrator`）は effort なしで起動する
- 停止は Esc で、実行中の agy を中断する。信頼していないフォルダでは、起動が `Do you trust the contents of this project?` で止まる（`agent_not_ready` は成功として扱う）。既定の `Yes, I trust this folder` だけを専用ビューで答え、パスが折り返されて読めないときなどは端末で答える
- 会話は Herdr が報告する会話 ID から `~/.gemini/antigravity-cli/brain/<id>/.system_generated/logs/transcript.jsonl` を読む。出すのは利用者の入力とモデルの応答本文だけで、ツール・thinking・system の行は出さない（ツール呼び出しは未対応。[会話のツール呼び出し](adr/chat-tool-calls.md)）。会話 ID は最初のプロンプトの後に報告されるので、hwc が起動したペインは、それまでは「まだ会話はありません」の空の会話で始まり、見出しのトグルで端末出力を見られる。hwc の外で起動したペインは端末出力のまま、最初の送信の後に会話ビューへ切り替わる。hwc から `/new` を送った後は全端末に空の会話を出し、次のプロンプトで新しい会話 ID に追従する（[入力](adr/agent-input.md)）。`/clear` の後も、次のプロンプトで新しい会話 ID に追従する
- モデルと effort は最新の応答の `model`（`gemini-3.8-flash-low`）を同じ規則で分けて、入力欄に `gemini-3.8-flash` と `low` で出す。使用量とコンテキスト（窓が分からない）、圧縮の区切りは出さない。応答は 1 ステップが終わってから書かれるので、長い応答は終わるまで会話に出ない
- 生成中は、会話の下に「生成中の端末出力」が自動で開く。現在の発言と CLI の入力欄を見分けられる場合だけ、その間の出力を表示する。起動時の表示や古いターン、CLI の入力欄・ステータス行は出さない。ツール出力などは混ざることがあるが、履歴には載らない。完了や停止で閉じる
- 添付は本文の注記のパスで渡り、agy が読めることを確かめた。`/new` は + メニューの「新しい会話」と入力の候補から送れ、`/clear` の後と同じく新しい会話 ID に追従する（[入力](adr/agent-input.md)）。`/compact` の候補、モデルの切り替え、過去の発言の編集、実行中の段階は無い（agy の会話からは圧縮の区切りを読めない）。承認（`Run this command?`）は、画面から承認画面と確かめられるときだけ会話の末尾にカードで出し、1 回だけの承認か取り消しを押せる（「常に許可」と settings への保存は端末で行う）。画面を読めないときは、これまでどおり閲覧のみになる
- ツールの実行前に agy が承認を求めると、ダイアログが画面にある間だけ会話の末尾にカードを出し、入力欄・引用・添付・コマンドを閉じる。カードには実行しようとしているコマンドと「承認」「拒否」「ターミナルで操作」を出す。承認は Enter、拒否は Esc を 1 回だけ送り、ダイアログが消えるまで待つ。消えたことを確かめられなければ再送しない（502）。「この会話では常に許可」と settings への保存は Web からは選ばない。画面の文言や選択肢が読めない版、折り返しでコマンドを読めない画面では、カードを出さず端末で答える（[Antigravity 連携](adr/antigravity-integration.md)）
- モデルが `ask_question` で質問すると、ダイアログが画面にある間だけ会話の末尾にカードを出し、入力欄・引用・添付・コマンドを閉じる。質問は 1 問ずつのページで、選択肢（複数選択も）か「その他（自由入力）」で答える。待ちは transcript の末尾の呼び出しと、端末のダイアログを重ねて読む。Herdr は 2 ページ目以降の複数選択や `Write-in` の入力中を `blocked` にしないので、状態は見ない。回答はダイアログを `↓` / space / Enter で操作して行い（Esc は「スキップ」という結果になるので使わない）、結果が transcript に書かれて質問が消えるまで待つ。端末で先にカーソルやページを動かした後は答えられない（409）。そのときも、ダイアログが画面にある間は通常の送信を拒否する。答えた質問は、質問と回答の組として履歴に残る。質問が 4 問を超える、または選択肢が 10 を超える質問、ほかのツールと同じステップで呼ばれる質問、引数が切り詰められた質問はカードにせず、端末で答える（[Antigravity 連携](adr/antigravity-integration.md)）
- ターンが終わった後も背景タスクが走っている間、`done` のまま status line の末尾に `· N task(s) · /tasks` が出る。hwc はその N を読み、一覧・アクティブ一覧・タブ列で「背景で実行中」と出す。項目が無いとき（custom statusLine、狭い幅で切れた画面）は出さない（[Antigravity 連携](adr/antigravity-integration.md)）
- 設定画面のグローバルスキルは出さない

### Pi

- 会話はセッション JSONL の active branch から読む（[pi 連携](adr/pi-integration.md)）
- モデル・effort・context・usage・圧縮・添付ファイル・引用の基準実装
- 既定モデルで起動したペインは、チャット画面を開いたときと `/new` で会話が空に戻ったときに pi の既定モデルと effort を読む。hwc の画面はモデルを指定して起動するので（[起動](adr/agent-launch.md)）、これはモデル未指定の起動 API を直接呼んだ場合だけ。モデルを指定して起動したペインは起動時の指定で補う。どちらも会話にモデルが載っている間はセッションの値を使う。hwc 以外から起動したペインは対象外（[起動](adr/agent-launch.md)）
- effort は、入力欄の + メニューの「エフォートを変更」から、待機中のペインで切り替えられる（モデルは変えない）。BFF が `/thinking <level>` を送るのは、端末の入力欄が空と画面から確かめられたときだけで、下書きがあれば断る（[入力](adr/agent-input.md)、[pi 連携](adr/pi-integration.md)）
- プロジェクトの `Trust project folder?` は、既定の `Trust` だけを専用ビューで回答する。`.pi` や `.agents/skills` など信頼対象のリソースがあるフォルダでは、起動がこの確認で止まる。ほかの選択肢は端末で行う（[pi 連携](adr/pi-integration.md)）。hwc は `--approve` を渡さない
- モデルが `ask_user` で 1 問だけ質問すると、mypi がセッションの隣に pending を書き、Herdr に `blocked` を報告する。hwc は `blocked` の間だけカードを出し、選択肢か自由入力で答える。回答はキーでも本文でもなく、answer ファイルを置く（[pi 連携](adr/pi-integration.md)）。mypi の無いペインや、`freeText` を持たない pending を書く旧版の拡張ではカードは出ず、会話は端末出力のままになる
- ツール呼び出しは、セッションの `toolCall` と `toolResult` を突き合わせ、結果が書かれたものだけを会話の塊に出す（上の「会話のツール実行表示」）。`ask_user` の Q&A と `launch_agent` の起動結果の行は塊に出さず、`exec`（コードを渡すツール）は内側の `exec_command` の `cmd`、読めないときは内側のツール名を要約にする（[会話のツール呼び出し](adr/chat-tool-calls.md)）
- 背景実行の機能が無い（`cmd &` で逃がしても CLI の管理外で、画面にも出ない）。背景実行が入るときは、画面の文字列ではなく Herdr のメタデータ経由で受ける（[#555](https://github.com/u7chan/hwc/issues/555)）
- Herdr は Pi の信頼確認を `blocked` としないため、一覧の行は `idle` のまま。確認ビューは、開いているペインの画面から出す
- ライブ activity は pi 拡張の sidecar がある場合だけ（[pi 連携](adr/pi-integration.md)）。Claude は transcript の段階に、hwc 起動時だけ mod の速度を重ねる（[Claude 連携](adr/claude-integration.md)）
- 過去の自分の発言は、mypi の `/hwc-rewind` と `hwc-capabilities` があるセッションだけ鉛筆で編集できる。押した時点では戻さず、送信時に会話を対象の親へ戻して本文を送り直す（[pi 連携](adr/pi-integration.md)）。別のペインのエージェントから hwc の MCP で届いた依頼と返却（先頭が `[hwc:delegate from=…]` と `[hwc:delegate_reply from=… status=…]`。[MCP](adr/mcp-server.md)）は、`user` の行のまま専用の表示で出し、編集の対象外にする
- MCP のスイッチが有効な間に hwc から起動した Pi には、状態ディレクトリに生成した拡張ファイル（`<state root>/pi/mcp-extension.ts`）を `-e` で差し込む。ユーザーの `~/.pi` は書き換えない（[MCP](adr/mcp-server.md)）

## 実装の入口

| 項目                                                  | 場所                                                                                                                                                                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| エージェント種別、モデル・effort の対応               | `src/shared/agents.ts`                                                                                                                                                                                 |
| 会話の読み取り口の解決                                | `src/server/herdr/state.ts` の `ChatSource`                                                                                                                                                            |
| 質問への回答（Esc → 本文）                            | `src/server/answer-question.ts`、`src/server/answer-dedupe.ts`、`src/shared/answer.ts`、`src/client/answer.ts`                                                                                         |
| pi の `ask_user` のカードと回答                       | `src/server/chat/pi-ask.ts`、`src/server/answer-ask.ts`、`src/shared/ask-user.ts`、`src/client/pane/pending.tsx`                                                                                       |
| モデル・effort の切り替え                             | `src/server/model-switch.ts`、`src/server/chat/claude-switch.ts`、`src/shared/model-switch.ts`、`src/client/ModelSwitchDialog.tsx`                                                                     |
| pi・OpenCode の effort の切り替え                     | `src/server/effort-switch.ts`、`src/server/pi-editor.ts`、`src/shared/effort-switch.ts`、`src/client/EffortSwitchDialog.tsx`                                                                           |
| agy の `ask_question` のカードと回答                  | `src/server/chat/agy.ts`、`src/server/agy-dialog.ts`、`src/server/answer-agy.ts`、`src/server/answer-dedupe.ts`、`src/client/pane/pending.tsx`                                                         |
| 応答待ちの hook・sidecar・カード                      | `src/server/claude-hook.ts`、`src/server/claude-settings.ts`、`src/server/chat/claude-sidecar.ts`、`src/server/chat/claude-pending.ts`、`src/server/chat/claude-ask.ts`、`src/client/pane/pending.tsx` |
| 背景タスクの実行中表示                                | `src/server/background-tasks.ts`、`src/client/StatusLabel.tsx`                                                                                                                                         |
| 各 CLI の会話 reader                                  | `src/server/chat/pi.ts`、`claude.ts`、`codex.ts`、`opencode.ts`                                                                                                                                        |
| 起動引数と部分成功                                    | `src/server/create-pane.ts`、`src/server/agent-models.ts`                                                                                                                                              |
| Claude のモデルラベル                                 | `src/server/claude-model-labels.ts`、`src/client/launch-candidates.ts`                                                                                                                                 |
| 委譲ロール（設定と `launch_agent` の解決）            | `src/shared/delegate-roles.ts`、`src/server/mcp-roles.ts`、`src/server/role-prompt-file.ts`、`src/client/settings/RoleSettings.tsx`、起動結果の行は `src/shared/launch-notice.ts`                      |
| 新しいペインの既定と初期選択                          | `src/server/launch-defaults.ts`、`src/client/launch-choice.ts`、`src/client/settings/AgentSettings.tsx`                                                                                                |
| 既定モデル・effort の遅延表示                         | `src/server/pi-defaults.ts`、`src/client/pane/use-default-model.ts`                                                                                                                                    |
| コマンド文字列・候補とガード                          | `src/shared/agent-commands.ts`、`src/client/commands.ts`                                                                                                                                               |
| ライブ activity                                       | `src/server/chat/activity.ts`（pi）、`src/server/chat/claude.ts`、`src/server/chat/claude-live.ts`（Claude）                                                                                           |
| フォルダ信頼確認（Codex / Pi / Antigravity / Claude） | `src/client/confirmation.ts`、`src/server/folder-trust.ts`                                                                                                                                             |
| 承認（permission prompt）のカード                     | `src/server/permission-prompt.ts`、`src/client/PanePermission.tsx`                                                                                                                                     |
| ツール呼び出し・実行したコマンドの記録                | `src/server/chat/codex.ts`、`src/server/chat/claude-tool-calls.ts`、`src/server/chat/pi-tool-calls.ts`、`src/server/chat/tool-call.ts`、`src/client/executions.ts`、`src/client/pane/executions.tsx`   |
| 過去の発言の編集                                      | `src/server/routes/edit-message.ts`、`src/client/edit.ts`、`src/shared/rewind.ts`                                                                                                                      |
| 別のエージェントへの引継ぎ                            | `src/server/handoff.ts`、`src/server/handoff-text.ts`、`src/shared/handoff.ts`、`src/client/handoff.ts`                                                                                                |
| 添付・引用・activity の UI 分岐                       | `src/client/PaneDetail.tsx`                                                                                                                                                                            |
| E2E の架空データ                                      | `e2e/fixtures/scenario.ts`、`e2e/fake-*.ts`、[docs/e2e.md](e2e.md)                                                                                                                                     |

## 更新のしかた

1. 表を直す前に、実装と ADR のどちらが正かを確認する。連携の方式や前提を変える場合は ADR を更新し、この表はその結果として直す
2. エージェントを追加するときは、`AGENT_KINDS`、アイコン、`supportsModelSelection`、`ChatSource`、会話 reader、起動引数、UI の分岐、E2E fixture を同じ変更で揃える
3. 会話表示を追加するときは、`ChatSource` と `SessionChatClient`、`GET /api/panes/:id/chat`、`pane.chat` を前提にした client の分岐（引用・画像プレビュー・activity・コマンド）を確認する（添付・定型文・プロジェクト候補は `pane.agent !== null` が前提）
4. 表を更新したら、`bun run e2e:serve` で該当エージェントのペインを作り、起動・会話・送信・停止・モデル表示・コマンド候補・添付・要対応の表示を確認する。実 Herdr は使わない
5. 変更後は `bun run fmt:check`、`bun run lint`、`bun run typecheck`、`bun run test` を通す

## 関連 ADR

- [Herdr 連携](adr/herdr-socket.md)
- [起動](adr/agent-launch.md)
- [入力](adr/agent-input.md)
- [添付](adr/attachments.md)
- [ファイルの配信](adr/file-serving.md)
- [pi 連携](adr/pi-integration.md)
- [Claude 連携](adr/claude-integration.md)
- [Codex 連携](adr/codex-integration.md)
- [会話のツール呼び出し](adr/chat-tool-calls.md)
- [OpenCode 連携](adr/opencode-integration.md)
- [Antigravity 連携](adr/antigravity-integration.md)
- [システムプロンプト](adr/system-prompts.md)
