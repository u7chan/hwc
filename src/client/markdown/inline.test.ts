// インライン解析の契約: 強調の入れ子 / コードスパン / リンク / 自動リンク / エスケープ / 改行。
// 解釈できない記法は削除せず literal (原文) として残すことも固定する。
import { test } from "bun:test";
import assert from "node:assert/strict";
import { imageOnlyNodes, inlineText, parseInline } from "./inline";

const text = (value: string) => ({ kind: "text" as const, text: value });

test("表示用テキストは記法を落として本文だけを返す", () => {
  assert.equal(
    inlineText(parseInline("**太字**と `code` と [リンク](https://example.com)")),
    "太字と code と リンク",
  );
  assert.equal(inlineText(parseInline("a\nb")), "a b");
});

test("強調は strong / em / del に分かれる", () => {
  assert.deepEqual(parseInline("**太字**"), [{ kind: "strong", children: [text("太字")] }]);
  assert.deepEqual(parseInline("*斜体*"), [{ kind: "em", children: [text("斜体")] }]);
  assert.deepEqual(parseInline("~~取消~~"), [{ kind: "del", children: [text("取消")] }]);
});

test("強調は入れ子になる", () => {
  assert.deepEqual(parseInline("**a *b* c**"), [
    { kind: "strong", children: [text("a "), { kind: "em", children: [text("b")] }, text(" c")] },
  ]);
  assert.deepEqual(parseInline("***x***"), [
    { kind: "strong", children: [{ kind: "em", children: [text("x")] }] },
  ]);
});

test("演算子や snake_case を強調と誤認しない", () => {
  assert.deepEqual(parseInline("2 * 3 * 4"), [text("2 * 3 * 4")]);
  assert.deepEqual(parseInline("snake_case_name と _em_"), [
    text("snake_case_name と "),
    { kind: "em", children: [text("em")] },
  ]);
});

test("閉じの無い強調は原文のまま残す", () => {
  assert.deepEqual(parseInline("**閉じない"), [text("**閉じない")]);
  assert.deepEqual(parseInline("a ~~ b"), [text("a ~~ b")]);
});

test("コードスパンはバックティックの数が合う閉じを取る", () => {
  assert.deepEqual(parseInline("`code`"), [{ kind: "code", text: "code" }]);
  assert.deepEqual(parseInline("``a ` b``"), [{ kind: "code", text: "a ` b" }]);
  assert.deepEqual(parseInline("` 余白 `"), [{ kind: "code", text: "余白" }]);
  assert.deepEqual(parseInline("`閉じない"), [text("`閉じない")]);
});

test("コードスパンの中は他の記法として解釈しない", () => {
  assert.deepEqual(parseInline("`**not bold**`"), [{ kind: "code", text: "**not bold**" }]);
});

test("エスケープした記号は文字として扱う", () => {
  assert.deepEqual(parseInline("\\*not em\\*"), [text("*not em*")]);
  assert.deepEqual(parseInline("\\`code\\`"), [text("`code`")]);
});

test("末尾のバックスラッシュはエスケープせず原文のまま残す", () => {
  // 見出し / 引用 / リスト項目 / 表セルの本文もこの解析を通る
  assert.deepEqual(parseInline("Windows のパスは C:\\"), [text("Windows のパスは C:\\")]);
  assert.deepEqual(parseInline("末尾\\"), [text("末尾\\")]);
  assert.deepEqual(parseInline("a\\b"), [text("a\\b")]);
  assert.deepEqual(parseInline("\\\\"), [text("\\")]);
});

test("リンクは URL とタイトルを持つ", () => {
  assert.deepEqual(parseInline('[GitHub](https://github.com/u7chan/monorepo "repo")'), [
    {
      kind: "link",
      href: "https://github.com/u7chan/monorepo",
      title: "repo",
      children: [text("GitHub")],
    },
  ]);
});

test("相対パスのリンクは、配信先が決まるまでリンクにしない", () => {
  // 原文を保つ。BFF の対応表に載らなければ、この原文をそのまま等幅で出す（docs/adr/client-rendering.md）。
  assert.deepEqual(parseInline("[相対](/docs/README.md)"), [
    {
      kind: "link",
      href: "/docs/README.md",
      title: null,
      raw: "[相対](/docs/README.md)",
      children: [{ kind: "text", text: "相対" }],
    },
  ]);
  assert.deepEqual(parseInline("[プロトコル相対](//example.com/a)"), [
    { kind: "literal", text: "[プロトコル相対](//example.com/a)" },
  ]);
});

