import { describe, expect, test } from "bun:test";
import {
  DELEGATE_ROLES_EXPORT_FORMAT,
  type DelegateRole,
  exportRoles,
  hintFromName,
  isPresetUnchanged,
  MAX_ROLES,
  parseRoleExport,
  parseRoles,
  parseStoredRoles,
  presetRole,
  presetRoles,
} from "./delegate-roles";

const RESEARCH: DelegateRole = {
  name: "調査",
  hint: "調べものを別のエージェントに任せるとき。例: 別で調べて",
  provider: "pi",
  endpoint: null,
  model: null,
  effort: null,
  prompt: "ファイルは変更せず、調べた結果だけを返してください。",
};

const REVIEW_OPUS: DelegateRole = {
  ...presetRole("レビュー"),
  model: { provider: "claude", id: "opus" },
  effort: "high",
  prompt: "コードは変更せず、指摘だけを返してください。",
};

describe("使いどころの定型", () => {
  test("名前を差し込んだ文を作る", () => {
    expect(hintFromName("実装")).toBe(
      "実装を別のエージェントに任せるとき。例: 別ペインで実装して、別AIで実装して、別エージェントで実装して、別で実装して",
    );
  });
});

describe("初期のロール", () => {
  test("実装とレビューの 2 つで、Claude・既定・既定・定型の使いどころ・プロンプト空", () => {
    expect(presetRoles()).toEqual([
      {
        name: "実装",
        hint: hintFromName("実装"),
        provider: "claude",
        endpoint: null,
        model: null,
        effort: null,
        prompt: "",
      },
      {
        name: "レビュー",
        hint: hintFromName("レビュー"),
        provider: "claude",
        endpoint: null,
        model: null,
        effort: null,
        prompt: "",
      },
    ]);
  });

  test("中身が初期値と同じ間だけ、変更なしとみなす", () => {
    expect(isPresetUnchanged(presetRole("実装"))).toBe(true);
    expect(isPresetUnchanged(REVIEW_OPUS)).toBe(false);
    expect(isPresetUnchanged({ ...presetRole("実装"), hint: "" })).toBe(false);
  });

  test("追加したロールは初期値を持たない", () => {
    expect(isPresetUnchanged(RESEARCH)).toBe(false);
  });
});

describe("画面からの保存", () => {
  test("初期のロールも含めて、受け取った順に並べる", () => {
    const parsed = parseRoles([RESEARCH, REVIEW_OPUS, presetRole("実装")]);
    expect(parsed?.map((role) => role.name)).toEqual(["調査", "レビュー", "実装"]);
  });

  test("初期のロールが欠けた一覧は、削除として断る", () => {
    expect(parseRoles([presetRole("実装"), RESEARCH])).toBeNull();
  });

  test("同じ名前が 2 つあれば断る", () => {
    expect(parseRoles([...presetRoles(), RESEARCH, { ...RESEARCH }])).toBeNull();
  });

  test("モデルが既定なのにエフォートを持つものは断る", () => {
    expect(parseRoles([...presetRoles(), { ...RESEARCH, effort: "high" }])).toBeNull();
  });

  test("Antigravity のロールも保存・書き出し・取り込みできる", () => {
    const agyReview: DelegateRole = {
      name: "AGYレビュー",
      hint: "Antigravity にレビューを任せるとき。",
      provider: "agy",
      endpoint: null,
      model: { provider: "agy", id: "gemini-4-neon" },
      effort: "high",
      prompt: "コードは変更せず、指摘だけを返してください。",
    };
    const roles = [...presetRoles(), agyReview];
    expect(parseRoles(roles)).toEqual(roles);
    expect(parseRoleExport(exportRoles(roles))).toEqual({ ok: true, roles });
  });

  test("返却と知識が成立した 5 つ以外のプロバイダーは断る", () => {
    expect(parseRoles([...presetRoles(), { ...RESEARCH, provider: "vim" }])).toBeNull();
    expect(parseRoles([...presetRoles(), { ...RESEARCH, provider: "shell" }])).toBeNull();
  });

  test.each(["codex", "opencode"] as const)(
    "%s も、モデルと effort とプロンプトを持つロールにできる",
    (provider) => {
      const role = {
        ...RESEARCH,
        provider,
        model: { provider: "openai", id: "gpt-6-luna" },
        effort: "high",
        prompt: "調べた根拠を 3 行で返す。",
      };
      const roles = [...presetRoles(), role];

      expect(parseRoles(roles)).toEqual(roles);
      expect(parseRoleExport(exportRoles(roles))).toEqual({ ok: true, roles });
      expect(parseStoredRoles(JSON.parse(JSON.stringify(roles)))).toEqual(roles);
    },
  );

  test("名前の前後の空白を落とし、連続する空白を 1 つに畳む", () => {
    const parsed = parseRoles([...presetRoles(), { ...RESEARCH, name: "  E2E   テスト " }]);
    expect(parsed?.[2]?.name).toBe("E2E テスト");
  });

  test("使いどころとプロンプトは空でよい", () => {
    const parsed = parseRoles([...presetRoles(), { ...RESEARCH, hint: "", prompt: "" }]);
    expect(parsed?.[2]).toEqual({ ...RESEARCH, hint: "", prompt: "" });
  });

  test(`${MAX_ROLES} 件を超える一覧は断る`, () => {
    const extra = Array.from({ length: MAX_ROLES - 1 }, (_, i) => ({ ...RESEARCH, name: `r${i}` }));
    expect(parseRoles([...presetRoles(), ...extra])).toBeNull();
  });
});

