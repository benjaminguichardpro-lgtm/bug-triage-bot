import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { requireEnv } from "../shared/env.ts";
import { secretReader } from "../shared/secrets.ts";
import { createHandler } from "./app.ts";

const queueUrl = requireEnv("QUEUE_URL");
const sqs = new SQSClient({});

export const handler = createHandler({
  channelId: requireEnv("SLACK_CHANNEL_ID"),
  getSigningSecret: secretReader(requireEnv("SIGNING_SECRET_PARAMETER")),
  enqueue: async (report) => {
    await sqs.send(
      new SendMessageCommand({ QueueUrl: queueUrl, MessageBody: JSON.stringify(report) }),
    );
  },
});
