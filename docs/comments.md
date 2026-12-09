# コメントの検査

コメントは Why not（採らなかった案と、コードから読み取れない前提・制約）だけを書く。長いコメントは What / How が混ざっている兆候なので、長さを検査し、既存の分は予算で段階的に返済する。書き方の規約は [AGENTS.md](../AGENTS.md) の「Where to Write What」が持つ。

## 検査

`bun run test` が `scripts/comment-check.ts` の検査を通す。次のどちらかで落ちる。

- 本文が `MIN_BODY_LINES` 行以上のコメントの件数が、`LONG_COMMENT_BUDGET` を超えた
- `/**` で始まるコメントがある（ドキュメントコメントは書かない）

数え方は `scripts/comment-check.test.ts` が仕様になる。要点は次のとおり。

- `//` の連続は 1 つのコメントで、空の行は本文に数えない
- 文字列・テンプレート・正規表現の中の `//` と、oxlint などの指示、`///` は数えない
- 対象は `src` / `e2e` / `claude-mod` / `scripts` の TS・TSX・mjs。CSS は含めない

```bash
bun run comment:check          # 件数と予算
bun run comment:check --list   # 返済対象の file:line と行数
```

## 予算

`LONG_COMMENT_BUDGET` は、閾値を超えて置いてよいコメントの件数。0 のときは 1 件も置けない。

- 予算が 0 でないときは、返済した PR が同じ PR で予算を実測まで下げる。下回ると `comment:check` が、下げられる値を知らせる
- 予算を上げる・検査から外すのは、レビューで合意したときだけにする

## 返済

1. `--list` から数ファイルを選ぶ
2. 手順の説明（What / How）を削り、罠と契約（こうすると壊れる、ここが正、順序が決まっている）だけを残す。元の罠・契約・順序は 1 つも落とさない
3. 消した説明がほかに書かれていないなら、1 句だけ戻すか、移し先へ書く。架空 CLI（`e2e/fake-herdr`）の挙動は [docs/e2e.md](e2e.md) へ。UI の挙動や機能ごとの仕様は ADR に書かない
4. 予算が 0 でなければ、実測まで下げる
5. 差分がコメントだけか確かめる。出力が空なら、コメント以外の行は変わっていない

   ```bash
   git diff -U0 -- <file> | grep -E "^[+-]" | grep -vE "^[+-]{3}" | grep -vE "^[+-][[:space:]]*(//|/\*|\*|\{/\*)"
   ```

6. `bun run fmt:check` / `bun run lint` / `bun run typecheck` / `bun run test` を通す