describe("保存済みファイルの読み込み", () => {
  test("ファイルが無い・壊れているときは初期のロールだけで始める", () => {
    expect(parseStoredRoles(null)).toEqual(presetRoles());
    expect(parseStoredRoles({ roles: [] })).toEqual(presetRoles());
  });

  test("保存した並び順のまま読む", () => {
    const roles = [RESEARCH, REVIEW_OPUS, presetRole("実装")];
    expect(parseStoredRoles(roles)).toEqual(roles);
  });

  test("欠けた初期のロールは初期値で先頭に補い、読めない行だけを捨てる", () => {
    const stored = parseStoredRoles([RESEARCH, { name: "" }, REVIEW_OPUS]);
    expect(stored).toEqual([presetRole("実装"), RESEARCH, REVIEW_OPUS]);
  });

  test("上限を超えた分は、後ろにある初期のロールを残して捨てる", () => {
    const extra = Array.from({ length: MAX_ROLES }, (_, i) => ({ ...RESEARCH, name: `r${i}` }));
    const stored = parseStoredRoles([...extra, ...presetRoles()]);
    expect(stored).toEqual([...extra.slice(0, MAX_ROLES - 2), ...presetRoles()]);
  });
});

describe("書き出しと取り込み", () => {
  const roles = [presetRole("実装"), REVIEW_OPUS, RESEARCH];

  test("書き出した内容を取り込むと、同じロールになる", () => {
    const exported = exportRoles(roles);
    expect(JSON.parse(exported)).toMatchObject({ format: DELEGATE_ROLES_EXPORT_FORMAT });
    expect(parseRoleExport(exported)).toEqual({ ok: true, roles });
  });

  test("JSON として読めないテキストは断る", () => {
    expect(parseRoleExport("{")).toEqual({
      ok: false,
      error: "JSON として読めません。書き出したテキストをそのまま貼り付けてください。",
    });
  });

  test("書き出しの目印が無い JSON は断る", () => {
    expect(parseRoleExport(JSON.stringify({ roles }))).toMatchObject({ ok: false });
  });

  test("初期のロールが欠けた一覧は断り、どれが欠けているかを返す", () => {
    const result = parseRoleExport(
      JSON.stringify({ format: DELEGATE_ROLES_EXPORT_FORMAT, roles: [presetRole("実装")] }),
    );
    expect(result).toEqual({
      ok: false,
      error: "初期のロール「レビュー」がありません。初期のロールは消せません。",
    });
  });

  test("名前の重複は断る", () => {
    const result = parseRoleExport(
      JSON.stringify({
        format: DELEGATE_ROLES_EXPORT_FORMAT,
        roles: [...presetRoles(), RESEARCH, { ...RESEARCH }],
      }),
    );
    expect(result).toEqual({ ok: false, error: "名前「調査」が重複しています。" });
  });

  test("上限を超える件数は断る", () => {
    const extra = Array.from({ length: MAX_ROLES - 1 }, (_, index) => ({
      ...RESEARCH,
      name: `r${index}`,
    }));
    const result = parseRoleExport(
      JSON.stringify({
        format: DELEGATE_ROLES_EXPORT_FORMAT,
        roles: [...presetRoles(), ...extra],
      }),
    );
    expect(result).toEqual({ ok: false, error: `ロールは ${MAX_ROLES} 件までです。` });
  });

  test("壊れたロールは、何件目がどの条件か返す", () => {
    const result = parseRoleExport(
      JSON.stringify({
        format: DELEGATE_ROLES_EXPORT_FORMAT,
        roles: [...presetRoles(), { ...RESEARCH, name: "" }],
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: "3 件目のロール: 名前が空か、20 文字を超えています。",
    });
  });
});

describe("接続先を使うロール", () => {
  const role: DelegateRole = {
    ...presetRole("実装"),
    endpoint: "abc",
    model: { provider: "claude", id: "beam-code" },
    effort: "high",
  };

  test("Claude のロールは、接続先とそのモデルを持てる", () => {
    expect(parseRoles([role, presetRole("レビュー")])?.[0]).toEqual(role);
  });

  test("接続先の欄が無い保存済みのロールは、指定なしで読む", () => {
    const { endpoint: _, ...saved } = presetRole("実装");

    expect(parseStoredRoles([saved, presetRole("レビュー")])[0]).toEqual(presetRole("実装"));
  });

  test.each([
    ["Claude 以外のロール", { provider: "pi" }],
    ["モデルが既定のロール", { model: null, effort: null }],
    ["接続先の id の形でない値", { endpoint: "../abc" }],
    ["Claude 以外のモデル", { model: { provider: "example", id: "beam" } }],
  ])("%sは、接続先を持てない", (_name, patch) => {
    expect(parseRoles([{ ...role, ...patch }, presetRole("レビュー")])).toBeNull();
  });
});
