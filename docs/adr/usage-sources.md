# 利用枠は各 CLI の公式の読み取りから、client が頼んだときだけ取り、メモリに持つ

- Status: Accepted

## Context

足元に出す利用枠は、プロバイダーごとの 5 時間枠と週枠（OpenCode Go はさらに月枠）の使用率とリセット時刻。取得元は Codex が App Server、Claude と Antigravity が CLI の `/usage`、OpenCode Go が HTTP で、どれも利用枠のための公開された契約ではない。

Claude と Antigravity の `/usage` を機械的に起動し続けてよいかは、規約上の扱いを確かめていない。値は表示のためだけで、履歴や推移は要らない。

hwc の ADR は、二次ストアを持たないこと（[状態の保存](state-storage.md)）、状態は SSE のスナップショットで 1 本にすること（[通信](bff-client-transport.md)）、新しい常駐サービスを足さないこと（[Codex 連携](codex-integration.md)）を決めている。

## Decision

- 各 CLI の公式の読み取りだけを使う（Codex は App Server の `account/read` と `account/rateLimits/read`）。トークンや資格情報ファイルを取り出して内部 API を直接叩かない。例外は、公式 CLI に経路が無いプロバイダーに限り、そのプロバイダーの節で範囲と理由を決める
- 枠は入れ子で、外側（月 > 週 > 5 時間）が尽きると内側は残っていても使えない。プロバイダーの仕様で、応答の項目からは読めない前提。月を持つのは OpenCode Go だけで、ほかは週 > 5 時間の 2 段
- 値は `AppState.usage` として SSE のスナップショットで届ける。初期表示の `GET /api/state` も同じ状態を返す。取得を頼む `POST /api/usage/refresh` の応答は状態にせず、成否だけを見る
- 取得を頼むのは client だけで、BFF は周期のタイマーを持たない。契機は、接続が `live` になったとき、画面が見える状態へ戻ったとき、手動の更新、設定で自分がオンにして保存できた後の 4 つ。`GET /api/state`、`POST /api/state/refresh`、SSE の購読では取得しない
- BFF はプロバイダーごとに、前回の試行の開始時刻から間隔を守る。自動は 15 分、手動は 60 秒で、自動と手動は同じ試行時刻を見る。取得の前に枠を確保するので、未認証や失敗の試行も数える。取得中の要求は新しい取得を予約せず、実行中の取得に合流する。間隔は単調時計で測り、取得時刻は壁時計で付ける
- 取得するのは、設定でオンにしたプロバイダーのうち、CLI が入っているものだけ。オフにしたものは取らないが、値と試行時刻は残す
- 値はメモリだけに持ち、再起動すると空に戻る。履歴や推移は持たない。状態に載せるのは、使用率・リセット時刻・取得時刻・最新の試行の成否だけで、CLI の出力の本文、メールアドレス、組織の情報は保存・ログ・応答に出さない
- 未導入・未認証のプロバイダーは載せず、前回の値も捨てる。認証切れ・通信の失敗・解析の失敗・原因を判別できないエラーは失敗として載せ、最後に読めた値は残す。枠が存在しない応答（例: Codex の 5 時間枠）だけを「枠なし」とし、存在するのに読めない枠は応答全体の失敗にする
- 時刻は Unix ミリ秒に揃える。上流の単位は fixture で固定する（Codex は秒）
- CLI を起動する reader は、次を守る。cwd は呼び出しごとに状態ディレクトリの下に作る空のディレクトリで、終わったら消す。`HERDR_*` を外す。期限は reader 全体に 30 秒を 1 本だけ掛け、期限が来たら子を SIGKILL して、pipe の EOF を待たずに読み取りを打ち切る。stdout と stderr に 64 KiB の上限を置き、終了時は必ず子を回収する

## Consequences

- 画面を開いていない間は値が更新されない。開きっぱなしの端末でも、接続し直す・見える状態へ戻る・手動で更新するまでは古いままで、client が古さを描画で示す
- 起動直後は空で、最初の取得が済むまで足元に利用枠が出ない。0 件のときは、足元の入口が無いので手動の更新にも入れない
- 取得元の形は CLI の版で変わり得る。読めなければ失敗として扱い、推測で値を補わない
- プロバイダーごとの取得経路は、それぞれの節で追記する

