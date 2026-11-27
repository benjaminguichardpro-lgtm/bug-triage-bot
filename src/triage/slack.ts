import type { Issue, Triage } from "./types.ts";

const TIMEOUT_MS = 10_000;
const MAX_TITLE_CHARS = 200;
const MAX_BODY_CHARS = 2500;
const MAX_LINE_CHARS = 300;

/** Stops model or issue text from creating mentions such as <!channel> or fake links. */
const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

// "plain_text" is never interpreted by Slack.
const plain = (text: string) => ({ type: "plain_text", text });

const button = (label: string, actionId: string, value: object, style?: "primary") => ({
  type: "button",
  text: plain(label),
  action_id: actionId,
  value: JSON.stringify(value),
  ...(style && { style }),
});

export function buildBlocks(reportId: string, triage: Triage, issues: Issue[]) {
  const byNumber = new Map(issues.map((issue) => [issue.number, issue]));

  const duplicateLines = triage.duplicates.flatMap(({ number, reason }) => {
    const issue = byNumber.get(number);
    if (!issue) return [];
    const title = escape(truncate(issue.title, MAX_TITLE_CHARS));
    return [`• <${issue.url}|#${number} ${title}> — ${escape(truncate(reason, MAX_LINE_CHARS))}`];
  });

  return [
    { type: "header", text: plain("Draft issue") },
    { type: "section", text: plain(truncate(triage.title, MAX_TITLE_CHARS)) },
    { type: "section", text: plain(truncate(triage.body || "(empty)", MAX_BODY_CHARS)) },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: duplicateLines.length
          ? `*Likely duplicates*\n${duplicateLines.join("\n")}`
          : "No likely duplicate found.",
      },
    },
    {
      type: "actions",
      elements: [
        button("Create issue", "create_issue", { reportId }, "primary"),
        ...triage.duplicates.map(({ number }) =>
          button(`Comment on #${number}`, `comment_issue_${number}`, { reportId, issue: number }),
        ),
        button("Dismiss", "dismiss", { reportId }),
      ],
    },
  ];
}

export interface ThreadReply {
  token: string;
  channel: string;
  threadTs: string;
  title: string;
  blocks: object[];
}

/** Replies in the thread of the report and returns the new message timestamp. */
export async function postThreadReply(
  reply: ThreadReply,
  send: typeof fetch = fetch,
): Promise<string> {
  const response = await send("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      authorization: `Bearer ${reply.token}`,
      "content-type": "application/json; charset=utf-8",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify({
      channel: reply.channel,
      thread_ts: reply.threadTs,
      text: `Draft issue: ${escape(truncate(reply.title, MAX_TITLE_CHARS))}`,
      blocks: reply.blocks,
      unfurl_links: false,
    }),
  });
  if (!response.ok) throw new Error(`Slack request failed: ${response.status}`);

  // Slack reports most errors with a 200 status.
  const result = (await response.json()) as { ok: boolean; ts?: string; error?: string };
  if (!result.ok || !result.ts) throw new Error(`Slack refused the message: ${result.error}`);
  return result.ts;
}
