# MCP spike（#598）

hwc が MCP でエージェント CLI にツールを提供できるかを確かめる使い捨てのコード。結果は #598 のコメントに書く。本実装を取り込んだらブランチごと消す。`src/` には入れない。

## 中身

- `echo-mcp.ts`: echo ツール 1 本の MCP サーバー（`--stdio` / `--http [port]`）。呼び出し元のペインを返す。stdio は環境変数 `HERDR_PANE_ID`、HTTP はヘッダ `X-Hwc-Pane`
- `claude-mcp.json`: Claude の `--mcp-config` に渡す設定。ヘッダの `${HERDR_PANE_ID}` は Claude が自分の環境変数から展開する
- `claude-probe.ts` / `codex-probe.ts`: モデルを呼ばずに、接続とツールの列挙を確かめる
- `pi-ext.ts`: Pi の拡張。`pi.registerMcpServer()` で echo サーバーをセッション単位に登録する。`pi -e spike/mcp/pi-ext.ts` で渡す。公開方式は環境変数 `HWC_MCP_EXPOSURE`（`direct` が既定、`codemode`）
- `hwc-launch-args.patch`: hwc の起動経路（`src/server/create-pane.ts`）に、環境変数 `HWC_SPIKE_ARGS`（エージェント名をキーにした JSON。例: `{"codex": ["--config", "…"]}`）の引数を足す一時パッチ。検証のときだけ `git apply` し、コミットしない

## 使い方

```bash
bun spike/mcp/echo-mcp.ts --http 31999
bun spike/mcp/claude-probe.ts spike/mcp/claude-mcp.json
CODEX_HOME="$(mktemp -d)" bun spike/mcp/codex-probe.ts
CODEX_HOME="$(mktemp -d)" bun spike/mcp/codex-probe.ts --call # モデルなしでツールを直接呼ぶ
```

`codex exec` で試すときは、標準入力を閉じる（`< /dev/null`）。プロンプトを引数で渡しても、開いたままだと EOF を待ち続ける。`--strict-config` を付けると、未知の設定キーを拒否するので、キー名の確認に使える。

承認の挙動を見るときは、ユーザー設定の `defaultMode: "auto"` が分類器で通してしまうので、`--permission-mode default` を明示する。
