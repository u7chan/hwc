import { describe, expect, test } from "bun:test";
import { checkRepo, inspectComments, verdict } from "./comment-check";

const source = (...lines: string[]) => lines.join("\n");
const longLines = (text: string) => inspectComments(text).long.map((c) => c.lines);

describe("長いコメントの数え方", () => {
  test("// の連なりを 1 つのコメントとして、本文が 5 行以上のものだけ数える", () => {
    const five = source("// 1", "// 2", "// 3", "// 4", "// 5", "const a = 1;");
    const four = source("// 1", "// 2", "// 3", "// 4", "const a = 1;");
    expect(inspectComments(five).long).toEqual([{ line: 1, lines: 5, chars: 5 }]);
    expect(inspectComments(four).long).toEqual([]);
  });

  test("空の // 行は本文に数えず、行を連ねる", () => {
    const text = source("// 1", "// 2", "//", "// 3", "// 4", "// 5", "const a = 1;");
    expect(longLines(text)).toEqual([5]);
  });

  test("空行かコードを挟むと別のコメントになる", () => {
    const blank = source("// 1", "// 2", "// 3", "", "// 4", "// 5", "const a = 1;");
    const code = source("// 1", "// 2", "// 3", "const a = 1;", "// 4", "// 5", "const b = 2;");
    expect(longLines(blank)).toEqual([]);
    expect(longLines(code)).toEqual([]);
  });

  test("コードの行末に付いた // は、次の行の // と連ねない", () => {
    const text = source("const a = 1; // 注記", "// 1", "// 2", "// 3", "// 4", "const b = 2;");
    expect(longLines(text)).toEqual([]);
  });

  test("ブロックコメントは本文の行数で数え、空の * 行は数えない。JSX の {/* */} も同じ", () => {
    const block = source("/*", " * 1", " * 2", " *", " * 3", " * 4", " * 5", " */", "const a = 1;");
    const jsx = source(
      "<div>",
      "  {/*",
      "    1",
      "    2",
      "    3",
      "    4",
      "    5",
      "  */}",
      "</div>",
    );
    expect(longLines(block)).toEqual([5]);
    expect(longLines(jsx)).toEqual([5]);
  });

  test("指示（oxlint など）と /// は本文に数えない", () => {
    const text = source(
      "// oxlint-disable-next-line no-console",
      "// 1",
      "// 2",
      "// 3",
      "// 4",
      '/// <reference types="bun" />',
      "const a = 1;",
    );
    expect(longLines(text)).toEqual([]);
  });

  test("行番号は連なりの 1 行目を指す", () => {
    const text = source("const a = 1;", "", "  // 1", "  // 2", "  // 3", "  // 4", "  // 5");
    expect(inspectComments(text).long.map((c) => c.line)).toEqual([3]);
  });
});

describe("コメントではないもの", () => {
  const fiveLines = source("// 1", "// 2", "// 3", "// 4", "// 5");

  test("文字列の中の // と /* と */ は読み飛ばす", () => {
    const text = source(
      `const open = "/*";`,
      `const url = "https://example.com";`,
      fiveLines,
      `const close = "*/";`,
    );
    expect(inspectComments(text).long.map((c) => c.line)).toEqual([3]);
  });

  test("正規表現の中の / と // は、文字クラスやエスケープでも読み飛ばす", () => {
    const text = source(
      "const open = /[/*]/;",
      "const url = /^https?:\\/\\//;",
      fiveLines,
      "const close = /[*/]/;",
    );
    expect(inspectComments(text).long.map((c) => c.line)).toEqual([3]);
  });

  test("除算の / を正規表現の開始と取り違えない", () => {
    const text = source("const a = (x + 1) / 2; const t = `", fiveLines, "`;");
    expect(inspectComments(text).long).toEqual([]);
  });

  test("テンプレートの中の // は読み飛ばし、${} の中のコメントは数える", () => {
    const text = source(
      "const a = `http://example.com ${",
      "  // 1",
      "  // 2",
      "  // 3",
      "  // 4",
      "  // 5",
      "  b",
      "} // 文字列の続き`;",
    );
    expect(inspectComments(text).long.map((c) => [c.line, c.lines])).toEqual([[2, 5]]);
  });

  test("JSX の閉じタグを正規表現の開始と取り違えない", () => {
    const text = source("const a = <b>x</b>; const t = `", fiveLines, "`;");
    expect(inspectComments(text).long).toEqual([]);
  });

  test("JSX の文中のアポストロフィは、次の行のコメントを隠さない", () => {
    const text = source("const a = <p>don't</p>;", fiveLines);
    expect(inspectComments(text).long.map((c) => c.line)).toEqual([2]);
  });
});

describe("ドキュメントコメント", () => {
  test("/** は違反として行番号を返す。/**/ と文字列の中は違反にしない", () => {
    const text = source(
      "const a = 1;",
      "/** 説明 */",
      "export function f() {}",
      "/**/",
      `const glob = "src/**/*.ts";`,
      `const text = "/** 文字列 */";`,
    );
    expect(inspectComments(text).doc).toEqual([2]);
  });
});

describe("判定", () => {
  const long = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
      file: "src/a.ts",
      line: i + 1,
      lines: 5,
      chars: 5,
    }));

  test("予算を超えたら落とし、予算までなら通る", () => {
    expect(verdict({ long: long(3), doc: [] }, 2).errors).toHaveLength(1);
    expect(verdict({ long: long(2), doc: [] }, 2).errors).toEqual([]);
  });

  test("予算を下回ったら、落とさずに下げられる値を知らせる", () => {
    expect(verdict({ long: long(1), doc: [] }, 2)).toEqual({
      errors: [],
      hint: "予算を 1 に下げられます（LONG_COMMENT_BUDGET）",
    });
    expect(verdict({ long: long(2), doc: [] }, 2).hint).toBeNull();
  });

  test("ドキュメントコメントは場所を添えて落とす", () => {
    const { errors } = verdict({ long: [], doc: [{ file: "src/a.ts", line: 3 }] }, 0);
    expect(errors).toEqual(["src/a.ts:3 ドキュメントコメント（/**）は書かない。// にする"]);
  });
});

describe("このリポジトリ", () => {
  test("長いコメントは予算以内で、ドキュメントコメントは無い", async () => {
    const { errors } = verdict(await checkRepo());
    expect(errors).toEqual([]);
  });
});
