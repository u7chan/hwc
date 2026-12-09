import { describe, expect, test } from "bun:test";
import {
  BUILTIN_PROMPTS,
  defaultSystemPromptList,
  enabledPrompts,
  findLaunchPrompt,
  initialPromptId,
  MAX_SYSTEM_PROMPT_BODY_LENGTH,
  MAX_SYSTEM_PROMPT_NAME_LENGTH,
  MAX_SYSTEM_PROMPTS,
  parseStoredSystemPromptList,
  parseSystemPromptList,
  type SystemPrompt,
} from "./system-prompts";
import { characterCount } from "./templates";

const BUILTIN = BUILTIN_PROMPTS[0];
const MINE: SystemPrompt = { id: "mine", name: "レビュー口調", body: "Be terse.", enabled: true };

function listOf(...extra: SystemPrompt[]) {
  const list = defaultSystemPromptList();
  return { ...list, prompts: [...list.prompts, ...extra] };
}

describe("built-in prompts", () => {
  test("start enabled and are not the default, so launching without a choice stays unchanged", () => {
    expect(defaultSystemPromptList()).toEqual({
      prompts: [{ ...BUILTIN, enabled: true }],
      defaultId: null,
    });
  });

  test("fit the length every user prompt is held to, so they also fit a Codex launch line", () => {
    for (const prompt of BUILTIN_PROMPTS) {
      expect(characterCount(prompt.body)).toBeLessThanOrEqual(MAX_SYSTEM_PROMPT_BODY_LENGTH);
    }
  });

  test("keep their text from the code even if a saved copy was edited", () => {
    const parsed = parseSystemPromptList({
      prompts: [{ id: BUILTIN.id, name: "改名", body: "edited", enabled: false }],
      defaultId: null,
    });
    expect(parsed?.prompts).toEqual([{ ...BUILTIN, enabled: false }]);
  });

  test("cannot be removed from a saved list", () => {
    expect(parseSystemPromptList({ prompts: [MINE], defaultId: null })).toBeNull();
  });
});

describe("parseSystemPromptList", () => {
  test("accepts the built-ins plus user prompts and keeps their order", () => {
    const list = { ...listOf(MINE), defaultId: MINE.id };
    expect(parseSystemPromptList(list)).toEqual(list);
  });

  test("normalizes the name to one line and the body's line endings", () => {
    const parsed = parseSystemPromptList(
      listOf({ ...MINE, name: "  レビュー\n 口調 ", body: "a\r\nb\n" }),
    );
    expect(parsed?.prompts[1]).toMatchObject({ name: "レビュー 口調", body: "a\nb" });
  });

  test.each([
    ["an empty name", { name: " " }],
    ["a name over the limit", { name: "あ".repeat(MAX_SYSTEM_PROMPT_NAME_LENGTH + 1) }],
    ["an empty body", { body: "\n " }],
    ["a body over the limit", { body: "a".repeat(MAX_SYSTEM_PROMPT_BODY_LENGTH + 1) }],
    ["a body with a control character", { body: "a\u0000b" }],
    ["an id that is not a plain token", { id: "has space" }],
    ["a missing switch", { enabled: undefined }],
  ])("rejects the whole list for %s", (_label, patch) => {
    // 壊れた値を送る側の入力なので、型は合わせない。
    expect(parseSystemPromptList(listOf({ ...MINE, ...patch } as SystemPrompt))).toBeNull();
  });

  test("counts the limit in characters, not bytes", () => {
    const body = "あ".repeat(MAX_SYSTEM_PROMPT_BODY_LENGTH);
    expect(parseSystemPromptList(listOf({ ...MINE, body }))).not.toBeNull();
  });

  test("rejects duplicate ids and duplicate names, which the pulldown could not tell apart", () => {
    expect(parseSystemPromptList(listOf(MINE, { ...MINE, name: "別名" }))).toBeNull();
    expect(parseSystemPromptList(listOf(MINE, { ...MINE, id: "other" }))).toBeNull();
    expect(parseSystemPromptList(listOf({ ...MINE, name: BUILTIN.name }))).toBeNull();
  });

  test("rejects more prompts than the limit", () => {
    const many = Array.from({ length: MAX_SYSTEM_PROMPTS }, (_, index) => ({
      ...MINE,
      id: `p${index}`,
      name: `名前${index}`,
    }));
    expect(parseSystemPromptList(listOf(...many))).toBeNull();
  });

  test("rejects a default that is not in the list, but allows a disabled one", () => {
    expect(parseSystemPromptList({ ...listOf(MINE), defaultId: "gone" })).toBeNull();
    const disabled = { ...MINE, enabled: false };
    expect(parseSystemPromptList({ ...listOf(disabled), defaultId: MINE.id })).not.toBeNull();
  });

  test.each([[null], [[]], ["list"], [{ prompts: "x", defaultId: null }]])(
    "rejects a value that is not a list: %j",
    (value) => {
      expect(parseSystemPromptList(value)).toBeNull();
    },
  );
});

