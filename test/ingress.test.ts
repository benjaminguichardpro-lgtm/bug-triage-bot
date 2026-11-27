import { createHmac } from "node:crypto";
import type { LambdaFunctionURLEvent } from "aws-lambda";
import { describe, expect, it, vi } from "vitest";
import { createHandler } from "../src/ingress/app.ts";

const SECRET = "test-signing-secret";
const NOW_MS = 1_800_000_000_000;
const NOW_S = NOW_MS / 1000;

const message = {
  type: "event_callback",
  event_id: "Ev1",
  event: { type: "message", channel: "C_BUGS", ts: "1.2", user: "U1", text: "Login is broken" },
};

function request(
  payload: unknown,
  options: { secret?: string; timestamp?: number; base64?: boolean; method?: string } = {},
): LambdaFunctionURLEvent {
  const { secret = SECRET, timestamp = NOW_S, base64 = false, method = "POST" } = options;
  const body = typeof payload === "string" ? payload : JSON.stringify(payload);
  const digest = createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex");

  return {
    requestContext: { http: { method } },
    headers: {
      "x-slack-request-timestamp": String(timestamp),
      "x-slack-signature": `v0=${digest}`,
    },
    body: base64 ? Buffer.from(body).toString("base64") : body,
    isBase64Encoded: base64,
  } as unknown as LambdaFunctionURLEvent;
}

function setup() {
  const enqueue = vi.fn(async () => {});
  const getSigningSecret = vi.fn(async () => SECRET);
  const handler = createHandler({
    channelId: "C_BUGS",
    getSigningSecret,
    enqueue,
    now: () => NOW_MS,
  });
  return { handler, enqueue, getSigningSecret };
}

describe("ingress handler", () => {
  it("queues a message from the watched channel", async () => {
    const { handler, enqueue } = setup();

    await expect(handler(request(message))).resolves.toMatchObject({ statusCode: 200 });
    expect(enqueue).toHaveBeenCalledExactlyOnceWith({
      eventId: "Ev1",
      channel: "C_BUGS",
      messageTs: "1.2",
      user: "U1",
      text: "Login is broken",
    });
  });

  it("accepts a base64 body and a message with a file", async () => {
    const { handler, enqueue } = setup();
    const withFile = { ...message, event: { ...message.event, subtype: "file_share" } };

    await handler(request(withFile, { base64: true }));

    expect(enqueue).toHaveBeenCalledOnce();
  });

  it.each([
    ["a wrong secret", { secret: "someone-else" }],
    ["an old timestamp", { timestamp: NOW_S - 301 }],
    ["a future timestamp", { timestamp: NOW_S + 301 }],
  ])("rejects %s", async (_name, options) => {
    const { handler, enqueue } = setup();

    await expect(handler(request(message, options))).resolves.toMatchObject({ statusCode: 401 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("rejects a body changed after signing", async () => {
    const { handler, enqueue } = setup();
    const tampered = { ...request(message), body: JSON.stringify({ ...message, event_id: "Ev2" }) };

    await expect(handler(tampered)).resolves.toMatchObject({ statusCode: 401 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("rejects unsigned requests without reading the secret", async () => {
    const { handler, getSigningSecret } = setup();
    const unsigned = { ...request(message), headers: {} };

    await expect(handler(unsigned)).resolves.toMatchObject({ statusCode: 401 });
    expect(getSigningSecret).not.toHaveBeenCalled();
  });

  it("rejects methods other than POST", async () => {
    const { handler } = setup();

    await expect(handler(request(message, { method: "GET" }))).resolves.toMatchObject({
      statusCode: 405,
    });
  });

  it("rejects a signed body that is not JSON", async () => {
    const { handler } = setup();

    await expect(handler(request("not json"))).resolves.toMatchObject({ statusCode: 400 });
  });

  it("answers the URL verification challenge", async () => {
    const { handler } = setup();

    await expect(
      handler(request({ type: "url_verification", challenge: "abc" })),
    ).resolves.toMatchObject({ statusCode: 200, body: "abc" });
  });

  it.each([
    ["another channel", { channel: "C_OTHER" }],
    ["a bot message", { bot_id: "B1" }],
    ["a thread reply", { thread_ts: "1.0" }],
    ["an edited message", { subtype: "message_changed" }],
    ["an empty message", { text: "  " }],
  ])("ignores %s", async (_name, override) => {
    const { handler, enqueue } = setup();
    const payload = { ...message, event: { ...message.event, ...override } };

    await expect(handler(request(payload))).resolves.toMatchObject({ statusCode: 200 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("fails when the queue is unavailable, so Slack retries", async () => {
    const { handler, enqueue } = setup();
    enqueue.mockRejectedValueOnce(new Error("SQS down"));

    await expect(handler(request(message))).rejects.toThrow("SQS down");
  });
});
