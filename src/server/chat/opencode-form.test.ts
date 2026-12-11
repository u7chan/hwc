import { expect, test } from "bun:test";
import { formAnswerOf, pendingOf, questionFormOf, type QuestionForm } from "./opencode-form";

function stringField(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    key: "q0",
    title: "技術構成",
    description: "技術構成はどうしますか?",
    type: "string",
    options: [
      { value: "plain", label: "素の HTML", description: "ビルド不要" },
      { value: "vite", label: "Vite" },
    ],
    custom: true,
    ...overrides,
  };
}

function multiField(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    key: "q1",
    title: "機能",
    description: "入れる機能はどれですか?",
    type: "multiselect",
    options: [
      { value: "score", label: "スコア" },
      { value: "hold", label: "ホールド" },
      { value: "ghost", label: "ゴースト" },
    ],
    custom: true,
    ...overrides,
  };
}

function formOf(fields: unknown[], metadata: unknown = { kind: "question" }): unknown {
  return { id: "frm_1", sessionID: "ses_1", title: "Questions", metadata, fields };
}

function listOf(...forms: unknown[]): unknown {
  return { data: forms };
}

function formFrom(...fields: Record<string, unknown>[]): QuestionForm {
  const form = questionFormOf(listOf(formOf(fields)));
  if (form === null) throw new Error("the form should be readable");
  return form;
}

test("a question form becomes a pending question with the form id as its id", () => {
  const form = formFrom(stringField());

  expect(pendingOf(form)).toEqual({
    kind: "question",
    toolUseId: "frm_1",
    tool: "question",
    freeText: true,
    questions: [
      {
        question: "技術構成はどうしますか?",
        header: "技術構成",
        multiSelect: false,
        options: [
          { label: "素の HTML", description: "ビルド不要" },
          { label: "Vite", description: null },
        ],
      },
    ],
  });
});

test("a multiselect field becomes a multi-select question", () => {
  const [question] = pendingQuestions(formFrom(multiField()));

  expect(question?.multiSelect).toBe(true);
});

test("a field without a description uses its title as the question and has no header", () => {
  const [question] = pendingQuestions(formFrom(stringField({ description: undefined })));

  expect(question).toMatchObject({ question: "技術構成", header: null });
});

test("free text is offered only when every question accepts it", () => {
  const form = formFrom(stringField(), multiField({ custom: false }));

  expect(pendingOf(form)).toMatchObject({ freeText: false });
});

test("a field that does not say custom does not accept free text", () => {
  const form = formFrom(stringField({ custom: undefined }));

  expect(pendingOf(form)).toMatchObject({ freeText: false });
});

test("forms that are not questions are not a pending question", () => {
  expect(questionFormOf(listOf(formOf([stringField()], { kind: "login" })))).toBeNull();
  expect(questionFormOf(listOf(formOf([stringField()], null)))).toBeNull();
  expect(questionFormOf(listOf())).toBeNull();
  expect(questionFormOf(null)).toBeNull();
});

test("the first question form is the one that is read", () => {
  const first = formOf([stringField()]);
  const second = { ...(formOf([multiField()]) as object), id: "frm_2" };

  expect(
    questionFormOf(listOf(formOf([stringField()], { kind: "other" }), first, second))?.id,
  ).toBe("frm_1");
});

test("a form the card cannot answer is not shown at all", () => {
  const unsupported: Record<string, unknown>[] = [
    { key: "n", type: "number", title: "数" },
    { key: "b", type: "boolean", title: "はい" },
    stringField({ options: undefined }),
    stringField({ options: [] }),
    stringField({ hidden: true }),
    stringField({ when: [{ key: "q9", op: "eq", value: "x" }] }),
    stringField({ description: undefined, title: undefined }),
    stringField({ options: [{ value: "", label: "空" }] }),
  ];

  for (const field of unsupported) {
    expect(questionFormOf(listOf(formOf([field])))).toBeNull();
  }
  // 1 つでも答えられない項目があれば、答えられる項目も出さない。
  expect(questionFormOf(listOf(formOf([stringField(), unsupported[0]])))).toBeNull();
});

