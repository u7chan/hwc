import type { HerdrPane, HerdrTab } from "../../src/server/herdr/contract";
import type { FakeContext } from "./context";

export function createLayout(ctx: FakeContext) {
  const { snapshot, outputs, revisions } = ctx;

  const createTab = (workspaceId: string): { tab: HerdrTab; rootPane: HerdrPane } | null => {
    const workspace = (snapshot.workspaces ?? []).find((item) => item.workspace_id === workspaceId);
    if (workspace === undefined) return null;
    const tabs = (snapshot.tabs ?? []).filter((tab) => tab.workspace_id === workspaceId);
    const nextTab =
      Math.max(
        0,
        ...tabs.map((tab) => Number(tab.tab_id.split(":").at(-1)?.replace("t", "") ?? 0)),
      ) + 1;
    const panes = (snapshot.panes ?? []).filter((pane) => pane.workspace_id === workspaceId);
    const nextPane =
      Math.max(
        0,
        ...panes.map((pane) => Number(pane.pane_id.split(":").at(-1)?.replace("p", "") ?? 0)),
      ) + 1;
    const cwd = workspace.worktree?.checkout_path ?? panes[0]?.cwd ?? null;
    const tab: HerdrTab = {
      tab_id: `${workspaceId}:t${nextTab}`,
      workspace_id: workspaceId,
      label: String(nextTab),
      agent_status: "unknown",
      focused: false,
    };
    const rootPane: HerdrPane = {
      pane_id: `${workspaceId}:p${nextPane}`,
      workspace_id: workspaceId,
      tab_id: tab.tab_id,
      cwd,
      label: null,
      agent_status: "unknown",
      focused: false,
      agent_session: null,
    };
    snapshot.tabs = [...(snapshot.tabs ?? []), tab];
    snapshot.panes = [...(snapshot.panes ?? []), rootPane];
    outputs.set(rootPane.pane_id, "");
    revisions.set(rootPane.pane_id, 0);
    return { tab, rootPane };
  };

  return { createTab };
}

export type Layout = ReturnType<typeof createLayout>;
