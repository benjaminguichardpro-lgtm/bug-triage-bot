import { createHmac, timingSafeEqual } from "node:crypto";

/** Requests older than this are rejected, to block replays. */
const MAX_AGE_SECONDS = 5 * 60;

export interface SignedRequest {
  signingSecret: string;
  timestamp: string;
  signature: string;
  rawBody: string;
  nowSeconds: number;
}

/** https://docs.slack.dev/authentication/verifying-requests-from-slack */
export function isValidSlackSignature(request: SignedRequest): boolean {
  const { signingSecret, timestamp, signature, rawBody, nowSeconds } = request;

  const age = Math.abs(nowSeconds - Number(timestamp));
  if (!Number.isFinite(age) || age > MAX_AGE_SECONDS) return false;

  const digest = createHmac("sha256", signingSecret)
    .update(`v0:${timestamp}:${rawBody}`)
    .digest("hex");

  const expected = Buffer.from(`v0=${digest}`);
  const received = Buffer.from(signature);
  return expected.length === received.length && timingSafeEqual(expected, received);
}
