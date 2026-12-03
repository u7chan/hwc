import { expect, test } from "bun:test";
import { githubLinks, githubRepoName } from "./github-links";

const repoUrl = "https://github.com/example/acme-dashboard";

test("the GitHub submenu opens the top, issues, pull requests and actions in that order", () => {
  expect(githubLinks(repoUrl)).toEqual([
    { page: "top", url: "https://github.com/example/acme-dashboard" },
    { page: "issues", url: "https://github.com/example/acme-dashboard/issues" },
    { page: "pulls", url: "https://github.com/example/acme-dashboard/pulls" },
    { page: "actions", url: "https://github.com/example/acme-dashboard/actions" },
  ]);
});

test("actions lists every workflow run, not only the current branch", () => {
  const actions = githubLinks(repoUrl).find((link) => link.page === "actions");

  expect(actions?.url).toBe("https://github.com/example/acme-dashboard/actions");
});

test("the sheet names the repository as owner/repo", () => {
  expect(githubRepoName(repoUrl)).toBe("example/acme-dashboard");
});