test("a form beyond the card limits is not shown", () => {
  const fields = [1, 2, 3, 4, 5].map((n) =>
    stringField({ key: `q${n}`, description: `質問 ${n}` }),
  );
  const options = Array.from({ length: 11 }, (_, n) => ({ value: `v${n}`, label: `案 ${n}` }));

  expect(questionFormOf(listOf(formOf(fields)))).toBeNull();
  expect(questionFormOf(listOf(formOf([stringField({ options })])))).toBeNull();
});

test("questions or labels that cannot be told apart make the form unanswerable", () => {
  const sameQuestion = [stringField(), stringField({ key: "q1" })];
  const sameLabel = stringField({
    options: [
      { value: "a", label: "同じ" },
      { value: "b", label: "同じ" },
    ],
  });

  expect(questionFormOf(listOf(formOf(sameQuestion)))).toBeNull();
  expect(questionFormOf(listOf(formOf([sameLabel])))).toBeNull();
});

test("a chosen label is answered with the option value, keyed by the field", () => {
  const form = formFrom(stringField(), multiField());

  const answer = formAnswerOf(form, [
    { question: "技術構成はどうしますか?", labels: ["Vite"] },
    { question: "入れる機能はどれですか?", labels: ["スコア", "ゴースト"] },
  ]);

  expect(answer).toEqual({ q0: "vite", q1: ["score", "ghost"] });
});

test("free text answers a single choice as a string and a multiselect as a one-item list", () => {
  const form = formFrom(stringField(), multiField());

  const answer = formAnswerOf(form, [
    { question: "技術構成はどうしますか?", text: "  自作\nエンジン " },
    { question: "入れる機能はどれですか?", text: "タイマー" },
  ]);

  expect(answer).toEqual({ q0: "自作 エンジン", q1: ["タイマー"] });
});

test("an answer the form does not allow is refused", () => {
  const form = formFrom(stringField(), multiField({ custom: false }));
  const first = { question: "技術構成はどうしますか?", labels: ["Vite"] };
  const second = { question: "入れる機能はどれですか?", labels: ["スコア"] };

  expect(formAnswerOf(form, [first, second])).not.toBeNull();
  // 全質問に答えていない・余分な答え
  expect(formAnswerOf(form, [first])).toBeNull();
  expect(formAnswerOf(form, [first, second, second])).toBeNull();
  // 質問文が違う（クライアントが送った文言は使わない）
  expect(formAnswerOf(form, [{ ...first, question: "別の質問" }, second])).toBeNull();
  // 選択肢に無いラベル・空の選択・単一選択に複数・同じラベルの重複
  expect(formAnswerOf(form, [{ ...first, labels: ["無い"] }, second])).toBeNull();
  expect(formAnswerOf(form, [{ ...first, labels: [] }, second])).toBeNull();
  expect(formAnswerOf(form, [{ ...first, labels: ["Vite", "素の HTML"] }, second])).toBeNull();
  expect(formAnswerOf(form, [first, { ...second, labels: ["スコア", "スコア"] }])).toBeNull();
  // 自由入力を許さない質問への本文・空の本文
  expect(formAnswerOf(form, [first, { question: second.question, text: "自由" }])).toBeNull();
  expect(formAnswerOf(form, [{ ...first, text: "  " } as never, second])).toBeNull();
});

test("a free-text answer longer than the limit is refused", () => {
  const form = formFrom(stringField());
  const question = "技術構成はどうしますか?";

  expect(formAnswerOf(form, [{ question, text: "あ".repeat(2_000) }])).not.toBeNull();
  expect(formAnswerOf(form, [{ question, text: "あ".repeat(2_001) }])).toBeNull();
});

function pendingQuestions(form: QuestionForm) {
  const pending = pendingOf(form);
  if (pending.kind !== "question") throw new Error("the form should be a question");
  return pending.questions;
}
