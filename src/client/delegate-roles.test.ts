import { describe, expect, test } from "bun:test";
import { type DelegateRole, presetRole, presetRoles } from "../shared/delegate-roles";
import type { EndpointView } from "../shared/endpoints";
import {
  defaultEffortName,
  diffRoles,
  isDuplicateRoleName,
  isEffortSettled,
  isEndpointSettled,
  isSameRole,
  newRole,
  providerChoiceNote,
  replaceRole,
  roleEffort,
  roleEndpointError,
  roleNameError,
  rolesWithoutCandidateModels,
  roleSummary,
  withProvider,
} from "./delegate-roles";

const OPUS = { provider: "claude", id: "opus" };
const SONNET = { provider: "claude", id: "sonnet" };

const ENDPOINT: EndpointView = {
  id: "abc",
  name: "テスト接続先",
  url: "https://api.example.com",
  keyHint: "…0001",
  models: [{ id: "beam-code", efforts: ["low", "high"] }],
};

const REVIEW: DelegateRole = {
  ...presetRole("レビュー"),
  model: OPUS,
  effort: "high",
  prompt: "コードは変更せず、指摘だけを返してください。",
};

describe("一覧の 2 行目", () => {
  test("モデルが既定のときは、エージェント画面の既定を括弧で見せ、その effort を札にする", () => {
    const defaults = { claude: { model: SONNET, effort: "medium" } };
    expect(roleSummary(presetRole("実装"), defaults, { "claude/sonnet": "Sonnet" }, [])).toEqual({
      text: "Claude · 既定（Sonnet）",
      effort: "medium",
      hasPrompt: false,
    });
  });

  test("エージェント画面に既定が無ければ、CLI の既定と出す", () => {
    const research: DelegateRole = { ...presetRole("実装"), name: "調査", provider: "pi" };
    expect(roleSummary(research, {}, null, [])).toEqual({
      text: "Pi · 既定（CLI の既定）",
      effort: null,
      hasPrompt: false,
    });
  });

  test("モデルを指定したロールは、そのモデルと effort を出し、プロンプトの有無を持つ", () => {
    expect(roleSummary(REVIEW, {}, { "claude/opus": "Opus" }, [])).toEqual({
      text: "Claude · Opus",
      effort: "high",
      hasPrompt: true,
    });
  });

  test("接続先を使うロールは接続先の名前を挟み、登録から消えていればそう出す", () => {
    const role: DelegateRole = {
      ...presetRole("実装"),
      endpoint: "abc",
      model: { provider: "claude", id: "beam-code" },
    };
    const text = (endpoints: Parameters<typeof roleSummary>[3]) =>
      roleSummary(role, {}, null, endpoints).text;

    expect(text([ENDPOINT])).toBe("Claude · テスト接続先 · beam-code");
    expect(text([])).toBe("Claude · 登録に無い接続先 · beam-code");
    expect(text(null)).toBe("Claude · 接続先 · beam-code");
  });

  test("effort に対応しない既定のモデルは、エフォートを「なし」と出す", () => {
    expect(defaultEffortName("claude", { claude: { model: SONNET, effort: null } })).toBe("なし");
  });
});

describe("名前の指摘", () => {
  test("ほかのロールと同じ名前は重複とみなす。前後の空白は落として比べる", () => {
    expect(isDuplicateRoleName(presetRoles(), " レビュー ", null)).toBe(true);
    expect(roleNameError(presetRoles(), " レビュー ", null)).toBe("同じ名前のロールがあります。");
  });

  test("編集中のロール自身の名前は重複としない", () => {
    expect(roleNameError(presetRoles(), "レビュー", "レビュー")).toBeNull();
  });

  test("20 文字を超える名前は指摘し、空の名前は指摘しない", () => {
    expect(roleNameError([], "あ".repeat(21), null)).toBe("名前は 20 文字までです。");
    expect(roleNameError([], "", null)).toBeNull();
  });
});

describe("追加と切り替え", () => {
  test("追加するロールは Claude・既定で始め、未導入なら Antigravity、それも未導入なら Pi にする", () => {
    expect(newRole(null)).toMatchObject({ provider: "claude", model: null, effort: null });
    expect(
      newRole({ claude: false, codex: false, agy: true, opencode: false, pi: true }).provider,
    ).toBe("agy");
    const installs = { claude: false, codex: false, agy: false, opencode: false, pi: true };
    expect(newRole(installs).provider).toBe("pi");
  });

  test("プロバイダーを切り替えると、モデルとエフォートは既定に戻る", () => {
    expect(withProvider(REVIEW, "pi")).toEqual({
      ...REVIEW,
      provider: "pi",
      model: null,
      effort: null,
    });
    expect(withProvider(REVIEW, "claude")).toBe(REVIEW);
  });

  test("追加は末尾に足し、編集は同じ位置で置き換える", () => {
    const renamed = { ...REVIEW, name: "別名" };
    expect(replaceRole(presetRoles(), null, renamed).map((role) => role.name)).toEqual([
      "実装",
      "レビュー",
      "別名",
    ]);
    expect(replaceRole(presetRoles(), "実装", renamed).map((role) => role.name)).toEqual([
      "別名",
      "レビュー",
    ]);
  });

  test("モデルの印（free）が違うだけなら、同じロールとみなす", () => {
    expect(isSameRole(REVIEW, { ...REVIEW, model: { ...OPUS, free: true } })).toBe(true);
    expect(isSameRole(REVIEW, { ...REVIEW, model: SONNET })).toBe(false);
  });
});

