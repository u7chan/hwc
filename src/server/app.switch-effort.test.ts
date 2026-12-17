import { expect, test } from "bun:test";
import { createFakeStore, createTestApp, emptyChat, pane, state } from "./app.test-helpers";
import type { AgentModelsClient } from "./agent-models";
import type { SessionChatClient } from "./chat/contract";
import type { HerdrAgentSession } from "./herdr/contract";
import type { AppState, PaneState } from "./herdr/state";

const RULE = "─".repeat(100);
const EMPTY = ["", RULE, "", RULE, "/work", "0.0%/1.0M (auto)   (example) model-a • low"].join(
  "\n",
);
const DRAFT = [
  "",
  RULE,
  "my draft",
  RULE,
  "/work",
  "0.0%/1.0M (auto)   (example) model-a • low",
].join("\n");

type Agent = "pi" | "opencode";

type Live = { status: PaneState["agentStatus"]; session: HerdrAgentSession };

function agentPane(agent: Agent | "claude", overrides: Partial<PaneState> = {}): PaneState {
  return { ...pane, agent, agentStatus: "idle", chat: true, ...overrides };
}

function stateWith(target: PaneState): AppState {
  return {
    ...state,
    workspaces: [
      {
        ...state.workspaces[0]!,
        tabs: [{ ...state.workspaces[0]!.tabs[0]!, panes: [target] }],
      },
    ],
  };
}

function fixture(
  options: {
    pane?: PaneState;
    source?: boolean;
    screen?: string;
    withModels?: boolean;
    // 候補を読んでいる間に起きることを差し込む。BFF の状態（store）は触らずに、Herdr の今の
    // 状態（live）だけを変えられる。公開が遅れて、store が古いままのときと同じ。
    whileReadingEfforts?: (world: {
      live: Live;
      store: ReturnType<typeof createFakeStore>;
    }) => void;
    // Herdr に今の状態を聞けない。
    herdrDown?: boolean;
  } = {},
) {
  const target = options.pane ?? agentPane("pi");
  const agent = target.agent === "opencode" ? "opencode" : "pi";
  const store = createFakeStore(stateWith(target));
  if (options.source !== false && target.agent !== null) {
    store.setChatSource(
      target.id,
      target.agent === "pi"
        ? { agent: "pi", path: "/tmp/s.jsonl" }
        : ({ agent: target.agent, sessionId: "ses_1" } as never),
    );
  }

  const calls: string[] = [];
  const live: Live = {
    status: target.agentStatus,
    session:
      target.agent === "pi"
        ? { agent: "pi", source: "herdr:pi", kind: "path", value: "/tmp/s.jsonl" }
        : { agent: "opencode", source: "herdr:opencode", kind: "id", value: "ses_1" },
  };
  let effort = "low";
  const chat: SessionChatClient = {
    snapshot: async () => ({ ...emptyChat }),
    selection: async () => ({ model: { provider: "example", id: "model-a" }, effort }),
    ...(agent === "opencode"
      ? {
          writeEffort: async (_id, model, value) => {
            calls.push(`write:${model.provider}/${model.id}:${value}`);
            effort = value;
          },
        }
      : {}),
  };
  const models: AgentModelsClient = {
    efforts: async (kind, model, directory, read) => {
      calls.push(
        `efforts:${kind}:${model.provider}/${model.id}:${directory}${read?.refresh === true ? ":refresh" : ""}`,
      );
      options.whileReadingEfforts?.({ live, store });
      return ["low", "high", "max"];
    },
  } as AgentModelsClient;

  const { app } = createTestApp({
    store,
    models: options.withModels === false ? undefined : models,
    chat: agent === "pi" ? chat : undefined,
    opencode: agent === "opencode" ? chat : undefined,
    panes: {
      directory: async () => "/work",
      agentState: async () => {
        if (options.herdrDown) throw new Error("herdr down");
        return { status: live.status, session: live.session };
      },
      read: async ({ paneId }) => ({
        paneId,
        text: options.screen ?? EMPTY,
        truncated: false,
        revision: 1,
      }),
      send: async ({ text, submit }) => {
        calls.push(`send:${submit}:${text}`);
        const level = /^\/thinking (\w+)$/.exec(text)?.[1];
        if (level !== undefined) effort = level;
      },
      sendKeys: async ({ keys }) => {
        calls.push(`keys:${keys.join("+")}`);
      },
    },
  });
  const post = (payload: unknown, id = target.id) =>
    app.request(`/api/panes/${id}/switch-effort`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
  const choices = (id = target.id, query = "") =>
    app.request(`/api/panes/${id}/effort-choices${query}`);
  const input = (body: unknown, id = target.id) =>
    app.request(`/api/panes/${id}/input`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return { post, choices, input, store, live, calls };
}

test("an idle pi pane is switched by sending /thinking, with no keys", async () => {
  const { post, calls } = fixture();

  const response = await post({ effort: "high" });

  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ ok: true });
  expect(calls).toEqual(["efforts:pi:example/model-a:/work", "send:true:/thinking high"]);
});

