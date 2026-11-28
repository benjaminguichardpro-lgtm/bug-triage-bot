import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import type { SQSEvent } from "aws-lambda";
import type { ActionRequest } from "../shared/action-request.ts";
import { requireEnv } from "../shared/env.ts";
import { secretReader } from "../shared/secrets.ts";
import { type Dependencies, processAction } from "./app.ts";
import { commentOnIssue, createIssue } from "./github.ts";
import { showOutcome } from "./slack.ts";
import { createActionStore } from "./store.ts";

const repository = requireEnv("GITHUB_REPOSITORY");
const githubToken = secretReader(requireEnv("GITHUB_TOKEN_PARAMETER"));
const slackToken = secretReader(requireEnv("SLACK_TOKEN_PARAMETER"));
const target = async () => ({ repository, token: await githubToken() });

const dependencies: Dependencies = {
  store: createActionStore(
    new DynamoDBClient({}),
    requireEnv("TABLE_NAME"),
    Number(requireEnv("LEASE_SECONDS")),
  ),
  createIssue: async (reportId, triage) => createIssue(await target(), reportId, triage),
  commentOnIssue: async (reportId, triage, issue) =>
    commentOnIssue(await target(), reportId, triage, issue),
  showOutcome: async (request, title, result) =>
    showOutcome(await slackToken(), request, title, result),
};

// The queue delivers one message per invocation (batch_size = 1).
export async function handler(event: SQSEvent): Promise<void> {
  for (const record of event.Records) {
    await processAction(JSON.parse(record.body) as ActionRequest, dependencies);
  }
}
