import type { PaneRead } from "../../server/herdr/contract";
import type { HandoffResult, HandoffSkip } from "../../shared/handoff";
import { type FolderTrustInteraction, type PaneInteraction } from "../../shared/confirmation";
import { isAgentEffort, supportsFolderTrust, supportsPermission } from "../../shared/agents";
import type { ENDPOINT_NOTICES } from "../failure-text";
import { asRecord, toCreationFailure, toId, toKnownError } from "../api";

export type OutputRead = PaneRead & { interaction: PaneInteraction | null };

export function toPaneRead(value: unknown, paneId: string): OutputRead | null {
  if (typeof value !== "object" || value === null) return null;
  const read = value as Partial<OutputRead>;
  if (read.paneId !== paneId) return null;
  if (typeof read.text !== "string") return null;
  if (typeof read.truncated !== "boolean") return null;
  if (typeof read.revision !== "number") return null;
  return {
    paneId,
    text: read.text,
    truncated: read.truncated,
    revision: read.revision,
    interaction: toPaneInteraction(read.interaction),
  };
}

export function toPaneInteraction(value: unknown): PaneInteraction | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object") return { kind: "terminal" };
  const kind = (value as { kind?: unknown }).kind;
  if (kind === "permission") {
    const permission = value as {
      id?: unknown;
      agent?: unknown;
      command?: unknown;
      reason?: unknown;
      submitted?: unknown;
    };
    // 知らないエージェントと、読めなかった理由は端末へ倒す。
    if (
      supportsPermission(permission.agent) &&
      typeof permission.id === "string" &&
      permission.id !== "" &&
      typeof permission.command === "string" &&
      permission.command !== "" &&
      (permission.reason === null || typeof permission.reason === "string") &&
      typeof permission.submitted === "boolean"
    ) {
      return {
        kind: "permission",
        id: permission.id,
        agent: permission.agent,
        command: permission.command,
        reason: permission.reason,
        submitted: permission.submitted,
      };
    }
    return { kind: "terminal" };
  }
  const interaction = value as Partial<FolderTrustInteraction>;
  if (
    interaction.kind === "folder-trust" &&
    supportsFolderTrust(interaction.agent) &&
    typeof interaction.id === "string" &&
    interaction.id !== "" &&
    typeof interaction.directory === "string" &&
    interaction.directory !== "" &&
    typeof interaction.submitted === "boolean"
  ) {
    return {
      kind: interaction.kind,
      id: interaction.id,
      agent: interaction.agent,
      directory: interaction.directory,
      submitted: interaction.submitted,
    };
  }
  return { kind: "terminal" };
}

// 会話にモデルが載るまでの表示に使う。値が無い場合と失敗は同じ null に畳む
// （表示だけの補い。docs/adr/agent-launch.md）。
export type ModelInfo = { model: string; effort: string | null; autoReview: boolean };

export function toModelInfo(value: unknown): ModelInfo | null {
  if (typeof value !== "object" || value === null) return null;
  const { model, effort, autoReview } = value as {
    model?: unknown;
    effort?: unknown;
    autoReview?: unknown;
  };
  if (typeof model !== "string" || model.trim() === "" || /\p{Cc}/u.test(model)) return null;
  const auto = autoReview === true;
  if (effort === null || effort === undefined) return { model, effort: null, autoReview: auto };
  if (!isAgentEffort(effort)) return null;
  return { model, effort, autoReview: auto };
}

// 接続先を指定した起動を BFF が断った理由。
export type EndpointLaunchFailure = keyof typeof ENDPOINT_NOTICES;

const ENDPOINT_FAILURES: readonly EndpointLaunchFailure[] = [
  "endpoint_not_found",
  "endpoint_key_unavailable",
  "endpoint_model_unavailable",
];

export type StartAgentFailure =
  | EndpointLaunchFailure
  | "agent_start_failed"
  | "model_not_allowed"
  | "pane_busy"
  | "pane_not_shell"
  | "pane_not_found"
  | "invalid_request"
  | "prompt_unavailable"
  | "prompt_too_long"
  | "timeout"
  | "failed";

const START_FAILURES: readonly StartAgentFailure[] = [
  "agent_start_failed",
  "model_not_allowed",
  "pane_busy",
  "pane_not_shell",
  "pane_not_found",
  "invalid_request",
  "prompt_unavailable",
  "prompt_too_long",
  ...ENDPOINT_FAILURES,
];

export function toStartError(value: unknown): StartAgentFailure {
  return toKnownError(value, START_FAILURES);
}

// 起動は成功した。引継ぎの結果が読めないときは、送ったか分からないものとして扱う。
export function toHandoffResult(value: unknown): HandoffResult {
  const handoff = asRecord(asRecord(value)?.handoff);
  if (handoff?.result === "sent") return { result: "sent" };
  if (handoff?.result === "skipped" && typeof handoff.reason === "string") {
    return { result: "skipped", reason: handoff.reason as HandoffSkip };
  }
  return { result: "unknown" };
}

export type CreatePaneFailure =
  | EndpointLaunchFailure
  | "agent_start_failed"
  | "model_not_allowed"
  | "pane_rename_failed"
  | "pane_not_found"
  | "invalid_request"
  | "timeout"
  | "failed";

// 作成の目的は新しいペイン。応答に ID が無いと開けないので、形が違えば失敗にする。
export function toCreatedPane(value: unknown): string | null {
  return toId(asRecord(value)?.paneId);
}

const CREATE_FAILURES: readonly CreatePaneFailure[] = [
  ...ENDPOINT_FAILURES,
  "agent_start_failed",
  "model_not_allowed",
  "pane_rename_failed",
  "pane_not_found",
  "invalid_request",
];

// タブ作成の後に失敗した場合は paneId が付く。ペインが既にあるかをこの値で分ける。
export function toCreateError(value: unknown): { error: CreatePaneFailure; paneId: string | null } {
  const { error, paneId } = toCreationFailure(value, CREATE_FAILURES);
  return { error, paneId };
}

export type CreateSpaceFailure =
  | "pane_rename_failed"
  | "pane_not_found"
  | "no_checkout"
  | "not_found"
  | "invalid_request"
  | "herdr_unavailable"
  | "timeout"
  | "failed";

const SPACE_FAILURES: readonly CreateSpaceFailure[] = [
  "pane_rename_failed",
  "pane_not_found",
  "no_checkout",
  "not_found",
  "invalid_request",
  "herdr_unavailable",
];

export function toSpaceError(value: unknown) {
  return toCreationFailure(value, SPACE_FAILURES);
}
