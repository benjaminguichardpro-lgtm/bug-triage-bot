import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from "aws-lambda";
import type { ActionRequest } from "../shared/action-request.ts";
import type { BugReport } from "../shared/bug-report.ts";
import { isValidSlackSignature } from "./slack-signature.ts";

export interface Dependencies {
  channelId: string;
  getSigningSecret: () => Promise<string>;
  enqueue: (report: BugReport) => Promise<void>;
  enqueueAction: (action: ActionRequest) => Promise<void>;
  now?: () => number;
}

interface SlackPayload {
  type?: string;
  challenge?: string;
  event_id?: string;
  event?: {
    type?: string;
    subtype?: string;
    bot_id?: string;
    thread_ts?: string;
    channel?: string;
    ts?: string;
    user?: string;
    text?: string;
  };
}

const reply = (statusCode: number, body = ""): LambdaFunctionURLResult => ({
  statusCode,
  headers: { "content-type": "text/plain" },
  body,
});

/** Returns a report only for a new, human, top-level message in the watched channel. */
function toBugReport(payload: SlackPayload, channelId: string): BugReport | undefined {
  const { event_id: eventId, event } = payload;
  if (payload.type !== "event_callback" || !eventId || !event) return undefined;
  if (event.type !== "message" || event.channel !== channelId) return undefined;
  // "file_share" is a normal message with an attachment, such as a screenshot.
  if (event.subtype && event.subtype !== "file_share") return undefined;
  if (event.bot_id || event.thread_ts) return undefined;

  const { channel, ts, user, text } = event;
  if (!ts || !user || !text?.trim()) return undefined;

  return { eventId, channel, messageTs: ts, user, text };
}

interface InteractionPayload {
  type?: string;
  user?: { id?: string };
  channel?: { id?: string };
  message?: { ts?: string };
  actions?: { action_id?: string; value?: string }[];
}

/** Returns a request only for one of our buttons, in the watched channel. */
function toActionRequest(form: string, channelId: string): ActionRequest | undefined {
  const payload = JSON.parse(new URLSearchParams(form).get("payload") ?? "") as InteractionPayload;
  const { type, user, channel, message, actions } = payload;
  if (type !== "block_actions" || channel?.id !== channelId) return undefined;

  const action = actions?.[0];
  const match = /^(?:(create)_issue|(comment)_issue_\d+|(dismiss))$/.exec(action?.action_id ?? "");
  const kind = (match?.[1] ?? match?.[2] ?? match?.[3]) as ActionRequest["kind"] | undefined;
  if (!kind || !action?.value || !user?.id || !message?.ts) return undefined;

  const { reportId, issue } = JSON.parse(action.value) as { reportId?: string; issue?: number };
  if (!reportId || (kind === "comment" && !Number.isInteger(issue))) return undefined;

  return {
    reportId,
    kind,
    ...(kind === "comment" && { issue }),
    channel: channel.id,
    messageTs: message.ts,
    user: user.id,
  };
}

export function createHandler(deps: Dependencies) {
  const now = deps.now ?? Date.now;

  return async (request: LambdaFunctionURLEvent): Promise<LambdaFunctionURLResult> => {
    if (request.requestContext.http.method !== "POST") return reply(405);

    const timestamp = request.headers["x-slack-request-timestamp"];
    const signature = request.headers["x-slack-signature"];
    // Reject unsigned requests before spending a call on the secret.
    if (!timestamp || !signature || !request.body) return reply(401);

    // The signature covers the exact bytes Slack sent, so verify before parsing.
    const rawBody = request.isBase64Encoded
      ? Buffer.from(request.body, "base64").toString("utf8")
      : request.body;

    const valid = isValidSlackSignature({
      signingSecret: await deps.getSigningSecret(),
      timestamp,
      signature,
      rawBody,
      nowSeconds: Math.floor(now() / 1000),
    });
    if (!valid) return reply(401);

    // Button clicks arrive as a form, events as JSON.
    if (rawBody.startsWith("payload=")) {
      let action: ActionRequest | undefined;
      try {
        action = toActionRequest(rawBody, deps.channelId);
      } catch {
        return reply(400);
      }
      if (action) await deps.enqueueAction(action);
      return reply(200);
    }

    let payload: SlackPayload;
    try {
      payload = JSON.parse(rawBody) as SlackPayload;
    } catch {
      return reply(400);
    }

    // Sent once by Slack to check that the request URL is ours.
    if (payload.type === "url_verification") return reply(200, payload.challenge ?? "");

    const report = toBugReport(payload, deps.channelId);
    // A failure here becomes a 5xx, so Slack retries the delivery.
    if (report) await deps.enqueue(report);

    return reply(200);
  };
}
