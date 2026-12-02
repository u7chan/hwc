import type { AppState, WorkspaceState } from "../server/herdr/state";
import type { ActiveGroup } from "./scope";
import { orderUnits } from "./order";
import { groupWorkspaces } from "./select";

// 並べ替えの保存結果。版は書き込み後の状態を BFF が確かめられたときだけ数値になる。
export type ReorderOutcome = { ok: false } | { ok: true; version: number | null };

// 確定した並べ替え。サーバーの並びではなく操作の中身だけを持ち、描画のたびに最新の
// スナップショットへ当てる。
export type ReorderIntent = {
  // 動かすワークスペース。「すべて」では束の全 id を Herdr の順で持つ。
  moved: readonly string[];
  // この id の前へ動かす。null は末尾。
  before: string | null;
  // 確定した時点の SSE 接続。接続が切れたら意図を捨てる。
  epoch: number;
  // 確定した時点で、この接続のスナップショットを描いていたか。false なら版を照合しない。
  matchable: boolean;
  // 応答の版。この版以上を描いたら意図を外す。null は応答待ち。
  confirmAt: number | null;
};

// いま描いているスナップショットについて、版の照合に要るもの。
export type StreamView = {
  epoch: number;
  // 描いているスナップショットが、いまの接続で届いたものか。
  current: boolean;
  version: number;
};

export function newIntent(
  moved: readonly string[],
  before: string | null,
  stream: StreamView,
): ReorderIntent {
  return { moved, before, epoch: stream.epoch, matchable: stream.current, confirmAt: null };
}

// 応答を受けた後の意図。版で照合できなければ、その場で外す（null）。
export function afterResponse(
  intent: ReorderIntent,
  outcome: ReorderOutcome,
): ReorderIntent | null {
  if (!outcome.ok || outcome.version === null || !intent.matchable) return null;
  return { ...intent, confirmAt: outcome.version };
}

// 意図を外してよいか。切れた接続の意図と、応答の版まで描き終えた意図は外す。
export function isSettled(intent: ReorderIntent, stream: StreamView): boolean {
  if (intent.epoch !== stream.epoch) return true;
  return intent.confirmAt !== null && stream.current && stream.version >= intent.confirmAt;
}

// Herdr の workspace.move_block と同じく、残っている moved をその順のまま before の前
// （null は末尾）へ入れる。動かすものが無い・before が無いときは当てられない（null）。
export function moveIds(
  ids: readonly string[],
  moved: readonly string[],
  before: string | null,
): string[] | null {
  const present = new Set(ids);
  const block = moved.filter((id) => present.has(id));
  if (block.length === 0) return null;
  const rest = ids.filter((id) => !block.includes(id));
  const at = before === null ? rest.length : rest.indexOf(before);
  if (at < 0) return null;
  return [...rest.slice(0, at), ...block, ...rest.slice(at)];
}

// 「すべて」に意図を当てたワークスペース順。動かすのは、確定時の id を含むいまの束の全員。
// 確定後に束へ加わったスペースを残すと、その位置に束が描かれる。動かす束と落とし先が
// 同じ束に入ったら、前後を決められないので当てない。
export function intendedWorkspaces(
  state: AppState,
  intent: ReorderIntent,
): WorkspaceState[] | null {
  const units = orderUnits(groupWorkspaces(state.workspaces), state.workspaces);
  const moving = units.filter((unit) => unit.ids.some((id) => intent.moved.includes(id)));
  const block = new Set(moving.flatMap((unit) => unit.ids));
  if (intent.before !== null && block.has(intent.before)) return null;

  const ids = state.workspaces.map((workspace) => workspace.id);
  // 束は先に現れたメンバーの位置に描かれる。落とし先の束のいまの先頭の前へ入れる。
  const target = units.find((unit) => intent.before !== null && unit.ids.includes(intent.before));
  const anchor = target === undefined ? intent.before : ids.find((id) => target.ids.includes(id));
  const order = moveIds(
    ids,
    ids.filter((id) => block.has(id)),
    anchor ?? null,
  );
  if (order === null) return null;
  const byId = new Map(state.workspaces.map((workspace) => [workspace.id, workspace]));
  return order.map((id) => byId.get(id) as WorkspaceState);
}

// 「アクティブ」に意図を当てた帯の順。帯が消えたら（エージェントがいなくなった場合も）当てない。
export function intendedGroups(
  groups: readonly ActiveGroup[],
  intent: ReorderIntent,
): readonly ActiveGroup[] | null {
  const order = moveIds(
    groups.map((group) => group.workspace.id),
    intent.moved,
    intent.before,
  );
  if (order === null) return null;
  const byId = new Map(groups.map((group) => [group.workspace.id, group]));
  return order.map((id) => byId.get(id) as ActiveGroup);
}

// 前後どちらにもあるブロックの順が変わったか。意図を外したとき、確定した並びが重ねて
// いた並びと同じなら演出しない。消えた・増えたブロックは比べない。
export function orderShifted(before: readonly string[], after: readonly string[]): boolean {
  const kept = new Set(after);
  const common = new Set(before.filter((key) => kept.has(key)));
  const from = before.filter((key) => common.has(key));
  const to = after.filter((key) => common.has(key));
  return from.some((key, at) => to[at] !== key);
}
