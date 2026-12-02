import { expect, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { composeInputText } from "../../shared/attachments";
import { createAgyChatClient, parseAgyTranscript } from "./agy";
import { ChatUnavailableError } from "./errors";

const ID = "00000000-0000-4000-8000-000000000001";

// CLI は利用者の入力を `<USER_REQUEST>` で包み、時刻や設定変更の注記を後ろに足す。
const request = (text: string, tail = "") =>
  `<USER_REQUEST>\n${text}\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-01-01T09:00:00+09:00.\n</ADDITIONAL_METADATA>${tail}`;

const userRow = (step: number, content: string, at = "2026-01-01T00:00:00Z") =>
  JSON.stringify({
    step_index: step,
    source: "USER_EXPLICIT",
    type: "USER_INPUT",
    status: "DONE",
    created_at: at,
    content,
  });

const plannerRow = (step: number, fields: Record<string, unknown>, at = "2026-01-01T00:00:01Z") =>
  JSON.stringify({
    step_index: step,
    source: "MODEL",
    type: "PLANNER_RESPONSE",
    status: "DONE",
    created_at: at,
    model: "beam-small-low",
    input_tokens: 100,
    cache_read_tokens: 0,
    output_tokens: 4,
    ...fields,
  });

const lines = (...rows: string[]) => `${rows.join("\n")}\n`;

// ask_question の引数は、質問の配列を JSON 文字列にして持つ。
const askArgs = (questions: unknown) => ({ questions: JSON.stringify(questions) });
const askStep = (step: number, questions: unknown, at = "2026-01-01T00:00:01Z") =>
  plannerRow(step, { tool_calls: [{ name: "ask_question", args: askArgs(questions) }] }, at);
const COLOR = { question: "好きな色は？", options: ["赤", "青", "緑"], is_multi_select: false };
const ANIMAL = { question: "好きな動物は？", options: ["犬", "猫", "鳥"], is_multi_select: true };
const answerRow = (step: number, answers: string[], completed = "2026-01-01T09:00:05+09:00") =>
  JSON.stringify({
    step_index: step,
    source: "MODEL",
    type: "GENERIC",
    created_at: "2026-01-01T00:00:03Z",
    content: [
      "Created At: 2026-01-01T09:00:02+09:00",
      `Completed At: ${completed}`,
      ...answers.map((answer, index) => `A${index + 1}: ${answer}`),
    ].join("\n"),
  });

test("a trailing ask_question step is a pending question that waits for a person", () => {
  const parsed = parseAgyTranscript(
    lines(userRow(0, request("ask me")), askStep(1, [COLOR, ANIMAL])),
    false,
  );

  expect(parsed.pending).toEqual({
    kind: "question",
    toolUseId: "agy:1",
    tool: "ask_question",
    questions: [
      {
        question: "好きな色は？",
        header: null,
        multiSelect: false,
        options: [
          { label: "赤", description: null },
          { label: "青", description: null },
          { label: "緑", description: null },
        ],
      },
      {
        question: "好きな動物は？",
        header: null,
        multiSelect: true,
        options: [
          { label: "犬", description: null },
          { label: "猫", description: null },
          { label: "鳥", description: null },
        ],
      },
    ],
  });
  expect(parsed.messages.map((message) => message.role)).toEqual(["user"]);
});

test("an answered ask_question becomes a question and answer pair in the chat", () => {
  const parsed = parseAgyTranscript(
    lines(
      userRow(0, request("ask me")),
      askStep(1, [COLOR, ANIMAL]),
      answerRow(2, ["青", "犬, 鳥"]),
      plannerRow(3, { content: "thanks" }, "2026-01-01T00:00:10Z"),
    ),
    false,
  );

  expect(parsed.pending).toBeUndefined();
  expect(parsed.messages.map(({ role, text, answerKind }) => ({ role, text, answerKind }))).toEqual(
    [
      { role: "user", text: "ask me", answerKind: undefined },
      { role: "agent", text: "好きな色は？", answerKind: undefined },
      { role: "user", text: "青", answerKind: "option" },
      { role: "agent", text: "好きな動物は？", answerKind: undefined },
      { role: "user", text: "犬, 鳥", answerKind: "option" },
      { role: "agent", text: "thanks", answerKind: undefined },
    ],
  );
  const color = parsed.messages[1];
  expect(color?.askOptions?.map((option) => [option.label, option.selected])).toEqual([
    ["赤", false],
    ["青", true],
    ["緑", false],
  ]);
  // 答えた時刻は結果の Completed At。ステップの created_at ではない。
  expect(parsed.messages[2]?.at).toBe(Date.parse("2026-01-01T09:00:05+09:00"));
});

test("a Write-in answer that is not an option is kept as free text", () => {
  const parsed = parseAgyTranscript(
    lines(userRow(0, request("ask me")), askStep(1, [COLOR]), answerRow(2, ["紫"])),
    false,
  );

  const answer = parsed.messages.at(-1);
  expect(answer).toMatchObject({ role: "user", text: "紫", answerKind: "text" });
});

test("a skipped question leaves no pending and no question and answer pair", () => {
  const parsed = parseAgyTranscript(
    lines(userRow(0, request("ask me")), askStep(1, [COLOR]), answerRow(2, ["User Skipped"])),
    false,
  );

  expect(parsed.pending).toBeUndefined();
  expect(parsed.messages.map((message) => message.role)).toEqual(["user"]);
});

test("a question that is no longer the last step stops waiting", () => {
  const parsed = parseAgyTranscript(
    lines(
      userRow(0, request("ask me")),
      askStep(1, [COLOR]),
      userRow(2, request("never mind"), "2026-01-01T00:00:09Z"),
    ),
    false,
  );

  expect(parsed.pending).toBeUndefined();
});

test("a question is only read when it is the only call of its step and fits the dialog", () => {
  const other = { name: "read_file", args: { Path: "/x" } };
  const ask = { name: "ask_question", args: askArgs([COLOR]) };
  const pendingOf = (calls: unknown[]) =>
    parseAgyTranscript(lines(plannerRow(1, { tool_calls: calls })), false).pending;

  expect(pendingOf([ask])).toBeDefined();
  // 同じステップの結果のうち、どれが質問のものか決められない。
  expect(pendingOf([other, ask])).toBeUndefined();
  // 切り詰めると Write-in の位置が画面とずれる。
  const many = { ...COLOR, options: Array.from({ length: 11 }, (_, index) => `選択肢 ${index}`) };
  expect(pendingOf([{ ...ask, args: askArgs([many]) }])).toBeUndefined();
  const questions = Array.from({ length: 5 }, () => COLOR);
  expect(pendingOf([{ ...ask, args: askArgs(questions) }])).toBeUndefined();
  // 長い引数は切り詰められて JSON として読めない。
  expect(pendingOf([{ ...ask, args: { questions: '[{"question":"好きな' } }])).toBeUndefined();
  expect(pendingOf([{ ...ask, args: askArgs([{ ...COLOR, options: [] }]) }])).toBeUndefined();
});

test("USER_INPUT keeps only the request and PLANNER_RESPONSE keeps only its text", () => {
  const parsed = parseAgyTranscript(
    lines(
      userRow(
        0,
        request(
          "hello\n\nsecond paragraph",
          "\n<USER_SETTINGS_CHANGE>\nThe user changed setting `Model Selection`.\n</USER_SETTINGS_CHANGE>",
        ),
      ),
      plannerRow(1, { tool_calls: [{ name: "read_file", args: { Path: "/x" } }] }),
      JSON.stringify({ step_index: 2, source: "MODEL", type: "GENERIC", content: "tool output" }),
      JSON.stringify({ step_index: 3, source: "SYSTEM", type: "SYSTEM_MESSAGE", content: "note" }),
      plannerRow(4, { content: "answer", thinking: "hidden" }),
    ),
    false,
  );

  expect(parsed.messages).toEqual([
    {
      id: "0",
      role: "user",
      text: "hello\n\nsecond paragraph",
      at: Date.parse("2026-01-01T00:00:00Z"),
    },
    { id: "4", role: "agent", text: "answer", at: Date.parse("2026-01-01T00:00:01Z") },
  ]);
  expect(parsed.model).toBe("beam-small-low");
});

test("a request that contains the closing tag is cut at the last one", () => {
  const parsed = parseAgyTranscript(
    lines(userRow(0, request("quote </USER_REQUEST> inside"))),
    false,
  );
  expect(parsed.messages[0]?.text).toBe("quote </USER_REQUEST> inside");
});

test("the attached-files note becomes attachments, not text", () => {
  const sent = composeInputText("look at this", ["/state/attachments/w1-p1/shot.png"]);
  const parsed = parseAgyTranscript(lines(userRow(0, request(sent))), false);
  expect(parsed.messages[0]).toMatchObject({
    role: "user",
    text: "look at this",
    attachments: [{ name: "shot.png", size: null }],
  });
});

test("rows that are not user text or a model reply with text are skipped", () => {
  const parsed = parseAgyTranscript(
    lines(
      userRow(0, "no request tag"),
      userRow(1, request("")),
      plannerRow(2, { content: "" }),
      "not json",
      JSON.stringify({ type: "USER_INPUT", content: request("no step") }),
    ),
    false,
  );
  expect(parsed.messages).toEqual([]);
  expect(parsed.model).toBe("beam-small-low");
});

test("a half-written last line is ignored and a clipped read drops its partial first line", () => {
  const whole = lines(userRow(0, request("first")), plannerRow(1, { content: "reply" }));
  expect(
    parseAgyTranscript(`${whole}{"step_index":2,"type":"PLANNER_`, false).messages,
  ).toHaveLength(2);

  const clipped = parseAgyTranscript(`tial row"}\n${whole}`, true);
  expect(clipped.messages.map((message) => message.text)).toEqual(["first", "reply"]);
});

test("the model comes from the latest reply", () => {
  const parsed = parseAgyTranscript(
    lines(
      plannerRow(0, { content: "a", model: "beam-small-low" }),
      plannerRow(1, { content: "b", model: "beam-large-high" }),
    ),
    false,
  );
  expect(parsed.model).toBe("beam-large-high");
});

async function withRoot<T>(
  run: (root: string, write: (text: string) => Promise<void>) => Promise<T>,
) {
  const root = await mkdtemp(join(tmpdir(), "hwc-agy-"));
  const logs = join(root, "brain", ID, ".system_generated", "logs");
  await mkdir(logs, { recursive: true });
  try {
    return await run(root, (text) => writeFile(join(logs, "transcript.jsonl"), text));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("the snapshot reads the conversation's transcript and has no context or compaction", async () => {
  await withRoot(async (root, write) => {
    await write(lines(userRow(0, request("hi")), plannerRow(1, { content: "hello" })));
    const snapshot = await createAgyChatClient({ root }).snapshot(ID);
    expect(snapshot).toMatchObject({
      context: null,
      compaction: null,
      truncated: false,
    });
    expect(snapshot.messages.map((message) => message.text)).toEqual(["hi", "hello"]);
  });
});

test("message ids distinguish conversations that reuse step numbers", async () => {
  await withRoot(async (root, write) => {
    const other = "00000000-0000-4000-8000-000000000002";
    const logs = join(root, "brain", other, ".system_generated", "logs");
    const transcript = lines(userRow(0, request("hi")), plannerRow(1, { content: "hello" }));
    await write(transcript);
    await mkdir(logs, { recursive: true });
    await writeFile(join(logs, "transcript.jsonl"), transcript);
    const client = createAgyChatClient({ root });
    const first = await client.snapshot(ID);
    const second = await client.snapshot(other);
    expect(first.messages.map((message) => message.id)).not.toEqual(
      second.messages.map((message) => message.id),
    );
    expect((await client.snapshot(ID)).messages.map((message) => message.id)).toEqual(
      first.messages.map((message) => message.id),
    );
  });
});

test("the effort at the end of the reply's model id is split off, as at launch", async () => {
  await withRoot(async (root, write) => {
    await write(lines(userRow(0, request("hi")), plannerRow(1, { content: "hello" })));
    const snapshot = await createAgyChatClient({ root }).snapshot(ID);
    expect(snapshot).toMatchObject({ model: "beam-small", effort: "low" });
  });
});

test("a model id without an effort suffix is shown as it is", async () => {
  await withRoot(async (root, write) => {
    await write(
      lines(userRow(0, request("hi")), plannerRow(1, { content: "hello", model: "beam-neon" })),
    );
    const snapshot = await createAgyChatClient({ root }).snapshot(ID);
    expect(snapshot).toMatchObject({ model: "beam-neon", effort: null });
  });
});

test("the etag changes when the transcript grows and stays when it does not", async () => {
  await withRoot(async (root, write) => {
    const client = createAgyChatClient({ root });
    await write(lines(userRow(0, request("hi"))));
    const first = await client.snapshot(ID);
    expect((await client.snapshot(ID)).etag).toBe(first.etag);

    await appendFile(
      join(root, "brain", ID, ".system_generated", "logs", "transcript.jsonl"),
      lines(plannerRow(1, { content: "hello" })),
    );
    const second = await client.snapshot(ID);
    expect(second.etag).not.toBe(first.etag);
    expect(second.messages).toHaveLength(2);
  });
});

test("a transcript larger than the limit is read from its tail and marked truncated", async () => {
  await withRoot(async (root, write) => {
    const rows = Array.from({ length: 6 }, (_, index) =>
      plannerRow(index, { content: `reply ${index}` }),
    );
    await write(lines(...rows));
    const snapshot = await createAgyChatClient({ root, maxBytes: 600 }).snapshot(ID);
    expect(snapshot.truncated).toBe(true);
    expect(snapshot.messages.at(-1)?.text).toBe("reply 5");
    expect(snapshot.messages.length).toBeLessThan(6);
  });
});

test("an id that is not a UUID is never turned into a path", async () => {
  await withRoot(async (root) => {
    const client = createAgyChatClient({ root });
    for (const id of ["../x", `${ID}/..`, "", "not-a-uuid", ID.toUpperCase()]) {
      await expect(client.snapshot(id)).rejects.toBeInstanceOf(ChatUnavailableError);
    }
  });
});

test("a conversation without a transcript is unavailable", async () => {
  await withRoot(async (root) => {
    const other = "00000000-0000-4000-8000-000000000002";
    await expect(createAgyChatClient({ root }).snapshot(other)).rejects.toBeInstanceOf(
      ChatUnavailableError,
    );
  });
});
