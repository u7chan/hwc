import { expect, test } from "bun:test";

const tokens = await Bun.file("src/client/styles/tokens.css").text();
const partFiles: string[] = [];
for await (const file of new Bun.Glob("src/client/styles/**/*.css").scan(".")) {
  if (!file.endsWith("/tokens.css")) partFiles.push(file);
}
partFiles.sort();
const app = (await Promise.all(partFiles.map((file) => Bun.file(file).text()))).join("\n");
// tokens.css と各パートは同じページに読み込まれる。解決と接頭辞は全体で見る。
const css = `${tokens}\n${app}`;

// 素の値と役割トークンが混ざると、同じ意図の値が少しずつずれる。機械で見張れる範囲はここで止める。
const SPACING_SCALE = new Set([
  "4px",
  "8px",
  "12px",
  "16px",
  "20px",
  "24px",
  "32px",
  "40px",
  "48px",
]);
const RADIUS_SCALE = new Set(["8px", "10px", "12px", "16px", "24px"]);

// パレットは tokens.css の :root とテーマ別の :root[...] にだけ書く。
function paletteBlocks(text: string): string[] {
  return [...text.matchAll(/:root[^{]*\{[^}]*\}/g)].map((match) => match[0]);
}

function declarations(text: string, properties: RegExp): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => properties.test(line));
}

test("every var() reference resolves to a declared token", () => {
  const declared = new Set([...css.matchAll(/^\s+(--[a-z0-9-]+):/gm)].map((match) => match[1]));
  const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]));
  const missing = [...used].filter((name) => !declared.has(name));

  expect(missing).toEqual([]);
});

test("colors are literals only inside the token palettes", () => {
  const palettes = paletteBlocks(tokens);
  let rest = tokens;
  for (const block of palettes) rest = rest.replace(block, "");
  const pattern = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g;
  const literals = [
    ...[...rest.matchAll(pattern)].map((match) => match[0]),
    ...[...app.matchAll(pattern)].map((match) => match[0]),
  ];

  expect(literals).toEqual([]);
  expect(palettes.length).toBeGreaterThan(1);
  expect(palettes[0]).toContain("--color-accent:");
  expect(palettes[1]).toContain("--color-accent:");
});

test("spacing and radius come from the tokens", () => {
  const spacing = declarations(app, /^(padding|margin|gap|row-gap|column-gap)[a-z-]*:/).filter(
    (line) => {
      const values = line.match(/\b\d+px\b/g) ?? [];
      return values.some((value) => SPACING_SCALE.has(value));
    },
  );
  const radius = declarations(app, /^border(-[a-z]+)*-radius:/).filter((line) => {
    const values = line.match(/\b\d+px\b/g) ?? [];
    return values.some((value) => RADIUS_SCALE.has(value));
  });

  expect([...spacing, ...radius]).toEqual([]);
});

// 画面幅の境目は layout.ts の 1 か所で決め、狭い側は広い側をそのまま反転する。
// `max-width: 899px` では 899.2px のような端数がどちらの条件にも一致しない。
test("the layout breakpoint inverts the wide layout query", async () => {
  const layout = await Bun.file("src/client/layout.ts").text();
  const wide = /WIDE_LAYOUT_QUERY = "([^"]+)"/.exec(layout)?.[1] ?? "";
  const narrow = `not all and ${wide}`;
  const width = /min-width:\s*(\d+)px/.exec(wide)?.[1] ?? "";
  const queries = [...app.matchAll(/@media\s+([^{]+?)\s*\{/g)].map((match) => match[1].trim());
  const atBreakpoint = queries.filter(
    (query) => query.includes(`${width}px`) || query.includes(`${Number(width) - 1}px`),
  );

  expect(wide).not.toBe("");
  expect(atBreakpoint).toContain(narrow);
  expect(atBreakpoint.filter((query) => query !== wide && query !== narrow)).toEqual([]);
});

test("selectors keep the hwc- prefix", () => {
  const names = [...css.matchAll(/^\s*\.([a-zA-Z][\w-]*)/gm)].map((match) => match[1]);
  const unprefixed = [...new Set(names)].filter((name) => !name.startsWith("hwc-"));

  expect(unprefixed).toEqual([]);
});

test("classes used by the client keep the hwc- prefix", async () => {
  const offenders: string[] = [];
  for await (const file of new Bun.Glob("src/client/**/*.tsx").scan(".")) {
    const text = await Bun.file(file).text();
    for (const match of text.matchAll(/class=(?:"([^"]*)"|\{`([^`]*)`\})/g)) {
      for (const name of (match[1] ?? match[2] ?? "").split(/\s+/).filter(Boolean)) {
        if (!name.startsWith("hwc-")) offenders.push(`${file}: ${name}`);
      }
    }
  }

  expect(offenders).toEqual([]);
});

