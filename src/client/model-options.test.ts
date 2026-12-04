import { describe, expect, test } from "bun:test";
import { modelOptions } from "./model-options";

const ids = (
  agent: Parameters<typeof modelOptions>[0],
  models: Parameters<typeof modelOptions>[1],
) => modelOptions(agent, models, null).map((option) => option.model.id);

describe("the model list in the pickers", () => {
  test("other CLIs keep the order their CLI returned", () => {
    const models = [
      { provider: "example", id: "zeta" },
      { provider: "example", id: "alpha" },
    ];
    expect(ids("codex", models)).toEqual(["zeta", "alpha"]);
    expect(modelOptions("codex", models, null).map((option) => option.label)).toEqual([
      "zeta",
      "alpha",
    ]);
  });

  test("OpenCode candidates are sorted by model id, and the candidates themselves stay as they are", () => {
    const models = [
      { provider: "opencode", id: "gemini-4-neon" },
      { provider: "opencode", id: "deepseek-v4.1-flash" },
      { provider: "opencode", id: "claude-fable-5-2" },
    ];
    expect(ids("opencode", models)).toEqual([
      "claude-fable-5-2",
      "deepseek-v4.1-flash",
      "gemini-4-neon",
    ]);
    expect(models.map((model) => model.id)).toEqual([
      "gemini-4-neon",
      "deepseek-v4.1-flash",
      "claude-fable-5-2",
    ]);
  });

  test("numbers in an id are compared as numbers", () => {
    const models = ["gpt-5.10", "gpt-5.4", "gpt-5.4-mini", "gpt-10"];
    expect(
      ids(
        "opencode",
        models.map((id) => ({ provider: "opencode", id })),
      ),
    ).toEqual(["gpt-5.4", "gpt-5.4-mini", "gpt-5.10", "gpt-10"]);
  });

  test("digit runs too long for a double still sort in order", () => {
    const models = ["m-12345678901234567891", "m-12345678901234567890"];
    expect(
      ids(
        "opencode",
        models.map((id) => ({ provider: "opencode", id })),
      ),
    ).toEqual(["m-12345678901234567890", "m-12345678901234567891"]);
  });

  test("free models come after the paid ones, each group by id", () => {
    const models = [
      { provider: "opencode", id: "alpha-free", free: true as const },
      { provider: "opencode", id: "beta" },
      { provider: "opencode", id: "gamma-free", free: true as const },
      { provider: "opencode", id: "delta" },
    ];
    expect(ids("opencode", models)).toEqual(["beta", "delta", "alpha-free", "gamma-free"]);
  });

  test("a model offered by two providers is labeled with its billing route", () => {
    const models = [
      { provider: "opencode-go", id: "deepseek-v4.1-flash" },
      { provider: "opencode", id: "deepseek-v4.1-flash-free" },
      { provider: "opencode", id: "deepseek-v4.1-flash" },
    ];
    expect(modelOptions("opencode", models, null).map((option) => option.label)).toEqual([
      "deepseek-v4.1-flash（Zen）",
      "deepseek-v4.1-flash（Go）",
      "deepseek-v4.1-flash-free",
    ]);
  });

  test("an unknown provider keeps its id in the label", () => {
    const models = [
      { provider: "local", id: "beam" },
      { provider: "opencode", id: "beam" },
    ];
    expect(modelOptions("opencode", models, null).map((option) => option.label)).toEqual([
      "beam（local）",
      "beam（Zen）",
    ]);
  });

  test("a provider named after an Object member keeps its id in the label", () => {
    const models = [
      { provider: "constructor", id: "beam" },
      { provider: "opencode", id: "beam" },
    ];
    expect(modelOptions("opencode", models, null).map((option) => option.label)).toEqual([
      "beam（constructor）",
      "beam（Zen）",
    ]);
  });

  test("a unique id is labeled without its provider", () => {
    expect(
      modelOptions("opencode", [{ provider: "opencode", id: "kimi-k3.1-pro" }], null).map(
        (option) => option.label,
      ),
    ).toEqual(["kimi-k3.1-pro"]);
  });

  test("Pi keeps the provider-qualified label and never gains a billing route", () => {
    expect(
      modelOptions("pi", [{ provider: "opencode-go", id: "qwen3.8-max" }], null).map(
        (option) => option.label,
      ),
    ).toEqual(["opencode-go/qwen3.8-max"]);
    expect(
      modelOptions(
        "pi",
        [
          { provider: "example", id: "beam" },
          { provider: "other", id: "beam" },
        ],
        null,
      ).map((option) => option.label),
    ).toEqual(["example/beam", "other/beam"]);
  });
});
