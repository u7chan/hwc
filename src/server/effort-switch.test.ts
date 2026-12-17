import { describe, expect, test } from "bun:test";
import type { AgentModel } from "../shared/agents";
import type { ChatSelection, SessionChatClient } from "./chat/contract";
import { ChatModelChangedError } from "./chat/errors";
import { createEffortSwitcher } from "./effort-switch";

const RULE = "─".repeat(100);
const FOOTER = ["/work/example", "0.0%/1.0M (auto)      (example) model-a • low"];
const EMPTY = ["", RULE, "", RULE, ...FOOTER].join("\n");
const DRAFT = ["", RULE, "my draft", RULE, ...FOOTER].join("\n");

const piModel: AgentModel = { provider: "example", id: "model-a" };
const ocModel: AgentModel = { provider: "example", id: "model-b" };

// 時計を進めるのは sleep だけ。待つ時間を実際には待たずに、期限を試せる。
function clock() {
  let at = 1_000;
  return { now: () => at, sleep: async (ms: number) => void (at += ms) };
}

type Setup = {
  agent?: "pi" | "opencode";
  screen?: string | Error;
  efforts?: string[];
  current?: ChatSelection | null;
  // 送信や書き込みのあと、何回目の読み取りから effort が変わるか。null は変わらない。
  appliesAfterReads?: number | null;
  sendError?: boolean;
  writeError?: boolean;
  selectionError?: boolean;
  // 送信や書き込みのあとの読み取りだけが失敗する。
  selectionErrorAfterChange?: boolean;
  // 書く直前に、セッションのモデルが候補を確かめたモデルと違っていた。
  writeFindsAnotherModel?: boolean;
  // 候補を読むのにかかる時間。
  effortsTakeMs?: number;
  withoutSelection?: boolean;
};

function setup(options: Setup = {}) {
  const agent = options.agent ?? "pi";
  const model = agent === "pi" ? piModel : ocModel;
  const log: string[] = [];
  let effort = options.current === undefined ? "low" : (options.current?.effort ?? null);
  let applied = false;
  let reads = 0;
  const appliesAfterReads = options.appliesAfterReads === undefined ? 1 : options.appliesAfterReads;
  let target = "";

  const apply = () => {
    applied = true;
    reads = 0;
  };

  const chat: SessionChatClient = {
    snapshot: async () => {
      throw new Error("not used");
    },
    ...(options.withoutSelection
      ? {}
      : {
          selection: async () => {
            if (options.selectionError) throw new Error("unreadable");
            if (applied && options.selectionErrorAfterChange) throw new Error("unreadable");
            if (applied && appliesAfterReads !== null) {
              reads += 1;
              if (reads >= appliesAfterReads) effort = target;
            }
            return options.current === null ? null : { model, effort };
          },
          ...(agent === "opencode"
            ? {
                writeEffort: async (_id: string, written: AgentModel, value: string) => {
                  if (options.writeError) throw new Error("rejected");
                  if (options.writeFindsAnotherModel) throw new ChatModelChangedError();
                  log.push(`write:${written.provider}/${written.id}:${value}`);
                  target = value;
                  apply();
                },
              }
            : {}),
        }),
  };

  const { now, sleep } = clock();
  const efforts = options.efforts ?? ["low", "high", "max"];
  const switcher = createEffortSwitcher(
    {
      panes: {
        read: async ({ source }) => {
          log.push(`read:${source}`);
          if (options.screen instanceof Error) throw options.screen;
          return { paneId: "p1", text: options.screen ?? EMPTY, truncated: false, revision: 1 };
        },
        send: async ({ text, submit }) => {
          if (options.sendError) throw new Error("herdr down");
          log.push(`send:${submit}:${text}`);
          target = /^\/thinking (\w+)$/.exec(text)?.[1] ?? "";
          apply();
        },
      },
      chats: { [agent]: chat },
      models: {
        efforts: async (kind, selected, directory, read) => {
          log.push(
            `efforts:${kind}:${selected.provider}/${selected.id}:${directory}${read?.refresh === true ? ":refresh" : ""}`,
          );
          if (options.effortsTakeMs !== undefined) await sleep(options.effortsTakeMs);
          return efforts;
        },
      },
    },
    { now, sleep },
  );
  // arrivedAgoMs は、要求を受けてから切り替えに入るまでに過ぎていた時間（作業ディレクトリの取得など）。
  const input = (
    effort: string,
    ready: () => Promise<boolean> = async () => true,
    arrivedAgoMs = 0,
  ) => ({
    agent,
    paneId: "p1",
    sessionId: "s1",
    directory: "/work",
    startedAt: now() - arrivedAgoMs,
    ready,
    request: { effort },
  });
  return { switcher, input, log };
}

