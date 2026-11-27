import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import { createHandler } from "./app.ts";

/** How long a warm Lambda keeps the secret before reading it again. */
const SECRET_TTL_MS = 5 * 60 * 1000;

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const queueUrl = requireEnv("QUEUE_URL");
const secretName = requireEnv("SIGNING_SECRET_PARAMETER");
const sqs = new SQSClient({});
const ssm = new SSMClient({});

let cached: { value: string; expiresAt: number } | undefined;

async function getSigningSecret(): Promise<string> {
  if (cached && Date.now() < cached.expiresAt) return cached.value;

  const result = await ssm.send(
    new GetParameterCommand({ Name: secretName, WithDecryption: true }),
  );
  const value = result.Parameter?.Value;
  if (!value) throw new Error(`Parameter ${secretName} is empty`);

  cached = { value, expiresAt: Date.now() + SECRET_TTL_MS };
  return value;
}

export const handler = createHandler({
  channelId: requireEnv("SLACK_CHANNEL_ID"),
  getSigningSecret,
  enqueue: async (report) => {
    await sqs.send(
      new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(report) }),
    );
  },
});