describe("モデルを指定したときのエフォート", () => {
  const saved = { model: OPUS, effort: "medium" };

  test("選んだ値を使い、選んでいなければ起動の既定と同じモデルのときだけ既定の値を入れる", () => {
    expect(roleEffort(["medium", "high"], OPUS, saved, "high")).toBe("high");
    expect(roleEffort(["medium", "high"], OPUS, saved, null)).toBe("medium");
    expect(roleEffort(["medium", "high"], SONNET, saved, null)).toBeNull();
  });

  test("候補を読めるまでは、保存してある値のまま", () => {
    expect(roleEffort(undefined, OPUS, saved, "high")).toBe("high");
  });

  test("effort を選べるモデルは、選ぶまで保存できない", () => {
    const original = { model: null, effort: null };
    expect(isEffortSettled(["high"], { model: OPUS, effort: null }, original)).toBe(false);
    expect(isEffortSettled([], { model: OPUS, effort: null }, original)).toBe(true);
  });

  test("候補を読めない間は、モデルと effort を変えていないときだけ保存できる", () => {
    expect(isEffortSettled(null, REVIEW, REVIEW)).toBe(true);
    expect(isEffortSettled(null, { model: SONNET, effort: null }, REVIEW)).toBe(false);
  });
});

test("only a preset role marks the provider it starts out with", () => {
  expect(providerChoiceNote("claude", "レビュー", true)).toBe("初期値");
  expect(providerChoiceNote("agy", "レビュー", true)).toBeNull();
  expect(providerChoiceNote("pi", "レビュー", true)).toBeNull();
  expect(providerChoiceNote("claude", "調査", true)).toBeNull();
  expect(providerChoiceNote("claude", null, true)).toBeNull();
});

test("a provider that is not installed says so instead", () => {
  expect(providerChoiceNote("claude", "レビュー", false)).toBe("未導入");
});

describe("取り込みの差分", () => {
  const current = [
    presetRole("実装"),
    presetRole("レビュー"),
    { ...presetRole("実装"), name: "調査" },
  ];
  const updated = { ...presetRole("レビュー"), prompt: "指摘だけを返してください。" };
  const added = { ...presetRole("実装"), name: "設計" };

  test("追加・上書き・削除を名前で分ける", () => {
    const next = [presetRole("実装"), updated, added];
    const diff = diffRoles(current, next);
    expect(diff.added.map((role) => role.name)).toEqual(["設計"]);
    expect(diff.updated.map((change) => change.after.name)).toEqual(["レビュー"]);
    expect(diff.removed.map((role) => role.name)).toEqual(["調査"]);
    expect(diff.reordered).toBe(false);
  });

  test("同じ中身のロールは、差分に含めない", () => {
    expect(diffRoles(current, current)).toEqual({
      added: [],
      updated: [],
      removed: [],
      reordered: false,
    });
  });

  test("並び順だけが違うときは reordered を立てる", () => {
    const design = { ...presetRole("実装"), name: "設計" };
    const research = { ...presetRole("実装"), name: "調査" };
    const before = [presetRole("実装"), presetRole("レビュー"), design, research];
    const after = [presetRole("実装"), presetRole("レビュー"), research, design];
    expect(diffRoles(before, after)).toEqual({
      added: [],
      updated: [],
      removed: [],
      reordered: true,
    });
  });
});

describe("取り込み先のモデル候補", () => {
  test("候補に無いモデルだけを返す", () => {
    expect(rolesWithoutCandidateModels([REVIEW], { claude: [OPUS] })).toEqual([]);
    expect(rolesWithoutCandidateModels([REVIEW], { claude: [SONNET] })).toEqual([REVIEW]);
  });

  test("候補を読めていないプロバイダーは、判定しない", () => {
    expect(rolesWithoutCandidateModels([REVIEW], { claude: null })).toEqual([]);
    expect(rolesWithoutCandidateModels([REVIEW], {})).toEqual([]);
  });
});

describe("接続先の指定を保存してよいか", () => {
  const fits: DelegateRole = {
    ...presetRole("実装"),
    endpoint: "abc",
    model: { provider: "claude", id: "beam-code" },
    effort: "high",
  };
  const unfit: DelegateRole = { ...fits, effort: "max" };

  test("登録に合う指定は保存でき、合わない指定へは変えられない", () => {
    expect(roleEndpointError([ENDPOINT], fits)).toBeNull();
    expect(roleEndpointError([ENDPOINT], unfit)).toBe("endpoint_model_unavailable");
    expect(isEndpointSettled([ENDPOINT], fits, presetRole("実装"))).toBe(true);
    expect(isEndpointSettled([ENDPOINT], unfit, fits)).toBe(false);
  });

  test.each([
    ["登録から外れた指定", [ENDPOINT]],
    ["接続先を読めない間", null],
  ])("%sでも、接続先の欄を変えなければ本文だけ直して保存できる", (_name, endpoints) => {
    expect(isEndpointSettled(endpoints, { ...unfit }, unfit)).toBe(true);
  });

  test("指定なしのロールは、接続先の一覧を待たない", () => {
    expect(isEndpointSettled(undefined, presetRole("実装"), fits)).toBe(true);
  });

  test("プロバイダーを切り替えると、接続先の指定は外れる", () => {
    expect(withProvider(fits, "pi")).toMatchObject({ endpoint: null, model: null, effort: null });
  });
});