## Claude

- 読むのは公式 CLI の `claude auth status --json`（接続の判定）と `claude --safe-mode -p "/usage"`（使用率とリセット時刻）だけ。トークンと `.credentials.json` は読まない。公式バイナリを改変せず、自分のアカウントだけを対象にする。共有・複数アカウント・バイナリの改変・トークンの直接利用は、この前提が崩れるので、先にこの ADR を見直す
- 接続は `auth status` だけで決め、`/usage` の出力では決めない。`/usage` はログイン前でもエラーにならず、セッションのコスト統計を返すため。`loggedIn: false` と、`authMethod` が `claude.ai` 以外（API キーなど）は未認証として載せず、`/usage` も起動しない。`authMethod` や出力が読めないときと、`loginExpiresAt` が過去のときは失敗にする。メールアドレスと組織の情報は読まない
- `--safe-mode` で、ユーザーの hook やプラグインが読み取りのたびに動かないようにする。子プロセスの環境変数は `PATH` / `HOME` / `CLAUDE_CONFIG_DIR`（設定されているときだけ）/ `TZ=UTC` に絞る。呼び出し元の `ANTHROPIC_API_KEY` などを渡すと、認証方式が変わり得る
- `/usage` の出力は公開された契約ではない。`Current session`（5 時間）と `Current week (all models)`（週）の 2 行だけを読み、ほかの行は捨てる。片方でも無いときは、枠が無いのか文面が変わったのか区別できないので、「枠なし」にせず失敗にする。モデル別の窓は読まない

## Antigravity

- 読むのは公式 CLI の `agy models`（接続の判定）と `agy -p "/usage" --output-format json`（残量とリセット時刻）だけ。JSON の `command.data.groups[].buckets[]` だけを読み、`response` の TSV と bucket の `name`・`description`（自由文）は読まない。返すのは Antigravity の Gemini Models の枠で、Gemini アプリや Gemini CLI の上限ではない
- 接続は `agy models` だけで決める。exit 0 は接続済み。exit 1 で stderr に既定のサインイン文言（`Please sign in to view available models.`）があれば未接続で、載せず `/usage` も起動しない。それ以外の失敗と期限超過は失敗にする。stderr は判定にだけ使う。未接続の `agy -p "/usage"` は OAuth のログイン待ちで固まり得る（実機では未確認）ので、接続済みのときだけ `/usage` を起動する
- 読む bucket は `id` が `gemini-` で始まるものだけ。`3p-*`（Antigravity 経由の Claude・GPT の枠）は `reset_time` が epoch で、枠の意味を持たないので読まない。`window` が `5h` か `weekly` かで枠を分け、同じ window が複数あれば使用率の高い 1 本から、使用率とリセット時刻を採る
- `window` を読めない bucket は、`id` が `gemini-5h` / `gemini-weekly` なら既知の枠のラベルが壊れているので応答全体を失敗にし、それ以外の `id` は捨てる。window の bucket があるのにどれも `remaining_fraction` を読めないときと、group の `buckets` が配列でないときも失敗にする（読めない group に枠があっても「枠なし」に見えないように）。window の bucket が無いのは「枠なし」で、どちらの window も無ければ失敗にする
- 使用率は `(1 - remaining_fraction) * 100` を 0〜100 に丸める。`reset_time` が読めないか epoch のときは、窓を残してリセット時刻だけを空にする
- 子プロセスの環境変数は `PATH` / `HOME` / `TZ=UTC` / `AGY_CLI_DISABLE_AUTO_UPDATE=1` に絞る
- `/usage` の JSON は公開された契約ではない。形が変われば失敗にする。agy の版を上げたときは、reader の fixture を実機の出力と突き合わせる

## OpenCode Go

