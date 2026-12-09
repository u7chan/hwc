import { describe, expect, test } from "bun:test";
import type { AgentInfo } from "../chat";
import { composerInfo } from "./composer-contract";

const agent = (model: string): AgentInfo => ({ model, effort: null });
const chat = {
  snapshotInfo: null,
  defaultInfo: null,
  launchModelInfo: null,
  autoReview: false,
};

describe("composerInfo", () => {
  test("会話に載ったモデルを最優先する", () => {
    expect(
      composerInfo(
        {
          ...chat,
          snapshotInfo: agent("snapshot"),
          defaultInfo: agent("default"),
          launchModelInfo: agent("launch"),
        },
        agent("requested"),
      ),
    ).toEqual({ model: "snapshot", effort: null, autoReview: false });
  });

  test("会話が無ければ起動の指定、既定、起動の報告の順で補う", () => {
    expect(composerInfo({ ...chat, defaultInfo: agent("default") }, agent("requested"))).toEqual({
      model: "requested",
      effort: null,
      autoReview: false,
    });
    expect(composerInfo({ ...chat, launchModelInfo: agent("launch") }, null)).toEqual({
      model: "launch",
      effort: null,
      autoReview: false,
    });
  });

  test("自動レビューはモデルの出どころが変わっても重ねる", () => {
    expect(
      composerInfo({ ...chat, snapshotInfo: agent("snapshot"), autoReview: true }, null),
    ).toEqual({ model: "snapshot", effort: null, autoReview: true });
  });

  test("材料が無ければ何も出さない", () => {
    expect(composerInfo(chat, null)).toBeNull();
  });
});
