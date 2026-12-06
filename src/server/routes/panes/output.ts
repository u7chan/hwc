import type { AppContext, IdContext } from "../context";
import { parseOutputQuery } from "../panes-request";

export function createOutputHandlers(ctx: AppContext) {
  const { panes, folderTrust, permissionPrompts, paneDialogs, resolvePane, paneFailure } = ctx;

  return {
    output: async (c: IdContext) => {
      const query = parseOutputQuery(new URL(c.req.url).searchParams);
      if (!query.ok) return c.json({ error: query.error }, query.status);

      try {
        const resolved = await resolvePane(c);
        if (!resolved.ok) return resolved.response;
        const { state, paneId, pane } = resolved;
        const paneIds = state.workspaces.flatMap((workspace) =>
          workspace.tabs.flatMap((tab) => tab.panes.map((item) => item.id)),
        );
        folderTrust.retain(paneIds);
        permissionPrompts.retain(paneIds);
        const output = await panes.read({ paneId, ...query.value });
        const interaction = await paneDialogs.interaction(pane);
        return c.json({ ...output, interaction });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
    process: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;

      try {
        return c.json({ process: await panes.process({ paneId }) });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
    clearOutput: async (c: IdContext) => {
      const resolved = await resolvePane(c);
      if (!resolved.ok) return resolved.response;
      const { paneId } = resolved;

      try {
        await panes.clear({ paneId });
        // 状態は変わらない。表示はクライアントが次の read で置き換える。
        return c.json({ ok: true });
      } catch (error) {
        return paneFailure(c, error);
      }
    },
  };
}
