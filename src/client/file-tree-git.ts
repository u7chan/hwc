import type { FileTreeGit, GitChange } from "../shared/file-tree";

export type GitBadge = {
  letter: GitChange;
  staged: boolean;
  // スマホには乗せて読むツールチップが無いので、読み上げ用の名前に使う。
  label: string;
};

const WORDS: Record<GitChange, string> = {
  M: "変更",
  A: "追加",
  D: "削除",
  R: "名前変更",
  C: "コピー",
  T: "種類変更",
  U: "未追跡",
  "!": "競合",
};

// 未追跡と競合はステージの前後を問わない状態なので、「未ステージ」を付けない。
function unstagedLabel(letter: GitChange): string {
  return letter === "U" || letter === "!" ? WORDS[letter] : `未ステージ: ${WORDS[letter]}`;
}

// ステージ済みを先に並べる。git status の XY と同じ順。
export function gitBadges(git: FileTreeGit): GitBadge[] {
  const badges: GitBadge[] = [];
  if (git.staged !== undefined) {
    badges.push({
      letter: git.staged,
      staged: true,
      label: `ステージ済み: ${WORDS[git.staged]}`,
    });
  }
  if (git.unstaged !== undefined) {
    badges.push({ letter: git.unstaged, staged: false, label: unstagedLabel(git.unstaged) });
  }
  return badges;
}
