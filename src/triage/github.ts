import type { Issue } from "./types.ts";

const TIMEOUT_MS = 10_000;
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
  const response = await send(
    `https://api.github.com/repos/${repository}/issues?state=open&per_page=100`,
    {
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "bug-triage-bot",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`GitHub request failed: ${response.status}`);

  const issues = (await response.json()) as GitHubIssue[];
  return issues
    .filter((issue) => !issue.pull_request)
    .map((issue) => ({
      number: issue.number,
      title: issue.title,
      body: (issue.body ?? "").slice(0, MAX_BODY_CHARS),
      url: issue.html_url,
    }));
}
