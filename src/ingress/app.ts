import type { LambdaFunctionURLEvent, LambdaFunctionURLResult } from "aws-lambda";
import { isValidSlackSignature } from "./slack-signature.ts";

/** What the triage worker receives from the queue. */
export interface BugReport {
  /** Slack event id, stable across Slack retries. */
  eventId: string;
  channel: string;
  messageTs: string;
  user: string;
  text: string;
}

export interface Dependencies {
  channelId: string;
  getSigningSecret: () => Promise<string>;
  enqueue: (report: BugReport) => Promise<void>;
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
