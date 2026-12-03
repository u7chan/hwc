import { expect, test } from "bun:test";
import type { PaneInteraction } from "../shared/confirmation";
import { confirmationView } from "./confirmation";

const pane = { agent: "codex", chat: true, agentStatus: "idle" as const };
const interaction: PaneInteraction = {
  kind: "folder-trust",
  id: "prompt-1",
  agent: "codex",
  directory: "/workspace/demo",
  submitted: false,
};
const state = { pane, interaction, dismissedId: null, failed: false, pending: false };

test("a recognized confirmation replaces even a readable saved conversation", () => {
  expect(confirmationView(state)).toBe("confirm");
  expect(confirmationView({ ...state, pane: { ...pane, chat: false } })).toBe("confirm");
});

test("terminal handoff suppresses the same confirmation, but not a different one", () => {
  expect(confirmationView({ ...state, dismissedId: "prompt-1" })).toBe("terminal");
  expect(confirmationView({ ...state, dismissedId: "older-prompt" })).toBe("confirm");
});

test("sending a response does not optimistically restore the composer", () => {
  expect(confirmationView({ ...state, interaction: { ...interaction, submitted: true } })).toBe(
    "confirm",
  );
});

test("unsupported and unreadable prompts stay in a read-only terminal view", () => {
  expect(confirmationView({ ...state, interaction: { kind: "terminal" } })).toBe("terminal");
  expect(confirmationView({ ...state, failed: true })).toBe("terminal");
});

test("Codex accepts its first message before a conversation id is available", () => {
  const initial = { ...state, pane: { ...pane, chat: false }, interaction: null };
  expect(confirmationView(initial)).toBe("normal");
  expect(confirmationView({ ...initial, interaction })).toBe("confirm");
  expect(confirmationView({ ...initial, interaction: { kind: "terminal" } })).toBe("terminal");
  expect(confirmationView({ ...initial, failed: true })).toBe("terminal");
  expect(confirmationView({ ...initial, pane: { ...initial.pane, agentStatus: "blocked" } })).toBe(
    "terminal",
  );
});

test("chat returns only after the confirmation and blocked state have cleared", () => {
  expect(confirmationView({ ...state, interaction: null })).toBe("normal");
  expect(
    confirmationView({ ...state, interaction: null, pane: { ...pane, agentStatus: "blocked" } }),
  ).toBe("terminal");
});

test("Pi shows the confirmation while the idle trust prompt is on screen", () => {
  const piPane = { ...pane, agent: "pi", chat: false };
  const pi = { ...interaction, agent: "pi" as const };
  expect(
    confirmationView({
      pane: piPane,
      interaction: pi,
      dismissedId: null,
      failed: false,
      pending: false,
    }),
  ).toBe("confirm");
  expect(
    confirmationView({
      pane: piPane,
      interaction: null,
      dismissedId: null,
      failed: false,
      pending: false,
    }),
  ).toBe("normal");
  expect(
    confirmationView({
      pane: { ...piPane, agentStatus: "blocked" },
      interaction: null,
      dismissedId: null,
      failed: false,
      pending: false,
    }),
  ).toBe("terminal");
});

test("a blocked Pi pane with a question card keeps the conversation", () => {
  const blocked = { ...pane, agent: "pi" as const, chat: true, agentStatus: "blocked" as const };
  const base = { pane: blocked, interaction: null, dismissedId: null, failed: false };
  expect(confirmationView({ ...base, pending: true })).toBe("normal");
  expect(confirmationView({ ...base, pending: false })).toBe("terminal");
});

test("a question card survives a failed output read", () => {
  const blocked = { ...pane, agent: "pi" as const, chat: true, agentStatus: "blocked" as const };
  const base = { pane: blocked, interaction: null, dismissedId: null };
  // /output が失敗しても、会話から読めた質問カードを端末表示で隠さない。
  expect(confirmationView({ ...base, failed: true, pending: true })).toBe("normal");
  expect(confirmationView({ ...base, failed: true, pending: false })).toBe("terminal");
  // 信頼確認と terminal の interaction は、質問カードより先に判定する。
  expect(
    confirmationView({
      ...base,
      failed: true,
      pending: true,
      interaction: { kind: "terminal" },
    }),
  ).toBe("terminal");
});

test("agents without a known trust prompt keep their existing view behavior", () => {
  for (const agent of ["opencode", null] as const) {
    expect(
      confirmationView({ ...state, pane: { ...pane, agent }, interaction: { kind: "terminal" } }),
    ).toBe("normal");
  }
});

