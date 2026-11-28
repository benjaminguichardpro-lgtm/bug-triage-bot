// The only code that writes to GitHub.
import { callGitHub } from "../shared/github-api.ts";
import type { Triage } from "../triage/types.ts";
import type { Result } from "./store.ts";

/** Report text is untrusted: a zero-width space stops "@name" from notifying people. */
const defuseMentions = (text: string) => text.replaceAll(/@(?=[\w-])/g, "@​");

/** Hidden in what we write, so a retry finds it instead of writing twice. */
const marker = (reportId: string) => `<!-- bug-triage-bot:${reportId} -->`;

interface Written {
  number?: number;
  html_url: string;
  body?: string | null;
}

export interface GitHubTarget {
  repository: string;
  token: string;
  send?: typeof fetch;
}

export async function createIssue(
  { repository, token, send }: GitHubTarget,
  reportId: string,
  triage: Triage,
): Promise<Result> {
  const call = <T>(path: string, body?: object) =>
    callGitHub<T>(repository, token, path, body, send);

  const recent = await call<Written[]>("/issues?state=all&sort=created&per_page=50");
  const issue =
    recent.find((candidate) => candidate.body?.includes(marker(reportId))) ??
    (await call<Written>("/issues", {
      title: defuseMentions(triage.title),
      body: `${defuseMentions(triage.body)}\n\n${marker(reportId)}`,
    }));

  return { number: issue.number, url: issue.html_url };
}

export async function commentOnIssue(
  { repository, token, send }: GitHubTarget,
  reportId: string,
  triage: Triage,
  issueNumber: number,
): Promise<Result> {
  const call = <T>(path: string, body?: object) =>
    callGitHub<T>(repository, token, path, body, send);
  const path = `/issues/${issueNumber}/comments`;

  const comments = await call<Written[]>(`${path}?per_page=100`);
  const comment =
    comments.find((candidate) => candidate.body?.includes(marker(reportId))) ??
    (await call<Written>(path, {
      body: [
        "Another report of this problem came in from Slack.",
        `**${defuseMentions(triage.title)}**`,
        defuseMentions(triage.body),
        marker(reportId),
      ].join("\n\n"),
    }));

  return { number: issueNumber, url: comment.html_url };
}
