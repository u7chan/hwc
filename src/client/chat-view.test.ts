import { expect, test } from "bun:test";
import type { ChatContext, ChatFile } from "../server/chat/contract";
import { MARKDOWN_MAX_LENGTH } from "./markdown/parse";
import {
  cacheView,
  compactionLabel,
  contextDetails,
  contextFill,
  contextMeter,
  contextPercent,
  contextText,
  contextTone,
  delegateView,
  launchView,
  formatTokens,
  messageFileDisplayName,
  linkLineLabel,
  linkOpensNewTab,
  messageFileKindLabel,
  messageLinks,
  splitInlineImages,
  taskStatusView,
} from "./chat-view";

test("only images actually drawn in the body leave the trailing list", () => {
  const files: ChatFile[] = [
    { name: "docs/a.png", version: "1-2", kind: "image", root: 0, imageRefs: ["docs/a.png"] },
    { name: "docs/b.png", version: "1-2", kind: "image", root: 0 },
    { name: "docs/c.png", version: "1-2", kind: "image", root: 0, imageRefs: ["docs/c.png"] },
    { name: "docs/preview/index.html", version: "1-2", kind: "html", root: 0 },
  ];
  const text = "![A](docs/a.png)\n\n```\n![C](docs/c.png)\n```";

  const { images, rest } = splitInlineImages("w1:p1", text, files);

  // 本文の表記から配信 URL を引ける。押したときのダイアログが使う。
  expect(images.get("docs/a.png")).toEqual({
    url: `/api/panes/w1%3Ap1/files?root=0&path=${encodeURIComponent("docs/a.png")}&v=1-2`,
    label: "a.png",
  });
  // 裸のパスだけの画像、フェンスの中で描かれない画像、HTML は末尾に残す。
  expect(rest.map((file) => file.name)).toEqual([
    "docs/b.png",
    "docs/c.png",
    "docs/preview/index.html",
  ]);
  expect(splitInlineImages("w1:p1", "", undefined)).toEqual({ images: new Map(), rest: [] });
});

test("a body over the analysis limit keeps every image in the trailing list", () => {
  const files: ChatFile[] = [
    { name: "docs/a.png", version: "1-2", kind: "image", root: 0, imageRefs: ["docs/a.png"] },
  ];
  const text = `![A](docs/a.png)\n${"x".repeat(MARKDOWN_MAX_LENGTH)}`;

  const { images, rest } = splitInlineImages("w1:p1", text, files);

  // 解析しない本文では記法が原文のまま残るので、末尾の一覧からも外さない。
  expect(images.size).toBe(0);
  expect(rest.map((file) => file.name)).toEqual(["docs/a.png"]);
});

test("a page chip and the preview header show the root label", () => {
  // チェックアウトのファイルは既定なので、名前と種別だけで足りる。
  expect(messageFileDisplayName("docs/preview/mock.html", undefined)).toBe("mock.html");
  expect(messageFileKindLabel(undefined)).toBe("HTML");

  // 同じベース名でも、根のラベルがあれば押す前に見分けられる。
  expect(messageFileDisplayName("docs/preview/mock.html", "/tmp")).toBe("mock.html · /tmp");
  expect(messageFileKindLabel("/tmp")).toBe("HTML · /tmp");
  expect(messageFileKindLabel("mock")).toBe("HTML · mock");
});

test("token counts are shortened the way pi's footer does", () => {
  expect(formatTokens(0)).toBe("0");
  expect(formatTokens(999)).toBe("999");
  expect(formatTokens(1_000)).toBe("1.0k");
  expect(formatTokens(9_999)).toBe("10.0k");
  expect(formatTokens(122_600)).toBe("123k");
  expect(formatTokens(999_999)).toBe("1000k");
  expect(formatTokens(1_000_000)).toBe("1.0M");
  expect(formatTokens(1_050_000)).toBe("1.1M");
  expect(formatTokens(12_345_678)).toBe("12M");
});

