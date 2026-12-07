import { expect, test } from "bun:test";
import {
  toCreateError,
  toCreatedPane,
  toHandoffResult,
  toModelInfo,
  toPaneInteraction,
  toPaneRead,
  toSpaceError,
  toStartError,
} from "./panes-decode";

test("the model info keeps only a model and a valid effort", () => {
  expect(toModelInfo({ model: "beam", effort: "high" })).toEqual({
    model: "beam",
    effort: "high",
    autoReview: false,
  });
  expect(toModelInfo({ model: "beam" })).toEqual({
    model: "beam",
    effort: null,
    autoReview: false,
  });
  expect(toModelInfo({ model: "beam", effort: null })).toEqual({
    model: "beam",
    effort: null,
    autoReview: false,
  });
  expect(toModelInfo({ model: "beam", effort: "high", autoReview: true })).toEqual({
    model: "beam",
    effort: "high",
    autoReview: true,
  });
  for (const body of [
    null,
    {},
    { model: "" },
    { model: 1 },
    { model: "beam", effort: 3 },
    { model: "beam", effort: "high\nexit" },
  ]) {
    expect(toModelInfo(body)).toBeNull();
  }
});

test("an output body is accepted only for the pane that was requested", () => {
  const body = { paneId: "w1:p2", text: "hi", truncated: false, revision: 3, interaction: null };

  expect(toPaneRead(body, "w1:p2")).toEqual(body);
  expect(toPaneRead(body, "w1:p3")).toBeNull();
  expect(toPaneRead({ ...body, revision: "3" }, "w1:p2")).toBeNull();
  expect(toPaneRead({ ...body, truncated: null }, "w1:p2")).toBeNull();
  expect(toPaneRead({ ...body, text: 1 }, "w1:p2")).toBeNull();
});

test("empty output is still valid output", () => {
  expect(toPaneRead({ paneId: "p", text: "", truncated: true, revision: 0 }, "p")).toEqual({
    paneId: "p",
    text: "",
    truncated: true,
    revision: 0,
    interaction: null,
  });
});

test("confirmation snapshots validate their identity, scope and submitted state", () => {
  const confirmation = {
    kind: "folder-trust" as const,
    id: "prompt-1",
    agent: "codex" as const,
    directory: "/workspace/demo",
    submitted: false,
  };
  expect(toPaneInteraction(confirmation)).toEqual(confirmation);
  for (const agent of ["pi", "agy", "claude"] as const) {
    expect(toPaneInteraction({ ...confirmation, agent })).toEqual({ ...confirmation, agent });
  }
  expect(toPaneInteraction(null)).toBeNull();
  for (const value of [
    { kind: "unknown" },
    { ...confirmation, agent: "opencode" },
    { ...confirmation, id: null },
    { ...confirmation, submitted: "false" },
  ]) {
    expect(toPaneInteraction(value)).toEqual({ kind: "terminal" });
  }
});

test("an approval snapshot keeps only the supported agents with a command and id", () => {
  const permission = {
    kind: "permission" as const,
    id: "permission-1",
    agent: "agy" as const,
    command: "/opt/demo/bin/gh-demo.sh pr.create",
    reason: null,
    submitted: false,
  };
  expect(toPaneInteraction(permission)).toEqual(permission);
  const codex = {
    ...permission,
    agent: "codex" as const,
    reason: "E2E の画面を確認します。",
  };
  expect(toPaneInteraction(codex)).toEqual(codex);
  for (const value of [
    { ...permission, agent: "pi" },
    { ...permission, id: "" },
    { ...permission, command: "" },
    { ...permission, reason: 42 },
    { ...permission, submitted: null },
  ]) {
    expect(toPaneInteraction(value)).toEqual({ kind: "terminal" });
  }
});

test("the created pane id is read from the response", () => {
  expect(toCreatedPane({ paneId: "w1:p2" })).toBe("w1:p2");
  expect(toCreatedPane({ paneId: "" })).toBeNull();
  expect(toCreatedPane({ paneId: 2 })).toBeNull();
  expect(toCreatedPane(null)).toBeNull();
});

test("a create error keeps the pane id only when the tab was already created", () => {
  expect(toCreateError({ error: "agent_start_failed", paneId: "w1:p3" })).toEqual({
    error: "agent_start_failed",
    paneId: "w1:p3",
  });
  expect(toCreateError({ error: "pane_not_found" })).toEqual({
    error: "pane_not_found",
    paneId: null,
  });
  expect(toCreateError({ error: "pane_rename_failed", paneId: "w1:p3" })).toEqual({
    error: "pane_rename_failed",
    paneId: "w1:p3",
  });
  expect(toCreateError({ error: "something_else" })).toEqual({ error: "failed", paneId: null });
  expect(toCreateError(null)).toEqual({ error: "failed", paneId: null });
  // コードが文字列でなくても、id は読める。既知かどうかと id の有無は別の判断。
  expect(toCreateError({ error: 3, paneId: "w1:p3" })).toEqual({
    error: "failed",
    paneId: "w1:p3",
  });
  // ペインの作成では、応答に workspaceId が混ざっていても返さない。
  expect(
    toCreateError({ error: "pane_rename_failed", workspaceId: "w1", paneId: "w1:p3" }),
  ).toEqual({
    error: "pane_rename_failed",
    paneId: "w1:p3",
  });
});

test("a start error keeps only the codes the BFF can return", () => {
  expect(toStartError({ error: "pane_busy" })).toBe("pane_busy");
  expect(toStartError({ error: "agent_start_failed" })).toBe("agent_start_failed");
  // 起動の失敗と作成の失敗で、通す一覧は違う。
  expect(toStartError({ error: "pane_rename_failed" })).toBe("failed");
  expect(toStartError({ error: 3 })).toBe("failed");
  expect(toStartError(null)).toBe("failed");
});

test("a space error keeps the ids only when the space already exists", () => {
  expect(toSpaceError({ error: "pane_rename_failed", workspaceId: "w3", paneId: "w3:p1" })).toEqual(
    { error: "pane_rename_failed", workspaceId: "w3", paneId: "w3:p1" },
  );
  expect(toSpaceError({ error: "not_found" })).toEqual({
    error: "not_found",
    workspaceId: null,
    paneId: null,
  });
  expect(toSpaceError({ error: "worktree_create_failed" })).toEqual({
    error: "failed",
    workspaceId: null,
    paneId: null,
  });
  expect(toSpaceError(null)).toEqual({ error: "failed", workspaceId: null, paneId: null });
});

test("the handoff outcome tells sent, skipped and unknown apart", () => {
  expect(toHandoffResult({ ok: true, handoff: { result: "sent" } })).toEqual({ result: "sent" });
  expect(toHandoffResult({ ok: true, handoff: { result: "skipped", reason: "rejected" } })).toEqual(
    { result: "skipped", reason: "rejected" },
  );
  expect(toHandoffResult({ ok: true, handoff: { result: "unknown" } })).toEqual({
    result: "unknown",
  });
});

test("an unreadable handoff outcome is treated as unknown, never as not sent", () => {
  expect(toHandoffResult({ ok: true })).toEqual({ result: "unknown" });
  expect(toHandoffResult({ ok: true, handoff: { result: "skipped" } })).toEqual({
    result: "unknown",
  });
  expect(toHandoffResult(null)).toEqual({ result: "unknown" });
});
