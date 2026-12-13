import { expect, test } from "bun:test";
import type { EndpointView } from "../shared/endpoints";
import {
  draftOf,
  endpointErrorText,
  endpointSummary,
  needsKey,
  readDraft,
  toggleEffort,
} from "./endpoints";

const SAVED: EndpointView = {
  id: "a1",
  name: "テスト接続先",
  url: "https://api.example.com",
  models: [{ id: "deepseek-v4.1-flash", efforts: ["low", "high"] }],
  keyHint: "…0001",
};

test("編集を始めると、キー欄は空にする", () => {
  expect(draftOf(SAVED).key).toBe("");
});

test("エフォートは押すたびに足し外し、段階の順に並べる", () => {
  expect(toggleEffort(["high"], "low")).toEqual(["low", "high"]);
  expect(toggleEffort(["low", "high"], "high")).toEqual(["low"]);
});

test("追加・URL の変更・読めないキーでは、キーの入力が要る", () => {
  expect(needsKey(null, "https://api.example.com")).toBe(true);
  expect(needsKey(SAVED, "https://other.example.com")).toBe(true);
  expect(needsKey({ ...SAVED, keyHint: null }, SAVED.url)).toBe(true);
  expect(needsKey(SAVED, `${SAVED.url}/`)).toBe(false);
});

test("キーを空にした編集は、保存済みのキーを使う入力になる", () => {
  expect(readDraft({ ...draftOf(SAVED), name: "改名" }, SAVED)).toMatchObject({
    input: { name: "改名", key: null },
  });
});

test("URL を変えた編集は、キーを入れるまで保存できない", () => {
  const moved = { ...draftOf(SAVED), url: "https://other.example.com" };

  expect(readDraft(moved, SAVED)).toEqual({ error: "key_required" });
  expect(readDraft({ ...moved, key: "sk-example-0002" }, SAVED)).toMatchObject({
    input: { key: "sk-example-0002" },
  });
});

test("モデル ID の前後の空白は落とす", () => {
  const draft = { ...draftOf(SAVED), models: [{ id: " model-a ", efforts: [] }] };

  expect(readDraft(draft, SAVED)).toMatchObject({ input: { models: [{ id: "model-a" }] } });
});

test("知らないエラーは、保存できなかったと出す", () => {
  expect(endpointErrorText("duplicate_opencode_go")).toBe("OpenCode Go の接続先は 1 つだけです。");
  expect(endpointErrorText("constructor")).toBe("保存できませんでした。");
  expect(endpointErrorText(null)).toBe("保存できませんでした。");
});

test("一覧の行は、接続先のホストとモデルを出す", () => {
  expect(endpointSummary(SAVED)).toBe("api.example.com · deepseek-v4.1-flash");
});
