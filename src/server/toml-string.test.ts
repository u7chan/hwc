import { expect, test } from "bun:test";
import { tomlBasicString } from "./toml-string";

// Codex は `--config key=<値>` の値を TOML として読む。値を読み戻せることが仕様。
const read = (text: string) =>
  (Bun.TOML.parse(`value = ${tomlBasicString(text)}`) as { value: string }).value;

test.each([
  ["a line with a quote, a backslash and a dollar", 'say "hi" \\ $HOME `x`'],
  ["lines and a tab", "1 行目\n\n- 2\n\t字下げ"],
  ["Japanese and an emoji", "調査して 🔍 結果を返す"],
  ["a C1 control and the line separators", "a\u0085b c d"],
])("reads back %s as it was written", (_name, text) => {
  expect(read(text)).toBe(text);
});

test("escapes DEL, which TOML does not allow as it is, and keeps the argument free of control characters", () => {
  const text = "a\u007fb";

  expect(read(text)).toBe(text);
  expect(tomlBasicString(text)).not.toMatch(/\p{Cc}/u);
});

test("replaces a lone surrogate with U+FFFD, since TOML takes only scalar values", () => {
  expect(read("a\ud800b")).toBe("a�b");
  expect(read("a\udc00")).toBe("a�");
});

test("keeps a valid surrogate pair", () => {
  expect(read("\u{1f50d}")).toBe("\u{1f50d}");
});
