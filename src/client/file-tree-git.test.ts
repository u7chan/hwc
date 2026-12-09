import { expect, test } from "bun:test";
import { gitBadges } from "./file-tree-git";

test("a staged change comes before an unstaged one on the same file", () => {
  expect(gitBadges({ staged: "A", unstaged: "M" })).toEqual([
    { letter: "A", staged: true, label: "ステージ済み: 追加" },
    { letter: "M", staged: false, label: "未ステージ: 変更" },
  ]);
});

test("a file changed on only one side shows one badge", () => {
  expect(gitBadges({ staged: "R" })).toEqual([
    { letter: "R", staged: true, label: "ステージ済み: 名前変更" },
  ]);
  expect(gitBadges({ unstaged: "D" })).toEqual([
    { letter: "D", staged: false, label: "未ステージ: 削除" },
  ]);
});

test("untracked and conflict are not called unstaged", () => {
  expect(gitBadges({ unstaged: "U" })[0]?.label).toBe("未追跡");
  expect(gitBadges({ unstaged: "!" })[0]?.label).toBe("競合");
});