describe("choices", () => {
  test("reads the effort candidates for the model the session uses, in the pane's directory", async () => {
    const { switcher, log } = setup();

    const outcome = await switcher.choices({ agent: "pi", sessionId: "s1", directory: "/work" });

    expect(outcome).toEqual({
      ok: true,
      choices: { model: piModel, effort: "low", efforts: ["low", "high", "max"] },
    });
    expect(log).toEqual(["efforts:pi:example/model-a:/work"]);
  });

  test("reads the candidates again, ignoring what the BFF kept, when asked to refresh", async () => {
    const { switcher, log } = setup();

    await switcher.choices({ agent: "pi", sessionId: "s1", directory: "/work", refresh: true });
    await switcher.choices({ agent: "pi", sessionId: "s1", directory: "/work", refresh: false });

    expect(log).toEqual([
      "efforts:pi:example/model-a:/work:refresh",
      "efforts:pi:example/model-a:/work",
    ]);
  });

  test("is unavailable for a chat that cannot say which model it uses", async () => {
    const { switcher } = setup({ withoutSelection: true });
    expect(await switcher.choices({ agent: "pi", sessionId: "s1", directory: "/work" })).toEqual({
      ok: false,
      status: 409,
      error: "not_available",
    });
  });

  test("is unavailable while the model is not known yet", async () => {
    const { switcher } = setup({ current: null });
    expect(await switcher.choices({ agent: "pi", sessionId: "s1", directory: "/work" })).toEqual({
      ok: false,
      status: 409,
      error: "model_unknown",
    });
  });

  test("fails when the conversation cannot be read", async () => {
    const { switcher } = setup({ selectionError: true });
    expect(await switcher.choices({ agent: "pi", sessionId: "s1", directory: "/work" })).toEqual({
      ok: false,
      status: 502,
      error: "chat_unavailable",
    });
  });
});

