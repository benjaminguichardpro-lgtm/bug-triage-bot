import type { ActionRequest } from "../shared/action-request.ts";
import { callSlack, escapeMrkdwn } from "../shared/slack-api.ts";
import type { Result } from "./store.ts";

const MAX_TITLE_CHARS = 200;

function outcome({ kind, user }: ActionRequest, result: Result): string {
  const by = `<@${escapeMrkdwn(user)}>`;
  if (kind === "dismiss") return `Dismissed by ${by}. Nothing was written to GitHub.`;

  const link = `<${result.url}|#${result.number}>`;
  return kind === "create" ? `Issue ${link} created by ${by}.` : `Comment added to ${link} by ${by}.`;
}

/** Replaces the buttons with what was done. */
export async function showOutcome(
  token: string,
  request: ActionRequest,
  title: string,
  result: Result,
  send: typeof fetch = fetch,
): Promise<void> {
  const text = outcome(request, result);

  await callSlack(
    "chat.update",
    token,
    {
      channel: request.channel,
      ts: request.messageTs,
      text,
      blocks: [
        { type: "section", text: { type: "plain_text", text: title.slice(0, MAX_TITLE_CHARS) } },
        { type: "section", text: { type: "mrkdwn", text } },
      ],
    },
    send,
  );
}
