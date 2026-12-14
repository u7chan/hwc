import type { PaneState } from "../server/herdr/state";
import type { AgentKind, AgentModel } from "../shared/agents";
import { reportsSessionOnStart } from "../shared/agents";
import type { StartAgentFailure } from "./requests/panes-decode";
import { ENDPOINT_NOTICES, INVALID_REQUEST_NOTICE, PANE_NOT_FOUND_NOTICE } from "./failure-text";

// hwc が起動を頼んだペイン。ダイアログで選んだ内容だけを持ち、起動したかどうかの正は
// スナップショット（pane.agent / pane.chat）に置く。at は要求が終わった時刻で、
// waiting の間は使わない。
export type PaneLaunch = {
  paneId: string;
  at: number;
  agent: AgentKind;
  model: AgentModel | null;
  effort: string | null;
  // Codex の承認を自動レビューに任せたか。起動の指定としてのみ持ち、正は CLI の設定。
  autoReview: boolean;
  // 起動に使うシステムプロンプトの指定。起動の指定としてのみ持ち、正は BFF の一覧。
  promptId: string | null;
  // Claude を向ける接続先の id。指定なしは null。
  endpoint: string | null;
  // waiting: 新しいペインがスナップショットに現れるのを待っている。started / failed: 応答済み。
  request: "waiting" | "started" | "failed";
  waitForShell: boolean;
  handoffFrom: string | null;
  error: StartAgentFailure | null;
};

export type LaunchPhase = "launching" | "ready" | "failed" | "unknown";

// ダイアログが作った起動の指定。要求そのものは App が、ペインがスナップショットに
// 現れてから出す。
export type LaunchIntent = {
  agent: AgentKind;
  model: AgentModel | null;
  effort: string | null;
  autoReview: boolean;
  promptId: string | null;
  endpoint: string | null;
  waitForShell: boolean;
  // 起動の後に引継ぎ文を送る元のペイン。送るのは BFF で、再試行しても同じ元から送る。
  handoffFrom: string | null;
};

export type PaneLaunchView = {
  phase: LaunchPhase;
  agent: AgentKind;
  model: AgentModel | null;
  effort: string | null;
  error: StartAgentFailure | null;
};

// 出力のポーリングは 2 秒なので、起動応答の直後は起動前の画面（シェルのプロンプトと
// 起動コマンド）のことがある。次の読み取りに 1 秒の余裕を足して起動待ちにする。
export const STARTING_SETTLE_MS = 3_000;

// 起動応答の後、エージェントも会話も現れないまま待ち続けない。過ぎたら「確認できない」へ移し、
// 再試行するかシェルとして使うかを選ばせる。
export const STARTING_LIMIT_MS = 10_000;

// エージェントが端末を持ったか。会話 ID の報告が遅いエージェントは、会話が読めなくても
// 起動済みとして扱う（reportsSessionOnStart）。
export function agentStarted(pane: PaneState): boolean {
  return pane.agent !== null && (!reportsSessionOnStart(pane.agent) || pane.chat);
}

export function launchPhase(
  launch: PaneLaunch | null,
  pane: PaneState,
  now: number,
): LaunchPhase | null {
  if (launch === null || launch.paneId !== pane.id) return null;
  if (launch.request === "waiting") return "launching";
  const elapsed = now - launch.at;
  // 起動要求の結果よりスナップショットを優先する。timeout の後に実は起動していた、
  // 別の経路で起動済みだった、を拾う。
  if (agentStarted(pane)) {
    // 応答の時点でエージェントは検出済みでも、hwc が読んでいる画面は起動前のことがある。
    // 本文と入力の形が入れ替わるまで待つ。
    if (launch.request === "started" && elapsed < STARTING_SETTLE_MS) return "launching";
    return "ready";
  }
  // 起動していないことが分かっている。エージェントが検出されている場合だけ、
  // 会話が読めるまでの猶予を置く。
  if (launch.request === "failed") {
    if (pane.agent === null) return "failed";
    return elapsed < STARTING_LIMIT_MS ? "launching" : "unknown";
  }
  // エージェントが検出されない端末は、まだ Herdr がエージェントへ渡していない。
  // hwc からの文字はシェルに届くので、検出されるまでは開かない。
  return elapsed < STARTING_LIMIT_MS ? "launching" : "unknown";
}

// ペインの起動待ちの行に出す。
export function launchFailureMessage(error: StartAgentFailure | null): string {
  switch (error) {
    case "pane_busy":
      return "コマンドが動いています。停止してからもう一度お試しください。";
    case "pane_not_shell":
      return "このペインではすでにエージェントが動いています。";
    case "pane_not_found":
      return PANE_NOT_FOUND_NOTICE;
    case "model_not_allowed":
      return "選んだモデルは一覧から外されています。設定で許可するか、別のモデルを選んでください。";
    case "invalid_request":
      return INVALID_REQUEST_NOTICE;
    case "endpoint_not_found":
    case "endpoint_key_unavailable":
    case "endpoint_model_unavailable":
      return ENDPOINT_NOTICES[error];
    case "timeout":
      return "起動できたか確認できませんでした。ペインの状態を見てから、必要ならもう一度お試しください。";
    case "agent_start_failed":
      return "エージェントを起動できませんでした。ペインはシェルのまま残っています。";
    case "prompt_unavailable":
      return "選んだシステムプロンプトを使えませんでした。設定を確認して、選び直してください。";
    case "prompt_too_long":
      return "選んだシステムプロンプトが長く、Codex の起動引数に収まりませんでした。短くするか、別のものを選んでください。";
    default:
      return "エージェントを起動できませんでした。もう一度お試しください。";
  }
}
