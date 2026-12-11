import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScenario } from "./fixtures/scenario";
import { startFakeOpencode } from "./fake-opencode";
import { createAgy } from "./fake-herdr/agy";
import { createAgyPermission } from "./fake-herdr/agy-permission";
import { createClaude } from "./fake-herdr/claude";
import { createCodexLive } from "./fake-herdr/codex-live";
import { createCodexPermission } from "./fake-herdr/codex-permission";
import { createContext } from "./fake-herdr/context";
import { createHandle } from "./fake-herdr/handle";
import { createLayout } from "./fake-herdr/layout";
import { createPi } from "./fake-herdr/pi";
import { createWorkspaces } from "./fake-herdr/workspaces";

export type FakeHerdr = {
  socketPath: string;
  root: string;
  // OpenCode Go の利用枠の取得先と、架空の opencode.db。BFF へ渡す前に e2e/serve.ts が確かめる。
  opencodeUsage: { url: string; dbPath: string };
  close: () => Promise<void>;
};

const MAX_MESSAGE_CHARS = 1024 * 1024;

// 実 Herdr のソケットに触れず、E2E で使う架空の状態だけを返す。プロトコルは BFF が
// 実際に使う範囲に絞り、本番コードのソケット経路をそのまま通す。
export async function startFakeHerdr(): Promise<FakeHerdr> {
  const root = await mkdtemp(join(tmpdir(), "hwc-e2e-"));
  const socketPath = join(root, "herdr.sock");
  const scenario = await createScenario(root);
  // サービスは状態の入れ物（ctx）より先に起きる。答えが届いたときの戻し先は、作ったあとで結ぶ。
  let opencodeAnswered: (sessionId: string) => void = () => {};
  const opencode = await startFakeOpencode(root, {
    answered: (sessionId) => opencodeAnswered(sessionId),
  });
  const ctx = createContext({ root, scenario });
  const workspaces = createWorkspaces(ctx);
  // 実 OpenCode は、質問に答えが届くとターンを続ける。架空はすぐ待機に戻す。
  opencodeAnswered = (sessionId) => {
    const pane = ctx.snapshot.panes?.find((item) => item.agent_session?.value === sessionId);
    if (pane !== undefined) workspaces.setAgentStatus(pane.pane_id, "idle");
  };
  const pi = createPi(ctx, workspaces.setAgentStatus);
  const claude = createClaude(ctx, workspaces.setAgentStatus);
  const agy = createAgy(ctx, workspaces.setAgentStatus);
  const agyPermission = createAgyPermission(ctx, workspaces.setAgentStatus);
  const codexLive = createCodexLive(ctx, workspaces.setAgentStatus);
  const codexPermission = createCodexPermission(ctx, workspaces.setAgentStatus);
  const paneLayouts = createLayout(ctx);
  const handle = createHandle(
    ctx,
    pi,
    workspaces,
    paneLayouts,
    claude,
    agy,
    agyPermission,
    codexLive,
    codexPermission,
  );
  const { sockets, subscribers, listeners, timers } = ctx;

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    socket.on("error", () => {});
    socket.on("close", () => {
      sockets.delete(socket);
      subscribers.delete(socket);
    });

    let buffer = "";
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      let end = buffer.indexOf("\n");
      while (end >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        end = buffer.indexOf("\n");
        if (line.trim()) void handle(socket, line);
      }
      if (buffer.length > MAX_MESSAGE_CHARS) {
        buffer = "";
        socket.destroy();
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(socketPath, () => resolve());
  });

  for (const [paneId, job] of ctx.foreground) {
    if (job.listen) await ctx.startListener(paneId);
  }

  return {
    socketPath,
    root,
    opencodeUsage: opencode.usage,
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const listener of listeners.values()) listener.child.kill("SIGINT");
      listeners.clear();
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      opencode.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