test("effort-choices passes refresh=1 to the candidate read, and only then", async () => {
  const { choices, calls } = fixture();

  await choices();
  await choices(undefined, "?refresh=1");
  await choices(undefined, "?refresh=0");

  expect(calls).toEqual([
    "efforts:pi:example/model-a:/work",
    "efforts:pi:example/model-a:/work:refresh",
    "efforts:pi:example/model-a:/work",
  ]);
});

test("a done pi pane can be switched too", async () => {
  const { post } = fixture({ pane: agentPane("pi", { agentStatus: "done" }) });

  expect((await post({ effort: "high" })).status).toBe(200);
});

test("a pi pane with a draft in the editor is refused and nothing is sent", async () => {
  const { post, calls } = fixture({ screen: DRAFT });

  const response = await post({ effort: "high" });

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "input_not_empty" });
  expect(calls.some((call) => call.startsWith("send:"))).toBe(false);
});

test.each(["working", "blocked", "unknown"] as const)(
  "a %s pi pane is refused and nothing is sent",
  async (agentStatus) => {
    const { post, calls } = fixture({ pane: agentPane("pi", { agentStatus }) });

    const response = await post({ effort: "high" });

    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: "not_idle" });
    expect(calls.some((call) => call.startsWith("send:"))).toBe(false);
  },
);

test("an OpenCode pane is switched through the service and nothing is typed into the pane", async () => {
  const { post, calls } = fixture({ pane: agentPane("opencode") });

  const response = await post({ effort: "max" });

  expect(response.status).toBe(200);
  expect(calls).toEqual(["efforts:opencode:example/model-a:/work", "write:example/model-a:max"]);
});

test.each([
  ["not an object", "text"],
  ["without an effort", {}],
  ["with an effort that could carry a second command", { effort: "high\n/clear" }],
])("a body %s is a bad request and touches nothing", async (_name, payload) => {
  const { post, calls } = fixture();

  expect((await post(payload)).status).toBe(400);
  expect(calls).toEqual([]);
});

test("an effort that is not a candidate is refused before anything is sent", async () => {
  const { post, calls } = fixture();

  const response = await post({ effort: "xhigh" });

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "effort_not_available" });
  expect(calls.some((call) => call.startsWith("send:"))).toBe(false);
});

test("an effort that opens another command is refused as not a candidate, and is never typed", async () => {
  const { post, calls } = fixture();

  const response = await post({ effort: "/quit" });

  expect(response.status).toBe(400);
  expect(calls.some((call) => call.startsWith("send:"))).toBe(false);
});

test("an unknown pane is 404", async () => {
  const { post } = fixture();

  expect((await post({ effort: "high" }, "w9:p9")).status).toBe(404);
});

// Claude はモデルと一緒に切り替える口（switch-model）を持つ。Codex は変更口がピッカーだけ。
test.each(["claude", "codex", "agy"] as const)("a %s pane is not supported", async (agent) => {
  const { post, choices, calls } = fixture({ pane: agentPane(agent as Agent) });

  const response = await post({ effort: "high" });

  expect(response.status).toBe(400);
  expect(await response.json()).toEqual({ error: "not_supported" });
  expect((await choices()).status).toBe(400);
  expect(calls).toEqual([]);
});

