import { callGitHub } from "../shared/github-api.ts";
import type { Issue } from "./types.ts";

const MAX_BODY_CHARS = 1000;

interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  html_url: string;
  pull_request?: unknown;
}

/** Reads the 100 most recent open issues, without pull requests. */
export async function listOpenIssues(
  repository: string,
  token: string,
  send: typeof fetch = fetch,
): Promise<Issue[]> {
  const issues = await callGitHub<GitHubIssue[]>(
    repository,
    token,
    "/issues?state=open&per_page=100",
    undefined,
    send,
  );

  return issues
    .filter((issue) => !issue.pull_request)
    .map((issue) => ({
      number: issue.number,
      title: issue.title,
      body: (issue.body ?? "").slice(0, MAX_BODY_CHARS),
      url: issue.html_url,
    }));
}