test("the percent is derived from tokens and window, one decimal below 10%", () => {
  expect(contextPercent({ tokens: 122_600, window: 1_000_000 })).toBeCloseTo(12.26);
  expect(contextPercent({ tokens: null, window: 1_000_000 })).toBeNull();
  expect(contextPercent({ tokens: 122_600, window: null })).toBeNull();
  // window 0 は Infinity になる。BFF はこの形を送らないが、描画側でも作らない。
  expect(contextPercent({ tokens: 122_600, window: 0 })).toBeNull();
});

test("the meter turns to attention only above 70%", () => {
  expect(contextTone(0)).toBe("secondary");
  expect(contextTone(70)).toBe("secondary");
  expect(contextTone(70.1)).toBe("attention");
  expect(contextTone(140)).toBe("attention");
});

test("the fill stays inside the track while the number may pass 100%", () => {
  expect(contextFill(12.3)).toBe(12.3);
  expect(contextFill(-5)).toBe(0);
  expect(contextFill(140)).toBe(100);
});

// Issue #45 の表と同じ並び。材料が増える順に、広い表現と狭い表現を固定する。
const contextRows: Array<{ context: ChatContext; wide: string | null; narrow: string | null }> = [
  {
    context: { tokens: 122_600, window: 1_000_000 },
    wide: "123k/1.0M (12.3%)",
    narrow: "12.3%",
  },
  { context: { tokens: null, window: 1_000_000 }, wide: "?/1.0M", narrow: "?" },
  { context: { tokens: 122_600, window: null }, wide: "123k/?", narrow: "123k" },
  { context: { tokens: null, window: null }, wide: null, narrow: null },
];

test("the context text falls back to the material it has in each width", () => {
  for (const row of contextRows) {
    expect(contextText(row.context, false)).toBe(row.wide);
    expect(contextText(row.context, true)).toBe(row.narrow);
  }
});

test("the meter is drawn only when there is something to show", () => {
  expect(contextMeter(null)).toBeNull();
  expect(contextMeter({ tokens: null, window: null })).toBeNull();
  expect(contextMeter({ tokens: 900_000, window: 1_000_000 })).toEqual({
    wide: "900k/1.0M (90.0%)",
    narrow: "90.0%",
    percent: 90,
    fill: 90,
    tone: "attention",
  });
  // window が分からないときは percent もバーも無い。
  expect(contextMeter({ tokens: 122_600, window: null })).toEqual({
    wide: "123k/?",
    narrow: "123k",
    percent: null,
    fill: 0,
    tone: "secondary",
  });
});

test("context details show exact values and unknown usage parts", () => {
  expect(
    contextDetails(
      { tokens: 81_900, window: 200_000 },
      {
        input: 11_000,
        output: 900,
        cacheRead: 70_000,
        cacheWrite: null,
        reasoning: null,
      },
    ),
  ).toEqual([
    ["使用量", "81,900"],
    ["設定枠", "200,000"],
    ["入力", "11,000"],
    ["出力", "900"],
    ["キャッシュ読取", "70,000"],
    ["キャッシュ書込", "不明"],
  ]);
  expect(contextDetails({ tokens: null, window: 100_000 }, undefined)).toEqual([
    ["使用量", "不明"],
    ["設定枠", "100,000"],
  ]);
  expect(
    contextDetails(
      { tokens: 8, window: null },
      {
        input: 1,
        output: 2,
        cacheRead: 1,
        cacheWrite: 0,
        reasoning: 4,
      },
    ).at(-1),
  ).toEqual(["推論", "4"]);
});

test("the compaction line says how much was compressed", () => {
  expect(compactionLabel({ at: 1_000, tokensBefore: 212_959, summary: "so far", index: 0 })).toBe(
    "212,959 tokens から圧縮",
  );
  expect(compactionLabel({ at: 1_000, tokensBefore: 950, summary: "so far", index: 0 })).toBe(
    "950 tokens から圧縮",
  );
  // 数を出せないときは、圧縮だけを伝える。
  expect(compactionLabel({ at: 1_000, tokensBefore: null, summary: "so far", index: 0 })).toBe(
    "圧縮",
  );
});