describe("parseStoredSystemPromptList", () => {
  test("starts from the defaults when the file is unreadable", () => {
    expect(parseStoredSystemPromptList(null)).toEqual(defaultSystemPromptList());
    expect(parseStoredSystemPromptList("garbage")).toEqual(defaultSystemPromptList());
  });

  test("drops only the broken rows and restores a built-in that went missing", () => {
    const parsed = parseStoredSystemPromptList({
      prompts: [MINE, { id: "bad", name: "", body: "x", enabled: true }, 3],
      defaultId: MINE.id,
    });
    expect(parsed).toEqual({
      prompts: [{ ...BUILTIN, enabled: true }, MINE],
      defaultId: MINE.id,
    });
  });

  test("forgets a default that no longer exists", () => {
    expect(parseStoredSystemPromptList({ prompts: [], defaultId: "gone" }).defaultId).toBeNull();
  });

  // 読んだ結果は、そのまま保存の検証を通る。通らないと、画面から直すこともできない。
  test.each([
    [
      "a user row taking the built-in's name, with the built-in missing",
      [{ ...MINE, name: BUILTIN.name }],
    ],
    [
      "a user row taking the built-in's name, ahead of a switched-off built-in",
      [
        { ...MINE, name: BUILTIN.name },
        { ...BUILTIN, enabled: false },
      ],
    ],
    ["two rows sharing a name", [MINE, { ...MINE, id: "other" }]],
    ["a row reusing the built-in's id", [{ ...MINE, id: BUILTIN.id }]],
  ])("always yields a list the strict parse accepts: %s", (_label, prompts) => {
    const stored = parseStoredSystemPromptList({ prompts, defaultId: MINE.id });
    expect(parseSystemPromptList(stored)).toEqual(stored);
  });

  test("keeps the built-in and its saved switch over a user row that took its name", () => {
    const parsed = parseStoredSystemPromptList({
      prompts: [
        { ...MINE, name: BUILTIN.name },
        { ...BUILTIN, enabled: false },
      ],
      defaultId: null,
    });
    expect(parsed.prompts).toEqual([{ ...BUILTIN, enabled: false }]);
  });

  test("keeps the built-ins and drops the overflow from the end", () => {
    const many = Array.from({ length: MAX_SYSTEM_PROMPTS + 3 }, (_, index) => ({
      ...MINE,
      id: `p${index}`,
      name: `名前${index}`,
    }));
    const parsed = parseStoredSystemPromptList({ prompts: many, defaultId: null });
    expect(parsed.prompts).toHaveLength(MAX_SYSTEM_PROMPTS);
    expect(parsed.prompts[0]?.id).toBe(BUILTIN.id);
    expect(parsed.prompts.at(-1)?.id).toBe(`p${MAX_SYSTEM_PROMPTS - BUILTIN_PROMPTS.length - 1}`);
  });
});

describe("what a launch can use", () => {
  const off = { ...MINE, id: "off", name: "切った", enabled: false };

  test("lists only the prompts whose switch is on", () => {
    expect(enabledPrompts(listOf(MINE, off)).map((prompt) => prompt.id)).toEqual([
      BUILTIN.id,
      MINE.id,
    ]);
  });

  test("preselects the default only while it is on", () => {
    expect(initialPromptId({ ...listOf(MINE, off), defaultId: MINE.id })).toBe(MINE.id);
    expect(initialPromptId({ ...listOf(MINE, off), defaultId: off.id })).toBeNull();
    expect(initialPromptId(listOf(MINE))).toBeNull();
  });

  test("refuses a prompt that is gone or switched off", () => {
    const list = listOf(MINE, off);
    expect(findLaunchPrompt(list, MINE.id)).toEqual(MINE);
    expect(findLaunchPrompt(list, off.id)).toBeNull();
    expect(findLaunchPrompt(list, "gone")).toBeNull();
  });
});
