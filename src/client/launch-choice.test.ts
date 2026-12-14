import { describe, expect, test } from "bun:test";
import type { AgentInstalls } from "../shared/agents";
import type { EndpointView } from "../shared/endpoints";
import type { LaunchDefault } from "../shared/launch-defaults";
import type { SystemPromptList } from "../shared/system-prompts";
import {
  canLaunch,
  chooseAgent,
  chooseEffort,
  chooseEndpoint,
  endpointEfforts,
  endpointModels,
  chooseModel,
  choosePrompt,
  groupAgents,
  isAgentInstalled,
  type ModelCandidates,
  pickedFor,
  savedEffortFor,
} from "./launch-choice";

const sonnet = { provider: "claude", id: "sonnet" };
const opus = { provider: "claude", id: "opus" };
const haiku = { provider: "claude", id: "haiku" };
const candidates = [sonnet, opus];
const saved: LaunchDefault = { model: sonnet, effort: "high" };

describe("the model to launch", () => {
  test("without a default, nothing is selected until the user picks a model", () => {
    expect(chooseModel(candidates, null, null)).toBeNull();
    expect(chooseModel(candidates, null, opus)).toEqual(opus);
  });

  test("the default model is selected when it is a candidate", () => {
    expect(chooseModel(candidates, saved, null)).toEqual(sonnet);
  });

  test("a default model that is no longer a candidate is not selected", () => {
    expect(chooseModel(candidates, { model: haiku, effort: null }, null)).toBeNull();
  });

  test("the user's pick wins over the default, even when the default arrives later", () => {
    expect(chooseModel(candidates, null, opus)).toEqual(opus);
    expect(chooseModel(candidates, saved, opus)).toEqual(opus);
  });

  test("nothing is selected while candidates are loading or unavailable", () => {
    const reads: ModelCandidates[] = [undefined, null, "opencode_not_running", []];
    for (const read of reads) {
      expect(chooseModel(read, saved, opus)).toBeNull();
    }
  });
});

describe("the effort to launch", () => {
  test("the default effort comes with the default model", () => {
    expect(chooseEffort(["low", "high"], sonnet, saved, null)).toBe("high");
  });

  test("a default effort that is no longer a candidate is not selected", () => {
    expect(chooseEffort(["low", "medium"], sonnet, saved, null)).toBeNull();
  });

  test("the default effort is not carried over to another model", () => {
    expect(chooseEffort(["low", "high"], opus, saved, null)).toBeNull();
  });

  test("the user's pick wins over the default effort", () => {
    expect(chooseEffort(["low", "high"], sonnet, saved, "low")).toBe("low");
  });

  test("a model without effort support has no effort", () => {
    expect(chooseEffort([], sonnet, saved, null)).toBeNull();
  });

  test("nothing is selected without a model or while efforts are loading or unavailable", () => {
    expect(chooseEffort(["low", "high"], null, saved, "low")).toBeNull();
    expect(chooseEffort(undefined, sonnet, saved, "low")).toBeNull();
    expect(chooseEffort(null, sonnet, saved, "low")).toBeNull();
  });

  test("the default effort is labeled only for the default model", () => {
    expect(savedEffortFor(sonnet, saved)).toBe("high");
    expect(savedEffortFor(opus, saved)).toBeNull();
    expect(savedEffortFor(sonnet, null)).toBeNull();
    expect(savedEffortFor(null, saved)).toBeNull();
  });
});

describe("whether the agent can be launched", () => {
  test("a model and an effort are required when the model supports effort", () => {
    expect(canLaunch(sonnet, ["low", "high"], "high")).toBe(true);
    expect(canLaunch(sonnet, ["low", "high"], null)).toBe(false);
  });

  test("a model without effort support launches without an effort", () => {
    expect(canLaunch(sonnet, [], null)).toBe(true);
  });

  test("no launch without a model", () => {
    expect(canLaunch(null, ["low"], "low")).toBe(false);
  });

  test("no launch while efforts are loading or could not be read", () => {
    expect(canLaunch(sonnet, undefined, null)).toBe(false);
    expect(canLaunch(sonnet, null, null)).toBe(false);
  });
});

