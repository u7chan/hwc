import type { AppContext } from "./context";
import { createPanesDeps } from "./panes/deps";
import { createInputHandlers } from "./panes/input";
import { createLaunchHandlers } from "./panes/launch";
import { createLifecycleHandlers } from "./panes/lifecycle";
import { createOutputHandlers } from "./panes/output";

export function createPanesHandlers(ctx: AppContext) {
  const deps = createPanesDeps(ctx);
  return {
    ...createOutputHandlers(ctx),
    ...createInputHandlers(ctx, deps),
    ...createLifecycleHandlers(ctx, deps),
    ...createLaunchHandlers(ctx, deps),
  };
}