test("file URL のリンクも、配信先が決まるまでリンクにしない", () => {
  // `file:` を href にしても、LAN 越しの端末のブラウザは開けない。BFF が絶対パスとして確かめた
  // ときだけリンクになるよう、相対パスと同じく原文を保つ。
  assert.deepEqual(parseInline("[設計](file:///work/app/docs/README.md)"), [
    {
      kind: "link",
      href: "file:///work/app/docs/README.md",
      title: null,
      raw: "[設計](file:///work/app/docs/README.md)",
      children: [{ kind: "text", text: "設計" }],
    },
  ]);
  // `file:` 以外の読めない scheme は、照合にも回さず原文に落とす。
  assert.deepEqual(parseInline("[x](file:a.md)"), [{ kind: "literal", text: "[x](file:a.md)" }]);
});

test("不正な URL のリンクは記法ごと原文に落とす", () => {
  assert.deepEqual(parseInline("[x](javascript:alert(1))"), [
    { kind: "literal", text: "[x](javascript:alert(1))" },
  ]);
  assert.deepEqual(parseInline("[x](data:text/html;base64,PHNjcmlwdD4=)"), [
    { kind: "literal", text: "[x](data:text/html;base64,PHNjcmlwdD4=)" },
  ]);
});

test("自動リンクは山括弧と裸の URL の両方を受ける", () => {
  assert.deepEqual(parseInline("<https://example.com>"), [
    {
      kind: "link",
      href: "https://example.com",
      title: null,
      children: [text("https://example.com")],
    },
  ]);
  assert.deepEqual(parseInline("<mailto:pi@example.com>"), [
    {
      kind: "link",
      href: "mailto:pi@example.com",
      title: null,
      children: [text("pi@example.com")],
    },
  ]);
  assert.deepEqual(parseInline("see https://example.com."), [
    text("see "),
    {
      kind: "link",
      href: "https://example.com",
      title: null,
      children: [text("https://example.com")],
    },
    text("."),
  ]);
  // 語の途中の http はリンクにしない
  assert.deepEqual(parseInline("xhttps://example.com"), [text("xhttps://example.com")]);
});

test("裸の URL は日本語の直後でもリンクにし、日本語の句読点はリンクに含めない", () => {
  // 語の続きとみなすのは ASCII の英数字だけ (`）` の直後でもリンクにする)
  assert.deepEqual(parseInline("参考：気象庁（東京）https://example.com"), [
    text("参考：気象庁（東京）"),
    {
      kind: "link",
      href: "https://example.com",
      title: null,
      children: [text("https://example.com")],
    },
  ]);
  // 末尾の全角句読点は本文に残す
  assert.deepEqual(parseInline("詳しくはhttps://example.com。"), [
    text("詳しくは"),
    {
      kind: "link",
      href: "https://example.com",
      title: null,
      children: [text("https://example.com")],
    },
    text("。"),
  ]);
  // 閉じ括弧もリンクに含めない
  assert.deepEqual(parseInline("「https://example.com」"), [
    text("「"),
    {
      kind: "link",
      href: "https://example.com",
      title: null,
      children: [text("https://example.com")],
    },
    text("」"),
  ]);
  // 直前が ASCII の数字でもリンクにしない
  assert.deepEqual(parseInline("1https://example.com"), [text("1https://example.com")]);
});

test("全角の閉じ括弧は URL に含めない", () => {
  const pairs = [
    ["＜", "＞"],
    ["［", "］"],
    ["｛", "｝"],
    ["《", "》"],
    ["〈", "〉"],
  ];
  for (const [open, close] of pairs) {
    assert.deepEqual(
      parseInline(`${open}https://example.com${close}`),
      [
        text(open),
        {
          kind: "link",
          href: "https://example.com",
          title: null,
          children: [text("https://example.com")],
        },
        text(close),
      ],
      `${open} … ${close} の URL が閉じ括弧を含んでいる`,
    );
  }
});

test("URL の直後の全角の開き括弧は本文で、URL に含めない", () => {
  assert.deepEqual(parseInline("URL: http://localhost:30000/（LAN バインド `0.0.0.0:30000`）"), [
    text("URL: "),
    {
      kind: "link",
      href: "http://localhost:30000/",
      title: null,
      children: [text("http://localhost:30000/")],
    },
    text("（LAN バインド "),
    { kind: "code", text: "0.0.0.0:30000" },
    text("）"),
  ]);
});

test("全角のピリオドは URL の終端にしない", () => {
  assert.deepEqual(parseInline("https://example．com/docs"), [
    {
      kind: "link",
      href: "https://example．com/docs",
      title: null,
      children: [text("https://example．com/docs")],
    },
  ]);
});

test("画像記法は描画先の照合キーとして保持する", () => {
  assert.deepEqual(parseInline("![図](/assets/diagram.png)"), [
    {
      kind: "image",
      href: "/assets/diagram.png",
      title: null,
      children: [text("図")],
      raw: "![図](/assets/diagram.png)",
    },
  ]);
  assert.deepEqual(parseInline("![図](https://example.com/x.png)"), [
    {
      kind: "image",
      href: "https://example.com/x.png",
      title: null,
      children: [text("図")],
      raw: "![図](https://example.com/x.png)",
    },
  ]);
  // 説明文はインライン記法として読む。読み上げ名に使う。
  const labeled = parseInline("![**太字**](a.png)")[0];
  assert.deepEqual(labeled?.kind === "image" ? labeled.children : null, [
    { kind: "strong", children: [text("太字")] },
  ]);
});

