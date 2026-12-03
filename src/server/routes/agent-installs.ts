import type { AppContext, PlainContext } from "./context";

export function createAgentInstallsHandlers(ctx: AppContext) {
  return {
    get: (c: PlainContext) => {
      // CLI は後から入る。作成ダイアログと設定画面が開くたびに読み、共有キャッシュに残さない。
      c.header("cache-control", "no-store");
      return c.json({ installs: ctx.agentInstalls() });
    },
  };
}
