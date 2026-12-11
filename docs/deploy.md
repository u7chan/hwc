# 反映

PR をマージしたあと、常駐している開発サーバーへどう反映するか。シェルを持たない端末（スマホなど）からでも反映と復旧ができるように、再起動コマンドを設定画面に持たせる。あわせて、反映のときに起きやすい「古いバンドルが配られる」状態の判定をまとめる。

## 再起動コマンド

設定画面の「再起動」に、HWC を起動し直すコマンドの**絶対パス**を入れる。BFF はシェルを介さず、その実行ファイルを直接起動する。

作業機では `~/.local/bin/restart-hwc` に次を置いている。

```sh
#!/bin/sh
# HWC のチェックアウトを pull したときだけ、HWC を再起動する。
# コマンドは pull したチェックアウトを cwd として起動される（docs/adr/restart-command.md）。
[ "$(git rev-parse --show-toplevel 2>/dev/null)" = "$HOME/workspace/hwc" ] || exit 0
systemctl --user restart hwc
```

置いたら `chmod +x` で実行権限を付ける。無いと設定画面は 409 `command_not_executable` を返す。

どのリポジトリで実行するかを絞るのはコマンド側の責務。コマンドは **pull したチェックアウトをカレントディレクトリとして**起動する（設定画面の「今すぐ再起動」では、BFF が動いているチェックアウト）。上のガードが無いと、ほかのスペースで pull しても HWC が落ちる。

設定は状態ディレクトリ（`HWC_STATE_DIR`、既定は `~/.local/state/hwc`）に保存する。マシンを作り直したら入れ直す。方式の判断は [再起動コマンド](adr/restart-command.md) を参照する。

## 反映

「プル成功後に実行」をオンにしておくと、スペースメニューのプルで反映が終わる。pull は `--ff-only` で、成功したときだけコマンドを起動する。fetch では起動しない。

シェルがある端末なら、pull と再起動を直接叩いてもよい。

```bash
git fetch --prune
git pull --ff-only
systemctl --user restart hwc
```

再起動後の起動ログ `hwc ready: ... (<revision>)` の revision が `git rev-parse --short HEAD` と一致していれば、配信中のコードは `main` と同じ。

常駐は起動時に 1 回だけバンドルを組む本番モードで、`bun run dev`（`HWC_DEV=1`）だけが HMR の開発モード。バンドルとフォントはハッシュ付き URL で長くキャッシュされ、HTML だけが毎回確かめられるので、反映後の最初の読み込みで新しい版に替わる。

## シェルが無い端末からの復旧

設定画面の「今すぐ再起動」を押す。応答は再起動を起動する前に返るので、画面はエラーにならない。開いているページは、BFF が戻ったときに版が替わっていれば自分で読み直す。

押しても直らないときは、次を確かめる。

- 設定画面のエラー表示（コマンドが未設定・実行できない）
- そのコマンドを端末から直接叩いたときに通るか

## PIN

PIN が決まっていなければ登録画面、決まっていれば PIN の入力欄から始まる。PIN は 6 桁の数字で、最初に開いた端末が登録画面で 2 回入れて決める（BFF は作らない）。入ったあとの Cookie は 30 日有効で、切れたらまた PIN を入れる。

未登録の間は、LAN のどの端末でも最初に PIN を決められる。反映の直後と、`auth.json` を消した直後は、すぐ自分で開いて決める。未登録で起動したかは起動ログで分かる。

```bash
journalctl --user -u hwc | grep 'hwc auth'
```

忘れたとき、変えたいとき、またはすべての端末を締め出したいときは、状態ディレクトリの `auth.json` を消して再起動する。PIN も Cookie の署名鍵も消え、発行済みの Cookie はすべて失効して、また登録画面から始まる。PIN は `auth.json` の `pin` を読んでも分かる。`auth.json` があるのに読めない・形が違う（リンク切れを含む）と、起動が止まって原因がログに出る。直すか、消して再起動する。

登録と入力の成否は、起動ログの `auth: pin registered at ...` / `auth: login ok at ...` / `auth: login failed at ...` に残る。PIN は書かない。登録した覚えがないときや、失敗が見慣れない時刻に続いているときは、LAN の誰かが触っている。方式の判断は [ADR](adr/authentication.md) を参照する。

## 起動のログ

エージェントを画面から起動するたびに、BFF が 1 行を起動ログへ出す。障害のとき、どのペインをどの文面で起動したかを追うために使う。本文は書かない（[ADR](adr/system-prompts.md)）。

```bash
journalctl --user -u hwc | grep 'launch:'
```

`launch: pane=<id> agent=<kind> prompt=<id|none> sha=<本文の SHA-256 の先頭 12 桁>` の形で、選ばなかった起動は `prompt=none`。

## マシンを作り直すとき

次はリポジトリに無いので、新しい作業機では作り直す。

- `~/.local/bin/restart-hwc` — 上のスクリプト。`chmod +x` を忘れない
- `~/.config/systemd/user/hwc.service` — 常駐の unit。控えを下に置く
- `HWC_STATE_DIR/restart.json`（既定は `~/.local/state/hwc/restart.json`）— 設定画面の値。設定画面から入れ直す
- `HWC_STATE_DIR/auth.json` — PIN と Cookie の署名鍵。新しい作業機では未登録で始まり、最初に開いた端末の登録画面で決める

unit の控え。mise で入れた bun を使う前提。

```ini
[Unit]
Description=hwc (Herdr web UI, LAN)
# 短時間の連続失敗で failed に落ち、再開されなくなるのを避ける。
StartLimitIntervalSec=0

[Service]
Type=simple
WorkingDirectory=%h/workspace/hwc
# HWC は pi / gh / git / codex を子プロセスで起動するので、対話シェルと同じ解決順を渡す。
# エージェントの CLI が入っているかの判定もこの PATH で行う（docs/adr/agent-launch.md）。
# この unit はシェルの起動設定を読まない。OpenCode の installer の配置先 ~/.opencode/bin を PATH に
# 明示しないと、入っていても「未導入」になり、サービスの起動もできない。
Environment="PATH=%h/.local/share/mise/shims:%h/.local/bin:%h/.opencode/bin:/usr/local/bin:/usr/bin:/bin"
ExecStart=%h/.local/share/mise/shims/bun --watch src/server.ts
Restart=always
RestartSec=3

[Install]
WantedBy=default.target
```

置いたら `systemctl --user daemon-reload` してから `systemctl --user enable --now hwc`。