test("an image-only paragraph is collected for a horizontal row", () => {
  const one = parseInline("![A](a.png)");
  assert.deepEqual(
    imageOnlyNodes(one)?.map((node) => node.href),
    ["a.png"],
  );
  // 改行で区切られた複数の絵も 1 行にまとめる。
  const two = parseInline("![A](a.png)\n![B](b.png)");
  assert.deepEqual(
    imageOnlyNodes(two)?.map((node) => node.href),
    ["a.png", "b.png"],
  );
  // 文章や他の記法が混じっていたら、段落全体を絵の行にはしない。
  assert.equal(imageOnlyNodes(parseInline("前 ![A](a.png)")), null);
  assert.equal(imageOnlyNodes(parseInline("![A](a.png) 後")), null);
  assert.equal(imageOnlyNodes(parseInline("`a.png`")), null);
  assert.equal(imageOnlyNodes(parseInline("")), null);
});

test("`<br>` 以外の生 HTML はタグを解釈せず文字として扱う", () => {
  assert.deepEqual(parseInline("前 <b>太字</b> 後"), [text("前 <b>太字</b> 後")]);
  assert.deepEqual(parseInline("<script>alert(1)</script>"), [text("<script>alert(1)</script>")]);
  assert.deepEqual(parseInline("<id> と <name>"), [text("<id> と <name>")]);
});

test("`<br>` は改行になる", () => {
  const expected = [text("前"), { kind: "break" }, text("後")];
  assert.deepEqual(parseInline("前<br>後"), expected);
  assert.deepEqual(parseInline("前<br/>後"), expected);
  assert.deepEqual(parseInline("前<br />後"), expected);
  assert.deepEqual(parseInline("前<BR>後"), expected);
  // 表のセルでは、これが箇条書き風の複数行を作る唯一の手段になる。
  assert.deepEqual(parseInline("・通常の高度なソフトウェア開発<br>・一般的な高度ナレッジワーク"), [
    text("・通常の高度なソフトウェア開発"),
    { kind: "break" },
    text("・一般的な高度ナレッジワーク"),
  ]);
});

test("`<br>` は強調やリンクのラベルの中でも改行になり、コードスパンの中では文字のまま", () => {
  assert.deepEqual(parseInline("**前<br>後**"), [
    { kind: "strong", children: [text("前"), { kind: "break" }, text("後")] },
  ]);
  assert.deepEqual(parseInline("[前<br>後](https://example.com/)"), [
    {
      kind: "link",
      href: "https://example.com/",
      title: null,
      children: [text("前"), { kind: "break" }, text("後")],
    },
  ]);
  assert.deepEqual(parseInline("`<br>`"), [{ kind: "code", text: "<br>" }]);
});

test("`<br>` に似たタグは改行にしない", () => {
  assert.deepEqual(parseInline("前<br class='x'>後"), [text("前<br class='x'>後")]);
  assert.deepEqual(parseInline("前<brx>後"), [text("前<brx>後")]);
  assert.deepEqual(parseInline("前</br>後"), [text("前</br>後")]);
});

test("数式の区切りは文字として扱う", () => {
  assert.deepEqual(parseInline("$x$"), [text("$x$")]);
  assert.deepEqual(parseInline("$$\n\\sum_{i=1}^N\n$$"), [
    text("$$"),
    { kind: "break" },
    text("\\sum_{i=1}^N"),
    { kind: "break" },
    text("$$"),
  ]);
});

test("段落内の改行は break になる", () => {
  assert.deepEqual(parseInline("1 行目\n2 行目"), [
    text("1 行目"),
    { kind: "break" },
    text("2 行目"),
  ]);
});

test("壊れた入力でも例外を投げない", () => {
  const inputs = [
    "",
    "*",
    "**",
    "`",
    "[",
    "![",
    "<",
    "<b",
    "a < b",
    "****",
    "[]()",
    "[a](",
    "<a href=",
    "~~~",
  ];
  for (const input of inputs) {
    assert.doesNotThrow(() => parseInline(input), JSON.stringify(input));
  }
});

test("区切りを大量に含む本文でも実用的な時間で終わる", () => {
  const started = Date.now();
  assert.ok(parseInline("*a ".repeat(20000)).length > 0);
  assert.ok(Date.now() - started < 5000);
});

test("行を指すファイル名は scheme と読まず、実在を確かめるリンクにする", () => {
  assert.deepEqual(parseInline("[x](app.ts:12)"), [
    {
      kind: "link",
      href: "app.ts:12",
      title: null,
      raw: "[x](app.ts:12)",
      children: [{ kind: "text", text: "x" }],
    },
  ]);
});
