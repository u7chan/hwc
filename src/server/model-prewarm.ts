import { isAbsolute } from "node:path";
import type { AgentModelsClient } from "./agent-models";
import type { AppState, StateStore } from "./herdr/state";

export function workspaceDirectories(state: Pick<AppState, "workspaces">): string[] {
  return state.workspaces
    .map((workspace) => workspace.path ?? workspace.worktree?.checkoutPath ?? null)
    .filter((path): path is string => path !== null && isAbsolute(path));
}

// 起動を待たせず、候補の読みと Claude のラベルを温める。作成ダイアログを開く前に最初の
// 取得を済ませる狙いで、状態が変わるたびには読まない（新しい worktree は初回の取得を待つ）。
// 設定画面（ホーム）を先に読み、CLI の同時起動を増やさないよう、ワークスペースは続けて読む。
export async function prewarmCandidates(options: {
  models: Pick<AgentModelsClient, "prewarm">;
  store: Pick<StateStore, "get" | "onChange">;
  home: string;
  warmLabels?: () => Promise<unknown>;
}): Promise<void> {
  const { models, store } = options;
  const labels = options.warmLabels?.().catch(() => {});
  await models.prewarm?.([options.home]);
  const state =
    store.get() ??
    (await new Promise<AppState>((resolve) => {
      const stop = store.onChange((next) => {
        stop();
        resolve(next);
      });
    }));
  await models.prewarm?.(workspaceDirectories(state));
  await labels;
}