test("a pane whose conversation cannot be read is not available", async () => {
  const { post, calls } = fixture({ source: false });

  expect((await post({ effort: "high" })).status).toBe(409);
  expect(calls).toEqual([]);
});

test("effort candidates are unavailable without a model client", async () => {
  const { post } = fixture({ withModels: false });

  expect((await post({ effort: "high" })).status).toBe(409);
});

test("the choices carry the model the session uses and its effort candidates", async () => {
  const { choices } = fixture();

  const response = await choices();

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.json()).toEqual({
    model: { provider: "example", id: "model-a" },
    effort: "low",
    efforts: ["low", "high", "max"],
  });
});

// `/new` のあと、最初の発言までは Herdr が旧セッションの ID を返す。旧セッションを切り替えない。
test("an OpenCode pane right after /new has no session to switch until the next one is reported", async () => {
  const { post, choices, input, store, live, calls } = fixture({ pane: agentPane("opencode") });
  expect((await input({ text: "/new", submit: true })).status).toBe(200);

  expect((await choices()).status).toBe(409);
  const refused = await post({ effort: "high" });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ error: "not_available" });
  expect(calls.some((call) => call.startsWith("write:"))).toBe(false);

  store.setChatSource("w1:p1", { agent: "opencode", sessionId: "ses_2" });
  live.session = { ...live.session, value: "ses_2" };
  expect((await choices()).status).toBe(200);
  expect((await post({ effort: "high" })).status).toBe(200);
  expect(calls).toContain("write:example/model-a:high");
});

// 候補の取得の間に、別の端末から発言されうる。要求の先頭で見た状態を、書く直前まで信じない。
test("an OpenCode pane that started working while the candidates were read is not written", async () => {
  const target = agentPane("opencode");
  const { post, calls } = fixture({
    pane: target,
    whileReadingEfforts: ({ live }) => {
      live.status = "working";
    },
  });

  const response = await post({ effort: "high" });

  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: "not_idle" });
  expect(calls.some((call) => call.startsWith("write:"))).toBe(false);
});

test("a pi pane that started working while the candidates were read is not typed into", async () => {
  const target = agentPane("pi");
  const { post, calls } = fixture({
    pane: target,
    whileReadingEfforts: ({ live }) => {
      live.status = "working";
    },
  });

  expect((await post({ effort: "high" })).status).toBe(409);
  expect(calls.some((call) => call.startsWith("send:"))).toBe(false);
});

test("a pane whose session was replaced while the candidates were read is not written", async () => {
  const { post, calls } = fixture({
    pane: agentPane("opencode"),
    whileReadingEfforts: ({ live }) => {
      live.session = { ...live.session, value: "ses_2" };
    },
  });

  expect((await post({ effort: "high" })).status).toBe(409);
  expect(calls.some((call) => call.startsWith("write:"))).toBe(false);
});

// BFF の状態は、git の読み取りで公開が遅れる。Herdr の今の状態を聞けないまま送らない。
test("nothing is sent or written when Herdr cannot say the current state", async () => {
  for (const agent of ["pi", "opencode"] as const) {
    const { post, calls } = fixture({ pane: agentPane(agent), herdrDown: true });

    const response = await post({ effort: "high" });
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "herdr_unavailable" });
    expect(calls.some((call) => call.startsWith("send:") || call.startsWith("write:"))).toBe(false);
  }
});

// store は idle のまま、Herdr は working に変わった。公開待ちの間の切り替えを止める。
test("a stale idle in the BFF state does not let a working pane be switched", async () => {
  const { post, store, calls } = fixture({
    pane: agentPane("opencode"),
    whileReadingEfforts: ({ live }) => {
      live.status = "working";
    },
  });

  expect((await post({ effort: "high" })).status).toBe(409);
  expect(store.get()?.workspaces[0]?.tabs[0]?.panes[0]?.agentStatus).toBe("idle");
  expect(calls.some((call) => call.startsWith("write:"))).toBe(false);
});