- 公式 CLI に利用枠を返すコマンドが無い（`opencode stats` は利用統計で、サブスクリプションの枠ではない）ので、共通の取り決め「トークンや資格情報ファイルを取り出して直接叩かない」の唯一の例外として、HTTP で取る。`GET https://opencode.ai/inference/go/v1/usage` に、OpenCode が保存したキーを素の `Authorization` で渡す（`Bearer` を付けると 401）。この endpoint は公開された契約ではなく、変われば失敗になる
- 読むのは OpenCode の `opencode.db`（SQLite）の `credential` 表のうち、`integration_id` が `opencode` で `active` が 1 の行の `value`（JSON）の `key` だけで、`type` が `key` のときに限る。該当の行が複数あれば `time_updated` が最後の 1 件。`opencode.db` は読み取り専用で開き、取得のたびに読んで、メモリ上だけでキーを使う。保存・ログ・応答・例外の文言に出さない（例外は固定の分類だけにして、SQLite のエラー文も含めない）。このキーは固定で、更新のたびに入れ替わる Codex の refresh token と違い、読んでも OpenCode の認証を壊さない。同じ DB の `account`・`control_account`（アクセストークンと refresh token）、ほかの integration の行、Claude の `.credentials.json`、Codex の `auth.json` は読まない。hwc の設定にキーを登録する案は、秘密の置き場が 2 つになり、OpenCode 側で更新したキーとずれるので採らない
- `auth.json` は読まない。OpenCode 2.x（2.4.4 で確認）は今のキーを `opencode.db` に持ち、`auth.json` を更新しないので、古いまま残った失効済みのキーを読むと 401 になる。`auth.json` だけを持つ 1.x は対象外。`opencode.db` の形は OpenCode の内部仕様であり、公開された契約ではないため、変われば失敗になる
- 送り先は `https://opencode.ai` だけで、リダイレクトは追わない（3xx は失敗）。追うと、キーを付けたまま別のパスへ進む。Bun の通信トレース（`BUN_CONFIG_VERBOSE_FETCH=curl`）は送信ヘッダを素のキーごと出力するので、有効な間は送らず失敗にする。200 以外の本文は読まない。User-Agent は版・ホスト名・ユーザー名を含まない固定の文字列にする
- `opencode.db` の場所は `$XDG_DATA_HOME/opencode/opencode.db`（`XDG_DATA_HOME` が絶対パスでなければ `~/.local/share`）。`opencode.db` が無い、該当の行が無い、`type` が `key` でない、`key` が空のときは未認証として、取得もせず、載せず、前回の値も捨てる。ファイルはあるのに読めない（開けない、`credential` 表が無い、`value` が JSON でない・オブジェクトでない）ときは未認証と決めず、失敗にして前回の値を残す
- 401（キー無効）は失敗で、前回の値を残す。403（契約が無い・期限切れ）は一時的な失敗ではなく、足元に出す理由が無いので、未認証と同じく載せず前回の値も捨てる。「失敗時は前回の値を残す」の例外
- 読むのは `usage.rolling`（5 時間枠）・`usage.weekly`（週枠）・`usage.monthly`（月枠）の `percent`（百分率のまま）と `resetsAt` だけ。`monthly` は、キーが無いか `null` なら月枠なしとして載せず（枠が存在しない 5 時間・週を「枠なし」とする扱いとは別）、あるのに読めないときは応答全体の失敗にする。`rolling` と `weekly` のどちらも無い応答は、`monthly` があっても失敗。`status` は、`ok` 以外のときの `percent` が実機で確かめられるまで読まない
- 取得先と `opencode.db` の場所を差し替える環境変数（`HWC_OPENCODE_USAGE_URL`・`HWC_OPENCODE_DB`）は E2E 専用で、2 つが揃い、URL が loopback の `http` のときだけ有効にする。それ以外（片方だけ、空文字、loopback でない、fixture の欠落）は設定の不備として失敗にし、本物の URL にも本物の `opencode.db` にも戻らない。環境変数だけでは E2E の起動と見分けられないので、本物のキーを E2E が送らない防御は E2E の起動側が持つ（[E2E](../e2e.md)）

## Alternatives

- **BFF が周期で取る**: 画面を開かなくても新しいが、規約上の扱いを確かめていない CLI を起動し続け、常駐の処理が増える
- **SQLite などに推移を残す**: 推移を描けるが、二次ストアを持たない方針に反し、表示の目的に対して過剰
- **取得の応答を client の状態にする**: 1 往復で済むが、状態の正が SSE と応答に分かれ、遅れて届いた応答が新しい状態を巻き戻す
- **オンにした直後だけ間隔を免除する**: 見えるまでが早いが、オフ→オンの繰り返しで間隔が効かなくなる
