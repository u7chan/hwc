import { describe, expect, test } from "bun:test";
import {
  type EndpointInput,
  type EndpointInputError,
  normalizeApiKey,
  normalizeEndpointUrl,
  parseEndpointInput,
  parseEndpointModels,
  parseEndpointViews,
} from "./endpoints";

const INPUT: Omit<EndpointInput, "key"> = {
  name: "OpenCode Go",
  url: "https://api.example.com/v1",
  models: [{ id: "deepseek-v4.1-flash", efforts: ["low", "high", "max"] }],
};

describe("接続先の URL", () => {
  test.each([
    ["https://api.example.com", "https://api.example.com"],
    ["  https://API.example.com/go/  ", "https://api.example.com/go"],
    ["http://127.0.0.1:8080", "http://127.0.0.1:8080"],
    ["http://localhost:8080/api", "http://localhost:8080/api"],
  ])("%s は受け付ける", (input, expected) => {
    expect(normalizeEndpointUrl(input)).toBe(expected);
  });

  test.each([
    "http://api.example.com",
    "http://192.0.2.10",
    "http://127.example.com",
    "ftp://api.example.com",
    "https://user:secret@api.example.com",
    "https://api.example.com/?key=secret",
    "https://api.example.com/#token",
    "api.example.com",
    "",
  ])("%s は受け付けない", (input) => {
    expect(normalizeEndpointUrl(input)).toBeNull();
  });
});

test("変換して上限を超える URL は受け付けない", () => {
  // 非 ASCII は 1 文字が 9 文字のパーセント表記になる。
  expect(normalizeEndpointUrl(`https://api.example.com/${"あ".repeat(60)}`)).toBeNull();
});

test("受け付けた URL は、もう一度通しても同じ形になる", () => {
  const saved = normalizeEndpointUrl(`https://api.example.com/${"あ".repeat(50)}/`);

  expect(saved).not.toBeNull();
  expect(normalizeEndpointUrl(saved)).toBe(saved);
});

describe("キー", () => {
  test("前後の空白は落とす", () => {
    expect(normalizeApiKey("  sk-example-0001\n")).toBe("sk-example-0001");
  });

  test.each(["short", "with space 0001", "改行\nあり0001", ""])(
    "ヘッダーに載せられない %j は受け付けない",
    (key) => {
      expect(normalizeApiKey(key)).toBeNull();
    },
  );
});

describe("モデルと対応エフォート", () => {
  test("エフォートは段階の順に並べ、重複を除く", () => {
    expect(parseEndpointModels([{ id: "m", efforts: ["max", "low", "max"] }])).toEqual([
      { id: "m", efforts: ["low", "max"] },
    ]);
  });

  test("エフォートに対応しないモデルは、空で登録できる", () => {
    expect(parseEndpointModels([{ id: "m", efforts: [] }])).toEqual([{ id: "m", efforts: [] }]);
  });

  test.each([
    [[]],
    [[{ id: "", efforts: [] }]],
    [[{ id: "a b", efforts: [] }]],
    [[{ id: "-model", efforts: [] }]],
    [[{ id: "m", efforts: ["ultra"] }]],
    [
      [
        { id: "m", efforts: [] },
        { id: "m", efforts: ["low"] },
      ],
    ],
  ])("%j は受け付けない", (models) => {
    expect(parseEndpointModels(models)).toBeNull();
  });
});

test("キーを省いた入力は、保存済みのキーを使う指定として読む", () => {
  expect(parseEndpointInput(INPUT)).toEqual({ input: { ...INPUT, key: null } });
});

test.each<[unknown, EndpointInputError]>([
  [{ ...INPUT, name: " " }, "invalid_name"],
  [{ ...INPUT, url: "http://api.example.com" }, "invalid_url"],
  [{ ...INPUT, models: [] }, "invalid_models"],
  [{ ...INPUT, key: "x" }, "invalid_key"],
])("条件を満たさない入力は、直す項目を返す", (input, error) => {
  expect(parseEndpointInput(input)).toEqual({ error });
});

test("一覧の応答は、1 件でも形が違えば使わない", () => {
  const view = { id: "a1", ...INPUT, keyHint: "…0001" };

  expect(parseEndpointViews({ endpoints: [view] })).toEqual([view]);
  expect(parseEndpointViews({ endpoints: [view, { id: "a2" }] })).toBeNull();
  expect(parseEndpointViews({})).toBeNull();
});