test("a delegated request has no status, and a returned result reads its status as a label and a tone", () => {
  expect(delegateView({ kind: "request", from: "w8W:p1" })).toEqual({ noun: "依頼", status: null });
  expect(delegateView({ kind: "reply", from: "w8W:p1", status: "completed" })).toEqual({
    noun: "返却",
    status: { label: "完了", tone: "success" },
  });
  // blocked は、委譲元の判断や入力がないと続けられない状態。
  expect(delegateView({ kind: "reply", from: "w8W:p1", status: "blocked" })).toEqual({
    noun: "返却",
    status: { label: "判断待ち", tone: "attention" },
  });
});

test("a task notification reads its status as a label and a tone", () => {
  expect(taskStatusView("completed")).toEqual({ label: "完了", tone: "success" });
  expect(taskStatusView("failed")).toEqual({ label: "失敗", tone: "attention" });
  expect(taskStatusView("stopped")).toEqual({ label: "停止", tone: "neutral" });
  // 知らない状態は、読み替えずに CLI の文字列を見せる。状態が無い通知は通知とだけ言う。
  expect(taskStatusView("killed")).toEqual({ label: "killed", tone: "neutral" });
  expect(taskStatusView(undefined)).toEqual({ label: "通知", tone: "neutral" });
});

test("maps a resolved link to the same destination as the chip", () => {
  const links = messageLinks("w1:p1", [
    { href: "docs/mock.html", name: "docs/mock.html", version: "1-2", kind: "html", root: 0 },
    { href: "./shot.png", name: "docs/shot.png", version: "3-4", kind: "image", root: 1 },
    { href: "src/app.ts", name: "src/app.ts", version: "5-6", kind: "text", root: 0 },
  ]);

  // HTML はチップと同じプレビュー。画像はチップと同じ拡大ダイアログの配信 URL。
  expect(links?.get("docs/mock.html")).toEqual({
    kind: "html",
    url: "/api/panes/w1%3Ap1/preview/0/docs/mock.html",
    file: { name: "docs/mock.html", version: "1-2", kind: "html", root: 0 },
  });
  expect(links?.get("./shot.png")?.url).toBe(
    `/api/panes/w1%3Ap1/files?root=1&path=${encodeURIComponent("docs/shot.png")}&v=3-4`,
  );
  // テキストは本文のリンクから新しいタブで開く。
  expect(links?.get("src/app.ts")).toEqual({
    kind: "text",
    url: "/api/panes/w1%3Ap1/preview/0/src/app.ts?raw=1",
  });
  expect(messageLinks("w1:p1", undefined)).toBeUndefined();
  expect(messageLinks("w1:p1", [])).toBeUndefined();
});

test("the cache expiry counts down in minutes and seconds", () => {
  const now = 1_000_000;
  expect(cacheView(now + 42 * 60_000 + 18_000, now)).toEqual({
    expired: false,
    wide: "42:18",
    narrow: "42m",
  });
  // 1 分未満は秒で出す。切り上げて、満了前に 0 を出さない。
  expect(cacheView(now + 42_000, now)).toEqual({ expired: false, wide: "0:42", narrow: "42s" });
  expect(cacheView(now + 500, now)).toEqual({ expired: false, wide: "0:01", narrow: "1s" });
});

test("an expired or unknown cache expiry is shown as expired only when known", () => {
  const now = 1_000_000;
  expect(cacheView(now, now)).toEqual({ expired: true, wide: "切れ", narrow: "切れ" });
  expect(cacheView(now - 1, now)).toEqual({ expired: true, wide: "切れ", narrow: "切れ" });
  expect(cacheView(null, now)).toBeNull();
  expect(cacheView(undefined, now)).toBeNull();
  expect(cacheView(Number.NaN, now)).toBeNull();
});