describe("the agent to launch", () => {
  const all: AgentInstalls = { claude: true, codex: true, agy: true, opencode: true, pi: true };
  const none: AgentInstalls = {
    claude: false,
    codex: false,
    agy: false,
    opencode: false,
    pi: false,
  };

  test("the first agent is selected until the user picks another", () => {
    expect(chooseAgent(all, null)).toBe("claude");
    expect(chooseAgent(all, "codex")).toBe("codex");
  });

  test("the first installed agent is selected when the first one is missing", () => {
    expect(chooseAgent({ ...all, claude: false }, null)).toBe("codex");
    expect(chooseAgent({ ...none, pi: true }, null)).toBe("pi");
  });

  test("a picked agent that turns out to be missing falls back to an installed one", () => {
    expect(chooseAgent({ ...all, codex: false }, "codex")).toBe("claude");
  });

  test("with no agent installed the first one stays selected but cannot be launched", () => {
    expect(chooseAgent(none, null)).toBe("claude");
    expect(isAgentInstalled(none, "claude")).toBe(false);
  });

  test("an unread install state leaves every agent usable", () => {
    expect(chooseAgent(null, null)).toBe("claude");
    expect(chooseAgent(null, "agy")).toBe("agy");
    expect(isAgentInstalled(null, "claude")).toBe(true);
  });
});

describe("the model and effort picked by the user", () => {
  const picked = { agent: "claude" as const, endpoint: "abc", model: sonnet, effort: "high" };

  test("they are used for the agent they were picked for", () => {
    expect(pickedFor("claude", picked)).toEqual({
      endpoint: "abc",
      model: sonnet,
      effort: "high",
    });
  });

  test("they are not carried over when the agent changes underneath", () => {
    expect(pickedFor("pi", picked)).toEqual({ endpoint: null, model: null, effort: null });
  });

  test("nothing is used before the user picks anything", () => {
    expect(pickedFor("pi", null)).toEqual({ endpoint: null, model: null, effort: null });
  });
});

describe("grouping agents by delegation support", () => {
  test("puts the agents that can start a delegation first, and keeps Codex and OpenCode, which only receive and reply, in the rest", () => {
    expect(groupAgents()).toEqual({
      delegatable: ["claude", "agy", "pi"],
      others: ["codex", "opencode"],
    });
  });
});

describe("the system prompt to launch with", () => {
  const prompt = (id: string, enabled = true) => ({ id, name: id, body: "x", enabled });
  const list: SystemPromptList = {
    prompts: [prompt("a"), prompt("b"), prompt("off", false)],
    defaultId: "b",
  };

  test("follows the default until the user picks something", () => {
    expect(choosePrompt(list, undefined)).toBe("b");
  });

  test("keeps the user's pick, including picking none over the default", () => {
    expect(choosePrompt(list, "a")).toBe("a");
    expect(choosePrompt(list, null)).toBeNull();
  });

  test("ignores a pick that was switched off or removed since the list was read", () => {
    expect(choosePrompt(list, "off")).toBeNull();
    expect(choosePrompt(list, "gone")).toBeNull();
  });

  test("uses none while the list is loading or could not be read", () => {
    expect(choosePrompt(undefined, undefined)).toBeNull();
    expect(choosePrompt(null, "a")).toBeNull();
  });

  test("does not preselect a default that is switched off", () => {
    expect(choosePrompt({ ...list, defaultId: "off" }, undefined)).toBeNull();
  });
});

describe("the endpoint of a launch", () => {
  const endpoint = {
    id: "abc",
    name: "テスト接続先",
    url: "https://api.example.com",
    keyHint: "…0001",
    models: [
      { id: "with-effort", efforts: ["low" as const, "high" as const] },
      { id: "without-effort", efforts: [] },
    ],
  };

  test("only a Claude launch uses a registered endpoint with a readable key", () => {
    expect(chooseEndpoint("claude", [endpoint], "abc")).toBe(endpoint);
    expect(chooseEndpoint("pi", [endpoint], "abc")).toBeNull();
    expect(chooseEndpoint("claude", [endpoint], null)).toBeNull();
    expect(chooseEndpoint("claude", undefined, null)).toBeNull();
  });

  test("a chosen endpoint that cannot be used never turns into a launch without one", () => {
    const deleted: EndpointView[] = [];
    const unreadableKey = [{ ...endpoint, keyHint: null }];
    for (const endpoints of [deleted, unreadableKey, undefined, null]) {
      expect(chooseEndpoint("claude", endpoints, "abc")).toBe("unavailable");
    }
  });

  test("the candidates are the registered models and their efforts", () => {
    const models = endpointModels(endpoint);

    expect(models).toEqual([
      { provider: "claude", id: "with-effort" },
      { provider: "claude", id: "without-effort" },
    ]);
    expect(endpointEfforts(endpoint, models[0]!)).toEqual(["low", "high"]);
    expect(endpointEfforts(endpoint, models[1]!)).toEqual([]);
    expect(endpointEfforts(endpoint, null)).toEqual([]);
  });
});