describe("pi", () => {
  test("sends /thinking when the editor is empty and waits for the session to show it", async () => {
    const { switcher, input, log } = setup({ appliesAfterReads: 3 });

    expect(await switcher.switch(input("high"))).toEqual({ ok: true });
    expect(log).toEqual([
      "efforts:pi:example/model-a:/work",
      "read:detection",
      "send:true:/thinking high",
    ]);
  });

  // 下書きの末尾に連結され、全体が 1 本のプロンプトとしてモデルへ渡る（Pi 1.8.0）。
  test("does not send over a draft", async () => {
    const { switcher, input, log } = setup({ screen: DRAFT });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 409,
      error: "input_not_empty",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  test("does not send when the screen cannot be read", async () => {
    const { switcher, input, log } = setup({ screen: new Error("herdr down") });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "screen_unreadable",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  test("does not touch a pane that is not waiting", async () => {
    const { switcher, input, log } = setup();

    expect(await switcher.switch(input("high", async () => false))).toEqual({
      ok: false,
      status: 409,
      error: "not_idle",
    });
    expect(log).toEqual([]);
  });

  test("refuses an effort the model does not offer", async () => {
    const { switcher, input, log } = setup({ efforts: ["off", "high", "max"] });

    expect(await switcher.switch(input("low"))).toEqual({
      ok: false,
      status: 400,
      error: "effort_not_available",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  // pi は同じ値の `/thinking` をセッションに書かない。送っても確かめられない。
  test("succeeds without sending when the effort is already set", async () => {
    const { switcher, input, log } = setup();

    expect(await switcher.switch(input("low"))).toEqual({ ok: true });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  test("does not report success when the session never shows the new level", async () => {
    const { switcher, input } = setup({ appliesAfterReads: null });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "switch_unconfirmed",
    });
  });

  // 候補は CLI が返した値だが、コマンドの文字列に混ぜてよい形でなければ打たない。
  test("does not type a candidate that is not a single word", async () => {
    const { switcher, input, log } = setup({ efforts: ["low", "deep review"] });

    expect(await switcher.switch(input("deep review"))).toEqual({
      ok: false,
      status: 400,
      error: "effort_not_available",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  test("fails when the command cannot be sent", async () => {
    const { switcher, input } = setup({ sendError: true });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "send_failed",
    });
  });

  // 先頭の読み取りは通り、`/thinking` を送ったあとの確認だけが失敗する。
  test("fails when the session cannot be read after the command was sent", async () => {
    const { switcher, input, log } = setup({ selectionErrorAfterChange: true });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "chat_unavailable",
    });
    expect(log.filter((line) => line.startsWith("send:"))).toEqual(["send:true:/thinking high"]);
  });

  test("fails when the session cannot be read before anything is sent", async () => {
    const { switcher, input, log } = setup({ selectionError: true });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "chat_unavailable",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  // 画面を読んでいる間に、別の端末から発言されうる。送る直前に状態を見直す。
  test("does not send when the pane stopped waiting while the screen was read", async () => {
    const { switcher, input, log } = setup();
    const answers = [true, false];

    expect(await switcher.switch(input("high", async () => answers.shift() ?? false))).toEqual({
      ok: false,
      status: 409,
      error: "not_idle",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  // ブラウザが諦めたあとに送ると、結果が届かないまま入力欄だけが変わる。
  test("does not start after the browser would have given up", async () => {
    const { switcher, input, log } = setup({ effortsTakeMs: 9_000 });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "start_too_late",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  // 作業ディレクトリの取得は切り替えの外にある。そこで過ぎた時間も、ブラウザの待ちから引く。
  test("counts the budget from when the request arrived, not from when the switch began", async () => {
    const { switcher, input, log } = setup();

    expect(await switcher.switch(input("high", async () => true, 9_000))).toEqual({
      ok: false,
      status: 502,
      error: "start_too_late",
    });
    expect(log.some((line) => line.startsWith("send:"))).toBe(false);
  });

  // 空欄の確認のあとに Herdr への問い合わせを挟むと、その待ちの間に書かれた下書きを送る。
  // 状態の取り直しは画面を読む前、画面の確認と送信の間には何も待たない。
  test("asks Herdr for the state before reading the screen, and sends right after the screen check", async () => {
    const { switcher, input, log } = setup();
    const ready = async () => {
      log.push("ready");
      return true;
    };

    expect(await switcher.switch(input("high", ready))).toEqual({ ok: true });
    expect(log).toEqual([
      "ready",
      "efforts:pi:example/model-a:/work",
      "ready",
      "read:detection",
      "send:true:/thinking high",
    ]);
  });

  test("still starts when the candidates arrive within the budget", async () => {
    const { switcher, input } = setup({ effortsTakeMs: 7_000, appliesAfterReads: 1 });
    expect(await switcher.switch(input("high"))).toEqual({ ok: true });
  });

  test("takes one request per pane at a time", async () => {
    const { switcher, input } = setup({ appliesAfterReads: 3 });

    const [first, second] = await Promise.all([
      switcher.switch(input("high")),
      switcher.switch(input("max")),
    ]);

    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: false, status: 409, error: "in_progress" });
  });
});

describe("opencode", () => {
  test("writes the variant through the service for the same model, without reading or typing into the pane", async () => {
    const { switcher, input, log } = setup({ agent: "opencode" });

    expect(await switcher.switch(input("high"))).toEqual({ ok: true });
    expect(log).toEqual(["efforts:opencode:example/model-b:/work", "write:example/model-b:high"]);
  });

  test("does not report success when the service keeps the old variant", async () => {
    const { switcher, input } = setup({ agent: "opencode", appliesAfterReads: null });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "switch_unconfirmed",
    });
  });

  test("fails when the service rejects the write", async () => {
    const { switcher, input } = setup({ agent: "opencode", writeError: true });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "write_failed",
    });
  });

  // サービスは未知の variant もそのまま保存する（OpenCode 2.5.1）。候補との照合は BFF の仕事。
  test("refuses a variant the model does not offer before writing", async () => {
    const { switcher, input, log } = setup({ agent: "opencode", efforts: ["low", "high"] });

    expect(await switcher.switch(input("max"))).toEqual({
      ok: false,
      status: 400,
      error: "effort_not_available",
    });
    expect(log.some((line) => line.startsWith("write:"))).toBe(false);
  });

  // 日本語や空白を含む variant も、JSON で送るだけなので通る。
  test("writes a variant that is not a single word", async () => {
    const { switcher, input, log } = setup({
      agent: "opencode",
      efforts: ["fast", "じっくり review"],
    });

    expect(await switcher.switch(input("じっくり review"))).toEqual({ ok: true });
    expect(log).toContain("write:example/model-b:じっくり review");
  });

  // サービスの書き込みはモデルも指す。候補を確かめたあとに別のモデルへ変わったら、戻してしまう。
  // 照合は書き込みの中で行うので、状態の取り直しとの間には挟まらない（effort-switch.ts の順序）。
  test("reports a model that changed under it, and does not call it a failed write", async () => {
    const { switcher, input, log } = setup({ agent: "opencode", writeFindsAnotherModel: true });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 409,
      error: "model_changed",
    });
    expect(log.some((line) => line.startsWith("write:"))).toBe(false);
  });

  // 状態の取り直しのあとに別の待ちを挟むと、その間のモデル変更を上書きする。書き込みが最後。
  test("asks Herdr for the state right before the write", async () => {
    const { switcher, input, log } = setup({ agent: "opencode" });
    const ready = async () => {
      log.push("ready");
      return true;
    };

    expect(await switcher.switch(input("high", ready))).toEqual({ ok: true });
    expect(log).toEqual([
      "ready",
      "efforts:opencode:example/model-b:/work",
      "ready",
      "write:example/model-b:high",
    ]);
  });

  test("does not write when the pane stopped waiting while the candidates were read", async () => {
    const { switcher, input, log } = setup({ agent: "opencode" });
    const answers = [true, false];

    expect(await switcher.switch(input("high", async () => answers.shift() ?? false))).toEqual({
      ok: false,
      status: 409,
      error: "not_idle",
    });
    expect(log.some((line) => line.startsWith("write:"))).toBe(false);
  });

  test("does not write when the request already spent the budget before the switch began", async () => {
    const { switcher, input, log } = setup({ agent: "opencode" });

    expect(await switcher.switch(input("high", async () => true, 9_000))).toEqual({
      ok: false,
      status: 502,
      error: "start_too_late",
    });
    expect(log.some((line) => line.startsWith("write:"))).toBe(false);
  });

  test("does not write after the browser would have given up", async () => {
    const { switcher, input, log } = setup({ agent: "opencode", effortsTakeMs: 9_000 });

    expect(await switcher.switch(input("high"))).toEqual({
      ok: false,
      status: 502,
      error: "start_too_late",
    });
    expect(log.some((line) => line.startsWith("write:"))).toBe(false);
  });

  test("does not write while the pane is not waiting", async () => {
    const { switcher, input, log } = setup({ agent: "opencode" });

    expect(await switcher.switch(input("high", async () => false))).toEqual({
      ok: false,
      status: 409,
      error: "not_idle",
    });
    expect(log).toEqual([]);
  });
});

describe("when Herdr cannot say the current state", () => {
  // 待機中でないと確かめられたのとは違う。待てば直るとは言えないので、409 にしない。
  test.each(["pi", "opencode"] as const)(
    "%s: refuses with 502 at the start, before anything is read or sent",
    async (agent) => {
      const { switcher, input, log } = setup({ agent });

      expect(
        await switcher.switch(
          input("high", async () => {
            throw new Error("herdr down");
          }),
        ),
      ).toEqual({ ok: false, status: 502, error: "herdr_unavailable" });
      expect(log).toEqual([]);
    },
  );

  test.each(["pi", "opencode"] as const)(
    "%s: refuses with 502 when it fails right before the change",
    async (agent) => {
      const { switcher, input, log } = setup({ agent });
      let calls = 0;
      const ready = async () => {
        calls += 1;
        if (calls > 1) throw new Error("herdr down");
        return true;
      };

      expect(await switcher.switch(input("high", ready))).toEqual({
        ok: false,
        status: 502,
        error: "herdr_unavailable",
      });
      expect(log.some((line) => line.startsWith("send:") || line.startsWith("write:"))).toBe(false);
    },
  );
});
