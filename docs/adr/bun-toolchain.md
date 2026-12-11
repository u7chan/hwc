# Bun を runtime・bundler・test runner に採用する

- Status: Accepted

## Context

BFF と client の両方を扱うローカル Web アプリで、npm サプライチェーンへの懸念から依存を最小にしたい。開発サーバー、バンドラ、テストランナーを個別に揃えると依存が増える。

## Decision

Bun を runtime、package manager、bundler、サーバー、test runner として使う。開発からビルドまでが単一ツールで完結し、追加依存を最小にできるため。

常駐のサーバーは本番モード（`development: false`）で動かし、バンドルを起動時に 1 回だけ組む。HMR の開発モードは `bun run dev`（`HWC_DEV=1`）だけが使う。開発モードは ETag を付けても 304 を返さず、`Cache-Control` も付けないので、リロードのたびに数 MB を取り直す。LAN の外（VPN 越し）では、それが表示の遅さになる。

## Consequences

- コンポーネント単位の Fast Refresh は使えず、開発中の編集はフルリロードになる
- Node.js との互換性は部分的で、Bun 固有 API に寄る箇所ができる
- `bun install` は未信頼の依存の postinstall を既定で実行せず、サプライチェーン上は有利（ただし Bun が許可する組み込みのパッケージは例外）
- 本番モードのバンドルは minify され、JS・CSS・フォントはハッシュ付き URL を `immutable` で配る。HTML だけ `no-cache` で毎回確かめるので、反映は再起動（[再起動コマンド](restart-command.md)）で足りる
- 本番モードには HMR が無い。再起動のあとに開いている画面は、配られる HTML の JS・CSS の URL（ハッシュ入り）が読み込んだものと違えば、自分で読み直す。版の文字列は基準にしない。最初の取得に失敗したまま再起動をまたぐと、古い画面を新しい版と取り違えるため
- 本番モードのスタックトレースは minify された名前になる。ソースの名前で追うときは `bun run dev` で起動する

## Alternatives

- **Node.js + Vite + vitest**: HMR と Fast Refresh は得られるが、推移依存が大きく増える

## References

- [依存の方針](dependency-policy.md)
