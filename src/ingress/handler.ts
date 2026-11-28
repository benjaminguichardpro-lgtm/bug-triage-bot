import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { requireEnv } from "../shared/env.ts";
import { secretReader } from "../shared/secrets.ts";
import { createHandler } from "./app.ts";

const queueUrl = requireEnv("QUEUE_URL");
const actionsQueueUrl = requireEnv("ACTIONS_QUEUE_URL");
const sqs = new SQSClient({});

const send = async (url: string, message: object) => {
  await sqs.send(new SendMessageCommand({ QueueUrl: url, MessageBody: JSON.stringify(message) }));
};

export const handler = createHandler({
  channelId: requireEnv("SLACK_CHANNEL_ID"),
  getSigningSecret: secretReader(requireEnv("SIGNING_SECRET_PARAMETER")),
  enqueue: (report) => send(queueUrl, report),
  enqueueAction: (action) => send(actionsQueueUrl, action),
});
