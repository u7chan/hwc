export type GitHubPage = "top" | "issues" | "pulls" | "actions";

export type GitHubLink = { page: GitHubPage; url: string };

const PAGE_PATHS: ReadonlyArray<readonly [GitHubPage, string]> = [
  ["top", ""],
  ["issues", "/issues"],
  ["pulls", "/pulls"],
  // ブランチでは絞らない。detached HEAD のときに全体へ落とす分岐が要るため。
  ["actions", "/actions"],
];

// repoUrl は BFF が https://github.com/<owner>/<repo> の形に揃えて渡す。
export function githubLinks(repoUrl: string): GitHubLink[] {
  return PAGE_PATHS.map(([page, path]) => ({ page, url: `${repoUrl}${path}` }));
}

export function githubRepoName(repoUrl: string): string {
  return new URL(repoUrl).pathname.slice(1);
}