test("Claude leaves the conversation only for its trust prompt", () => {
  const claudePane = { ...pane, agent: "claude", chat: false, agentStatus: "blocked" as const };
  const claude = { ...interaction, agent: "claude" as const };
  const base = { pane: claudePane, dismissedId: null, failed: false, pending: false };
  expect(confirmationView({ ...base, interaction: claude })).toBe("confirm");
  expect(confirmationView({ ...base, interaction: { kind: "terminal" } })).toBe("terminal");
  // 会話が始まった後は、起動時に読んだ信頼確認や terminal が残っていても会話を出す。
  for (const stale of [claude, { kind: "terminal" as const }]) {
    for (const failed of [false, true]) {
      expect(
        confirmationView({
          ...base,
          pane: { ...claudePane, chat: true },
          failed,
          interaction: stale,
        }),
      ).toBe("normal");
    }
  }
  // 質問と承認の待ちは、これまでどおり会話のカードと「応答待ち」の案内で扱う。
  for (const chat of [false, true]) {
    for (const failed of [false, true]) {
      expect(
        confirmationView({ ...base, pane: { ...claudePane, chat }, failed, interaction: null }),
      ).toBe("normal");
    }
  }
});

test("an Antigravity question card keeps the conversation in any Herdr status", () => {
  const base = { interaction: null, dismissedId: null, failed: false };
  for (const agentStatus of ["done", "idle", "working", "blocked"] as const) {
    const agyPane = { ...pane, agent: "agy", chat: true, agentStatus };
    expect(confirmationView({ ...base, pane: agyPane, pending: true })).toBe("normal");
  }
  // カードが無ければ、これまでどおり blocked の間だけ端末へ倒す。
  const blocked = { ...pane, agent: "agy", chat: true, agentStatus: "blocked" as const };
  expect(confirmationView({ ...base, pane: blocked, pending: false })).toBe("terminal");
  // 「端末出力を見る」で端末出力を読むと、ダイアログは terminal と返る。それでもカードがある
  // 間は normal のまま。terminal にすると、会話に戻る導線まで消える。
  for (const failed of [false, true]) {
    expect(
      confirmationView({
        ...base,
        failed,
        pane: blocked,
        pending: true,
        interaction: { kind: "terminal" },
      }),
    ).toBe("normal");
  }
  // カードが無ければ、ダイアログが画面にある間は端末のまま（入力欄を閉じる）。
  expect(
    confirmationView({ ...base, pane: blocked, pending: false, interaction: { kind: "terminal" } }),
  ).toBe("terminal");
});

test("Antigravity shows the confirmation while its blocked trust prompt is on screen", () => {
  const agyPane = { ...pane, agent: "agy", chat: false, agentStatus: "blocked" as const };
  const agy: PaneInteraction = { ...interaction, agent: "agy" };
  const base = {
    pane: agyPane,
    interaction: agy,
    dismissedId: null,
    failed: false,
    pending: false,
  };
  expect(confirmationView(base)).toBe("confirm");
  expect(confirmationView({ ...base, interaction: null })).toBe("terminal");
  expect(
    confirmationView({ ...base, interaction: null, pane: { ...agyPane, agentStatus: "idle" } }),
  ).toBe("normal");
});

test("an approval prompt is answered on the card, not in the terminal", () => {
  const agyPane = { agent: "agy" as const, chat: true, agentStatus: "blocked" as const };
  const permission: PaneInteraction = {
    kind: "permission",
    id: "permission-1",
    agent: "agy",
    command: "/opt/demo/bin/gh-demo.sh pr.create",
    reason: null,
    submitted: false,
  };
  const base = {
    pane: agyPane,
    interaction: permission,
    dismissedId: null,
    failed: false,
    pending: false,
  };
  expect(confirmationView(base)).toBe("permission");
  // 送信中に楽観的に戻さない。画面が消えるまで同じカードを出す。
  expect(confirmationView({ ...base, interaction: { ...permission, submitted: true } })).toBe(
    "permission",
  );
  expect(confirmationView({ ...base, dismissedId: "permission-1" })).toBe("terminal");
  expect(confirmationView({ ...base, dismissedId: "older" })).toBe("permission");
  expect(confirmationView({ ...base, failed: true })).toBe("terminal");
  // 画面が読めない承認は interaction にならない。agy は blocked のまま端末へ倒す。
  expect(confirmationView({ ...base, interaction: null })).toBe("terminal");
});

test("a Codex approval is answered on the card, and a stale agent's prompt is not", () => {
  const codexPane = { agent: "codex" as const, chat: true, agentStatus: "blocked" as const };
  const permission: PaneInteraction = {
    kind: "permission",
    id: "permission-2",
    agent: "codex",
    command: "bun run e2e:serve",
    reason: "E2E の画面を確認します。",
    submitted: false,
  };
  const base = {
    pane: codexPane,
    interaction: permission,
    dismissedId: null,
    failed: false,
    pending: false,
  };
  expect(confirmationView(base)).toBe("permission");
  expect(confirmationView({ ...base, dismissedId: "permission-2" })).toBe("terminal");
  // ペインが別のエージェントへ変わっていたら、記録の残った承認を送らない。
  expect(confirmationView({ ...base, pane: { ...codexPane, agent: "agy" } })).toBe("terminal");
  expect(confirmationView({ ...base, pane: { ...codexPane, agent: "pi" } })).toBe("terminal");
});