test("a link naming a line in the checkout opens that line in the app", () => {
  const link = { version: "1-2", kind: "text", root: 0 } as const;
  const links = messageLinks("w1:p1", [
    { ...link, href: "src/app.ts:741", name: "src/app.ts", line: 741 },
    // 行に見えても、BFF が実名として引いたものは行を持たない。
    { ...link, href: "out/Makefile#L12", name: "out/Makefile#L12" },
    { ...link, href: "/tmp/log.txt:3", name: "log.txt", root: 1, rootLabel: "/tmp", line: 3 },
  ]);

  expect(links?.get("src/app.ts:741")).toMatchObject({ checkoutPath: "src/app.ts", line: 741 });
  expect(links?.get("out/Makefile#L12")?.line).toBeUndefined();
  // アプリ内のプレビューはチェックアウトしか読まないので、外のファイルは新しいタブのまま。
  expect(links?.get("/tmp/log.txt:3")?.line).toBe(3);
  expect(links?.get("/tmp/log.txt:3")?.checkoutPath).toBeUndefined();
});

test("leaves a line outside the checkout to a new tab whatever the file is", () => {
  const link = { version: "1-2", kind: "html", root: 1, rootLabel: "/tmp" } as const;
  const links = messageLinks("w1:p1", [
    { ...link, href: "/tmp/report.html:2", name: "report.html", line: 2 },
    { ...link, href: "/tmp/report.html", name: "report.html" },
    { ...link, href: "a.html:2", name: "a.html", root: 0, rootLabel: undefined, line: 2 },
    { ...link, href: "b.txt", name: "b.txt", kind: "text" },
  ]);
  const newTab = (href: string) => linkOpensNewTab(links!.get(href)!);

  expect(newTab("/tmp/report.html:2")).toBe(true);
  // 行の無い HTML はプレビューのまま。
  expect(newTab("/tmp/report.html")).toBe(false);
  expect(newTab("a.html:2")).toBe(false);
  expect(newTab("b.txt")).toBe(true);
});

test("shows the line a link points at unless the label already has it", () => {
  expect(linkLineLabel(741, "app.ts")).toBe(":741");
  expect(linkLineLabel(7, "app.ts:71")).toBe(":7");
  expect(linkLineLabel(741, "app.ts:741")).toBe("");
  expect(linkLineLabel(741, "app.ts#L741")).toBe("");
  expect(linkLineLabel(undefined, "app.ts")).toBe("");
});

test("a launch with a role names the role and what it started", () => {
  expect(
    launchView(
      {
        launched: true,
        agent: "claude",
        role: "レビュー",
        requested: null,
        model: { provider: "claude", id: "opus" },
        effort: "high",
      },
      { "claude/opus": "Opus 5.5" },
    ),
  ).toEqual({
    title: "レビュー ロールで起動",
    lines: ["Claude · Opus 5.5 · high"],
    tone: "success",
  });
});

test("a launch against an endpoint names where the conversation goes", () => {
  const view = launchView(
    {
      launched: true,
      agent: "claude",
      role: "実装",
      requested: null,
      endpoint: "テスト接続先",
      model: { provider: "claude", id: "beam-code" },
      effort: "high",
    },
    null,
  );

  expect(view.lines).toEqual(["Claude · テスト接続先 · beam-code · high"]);
});

test.each([
  [null, "ロールの指定がありません。"],
  ["設計", "「設計」というロールがありません。"],
])("a launch without a role stands out and says why (%s)", (requested, reason) => {
  const launch = { launched: true as const, agent: "pi" as const, role: null, requested };

  expect(launchView({ ...launch, model: null, effort: null }, null)).toEqual({
    title: "ロールなしで起動",
    lines: ["Pi · CLI の既定", reason],
    tone: "attention",
  });
});

test.each([
  ["rejected", "起動できませんでした"],
  ["agent_start_failed", "起動できませんでした"],
  ["unknown_outcome", "起動できたか分かりません"],
  ["pane_rename_failed", "名前を付けられませんでした"],
])("a %s result does not claim more than what is known", (code, title) => {
  expect(launchView({ launched: false, code, message: "理由" }, null)).toEqual({
    title,
    lines: ["理由"],
    tone: "attention",
  });
});
