import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { SQSEvent } from "aws-lambda";
import type { BugReport } from "../shared/bug-report.ts";
import { requireEnv } from "../shared/env.ts";
import { secretReader } from "../shared/secrets.ts";
import { type Dependencies, processReport } from "./app.ts";
import { listOpenIssues } from "./github.ts";
import { draftTriage } from "./llm.ts";
import { postThreadReply } from "./slack.ts";
import { createStore } from "./store.ts";

const repository = requireEnv("GITHUB_REPOSITORY");
const model = requireEnv("OPENAI_MODEL");
const githubToken = secretReader(requireEnv("GITHUB_TOKEN_PARAMETER"));
const openaiKey = secretReader(requireEnv("OPENAI_KEY_PARAMETER"));
const slackToken = secretReader(requireEnv("SLACK_TOKEN_PARAMETER"));

const dependencies: Dependencies = {
  store: createStore(
    new DynamoDBClient({}),
    requireEnv("TABLE_NAME"),
    Number(requireEnv("LEASE_SECONDS")),
  ),
  listOpenIssues: async () => listOpenIssues(repository, await githubToken()),
  draftTriage: async (report, issues) =>
    draftTriage({ apiKey: await openaiKey(), model, report, issues }),
  reply: async (report, title, blocks) =>
    postThreadReply({
      token: await slackToken(),
      channel: report.channel,
      threadTs: report.messageTs,
      title,
      blocks,
    }),
};

// The queue delivers one message per invocation (batch_size = 1).
export async function handler(event: SQSEvent): Promise<void> {
  for (const record of event.Records) {
    await processReport(JSON.parse(record.body) as BugReport, dependencies);
  }
}