// マークの色は面ごとに書かず、marks.css の対応で決める。対象の綴りがずれると塗りが
// 外れてマークが消えるので、エージェントとアイコンのクラスの両方をここで固定する。
test("the mark colours cover every agent and every marked path", async () => {
  const marks = await Bun.file("src/client/styles/parts/marks.css").text();
  const icons = await Bun.file("src/client/icons.tsx").text();

  const missingAgents = ["pi", "claude", "codex", "opencode"].filter(
    (agent) => !marks.includes(`[data-agent="${agent}"]`),
  );
  const classes = [...icons.matchAll(/class="(hwc-[a-z-]*mark[a-z-]*)"/g)].map((match) => match[1]);
  const missingClasses = classes.filter((name) => !marks.includes(`.${name}`));

  expect(missingAgents).toEqual([]);
  expect(classes.length).toBeGreaterThan(0);
  expect(missingClasses).toEqual([]);
});

// スクロールバーの見た目は scroll.css にだけ置く。容器ごとに足すと、次に増えた一覧や
// ダイアログでだけ標準のバーが出る。隠す上書きだけを例外にする。
test("scrollbars are styled only in scroll.css", async () => {
  const offenders: string[] = [];
  for (const file of partFiles) {
    if (file.endsWith("/scroll.css")) continue;
    const text = await Bun.file(file).text();
    text.split("\n").forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed === "scrollbar-width: none;") return;
      if (/scrollbar-[a-z]+:/.test(trimmed)) offenders.push(`${file}:${index + 1}: ${trimmed}`);
    });
    // 疑似要素のブロックは改行をまたぐ。行ごとに見ると、整形後の装飾を見逃す。
    for (const block of text.matchAll(/([^{}]*::-webkit-scrollbar[^{}]*)\{([^}]*)\}/g)) {
      if (block[2].trim() !== "display: none;") offenders.push(`${file}: ${block[1].trim()}`);
    }
  }

  expect(offenders).toEqual([]);
});

// アイコンの豆腐は、欠けても気づきにくい。CSS と同梱物の対応をここで固定する。
const SYMBOLS_FACE = tokens.match(/@font-face\s*\{[^}]*Nerd Symbols Mono[^}]*\}/)?.[0] ?? "";
const UI_FACE = tokens.match(/@font-face\s*\{[^}]*Noto Sans JP[^}]*\}/)?.[0] ?? "";

function unicodeRangeCovers(range: string, codepoint: number): boolean {
  return range.split(",").some((part) => {
    const [from, to] = part.trim().replace(/^U\+/i, "").split("-");
    const start = Number.parseInt(from, 16);
    const end = to === undefined ? start : Number.parseInt(to, 16);
    return codepoint >= start && codepoint <= end;
  });
}

test("the nerd symbols font backs the mono stack", () => {
  const family = /font-family:\s*"([^"]+)"/.exec(SYMBOLS_FACE)?.[1];
  const stack = /--font-mono:\s*([^;]+);/.exec(tokens)?.[1] ?? "";

  expect(family).toBeDefined();
  expect(stack).toContain(`"${family}"`);
  // generic monospace より前でないと、フォールバックの解決で拾われない。
  expect(stack.indexOf(`"${family}"`)).toBeLessThan(stack.lastIndexOf("monospace"));
});

// 報告のあった U+E60B / U+E672 / U+F418 が漏れると、その行だけ豆腐に戻る。
test("the nerd symbols font covers the codepoints Herdr emits", () => {
  const range = /unicode-range:\s*([^;]+);/.exec(SYMBOLS_FACE)?.[1] ?? "";

  for (const codepoint of [0xe60b, 0xe672, 0xf418, 0xe0b0]) {
    expect(unicodeRangeCovers(range, codepoint)).toBe(true);
  }
});

// 範囲は CSS とフォントの作り方の両方に書く。片方だけ直すと、豆腐が戻るか無駄な取得が増える。
function normaliseRanges(range: string): string[] {
  return range
    .split(",")
    .map((part) => part.trim().replace(/^U\+/i, "").toLowerCase())
    .sort();
}

test("the stylesheet and the font recipe cover the same codepoints", async () => {
  const notice = await Bun.file("src/client/assets/fonts/NOTICE.md").text();
  const nerd = notice.slice(notice.indexOf("# Nerd Symbols Mono"));
  const recipe = /--unicodes="([^"]+)"/.exec(nerd)?.[1] ?? "";
  const range = /unicode-range:\s*([^;]+);/.exec(SYMBOLS_FACE)?.[1] ?? "";

  expect(recipe).not.toBe("");
  expect(normaliseRanges(range)).toEqual(normaliseRanges(recipe));
});

test("the nerd symbols font file exists where the stylesheet points", async () => {
  const url = /url\("([^"]+)"\)/.exec(SYMBOLS_FACE)?.[1] ?? "";
  const path = `src/client/styles/${url}`;

  expect(url).toEndWith(".woff2");
  expect(await Bun.file(path).exists()).toBe(true);
});

test("the ui font is bundled and backs the ui stack", async () => {
  const family = /font-family:\s*"([^"]+)"/.exec(UI_FACE)?.[1];
  const stack = (/--font-ui:\s*([^;]+);/.exec(tokens)?.[1] ?? "").trim();
  const url = /url\("([^"]+)"\)/.exec(UI_FACE)?.[1] ?? "";
  const path = `src/client/styles/${url}`;

  expect(family).toBe("Noto Sans JP");
  expect(stack.startsWith(`"${family}"`)).toBe(true);
  expect(url).toEndWith(".woff2");
  expect(await Bun.file(path).exists()).toBe(true);
});
