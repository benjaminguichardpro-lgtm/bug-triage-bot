import {
  ConditionalCheckFailedException,
  type DynamoDBClient,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import type { Issue, Triage } from "./types.ts";

const RETENTION_SECONDS = 30 * 24 * 60 * 60;

/** Issues are kept with the draft so a retry can rebuild the same message. */
export interface Draft {
  triage: Triage;
  issues: Issue[];
}

export type Claim =
  | { state: "claimed"; draft?: Draft }
  /** A reply was already posted: nothing left to do. */
  | { state: "done" }
  /** Another delivery of the same report is being processed. */
  | { state: "busy" };

export interface Store {
  claim: (reportId: string) => Promise<Claim>;
  saveDraft: (reportId: string, draft: Draft, report: string) => Promise<void>;
  markPosted: (reportId: string, replyTs: string) => Promise<void>;
}

export function createStore(
  client: Pick<DynamoDBClient, "send">,
  tableName: string,
  leaseSeconds: number,
  now: () => number = Date.now,
): Store {
  const nowSeconds = () => Math.floor(now() / 1000);
  const key = (reportId: string) => ({ reportId: { S: reportId } });

  return {
    // The lease stops two deliveries from replying twice (SQS and Slack can both repeat).
    async claim(reportId) {
      try {
        const result = await client.send(
          new UpdateItemCommand({
            TableName: tableName,
            Key: key(reportId),
            UpdateExpression:
              "SET leaseUntil = :lease, expiresAt = :expires, #status = if_not_exists(#status, :processing)",
            ConditionExpression:
              "attribute_not_exists(reportId) OR (#status <> :posted AND leaseUntil < :now)",
            ExpressionAttributeNames: { "#status": "status" },
            ExpressionAttributeValues: {
              ":lease": { N: String(nowSeconds() + leaseSeconds) },
              ":expires": { N: String(nowSeconds() + RETENTION_SECONDS) },
              ":now": { N: String(nowSeconds()) },
              ":processing": { S: "processing" },
              ":posted": { S: "posted" },
            },
            ReturnValues: "ALL_NEW",
            ReturnValuesOnConditionCheckFailure: "ALL_OLD",
          }),
        );
        const saved = result.Attributes?.draft?.S;
        return { state: "claimed", ...(saved && { draft: JSON.parse(saved) as Draft }) };
      } catch (error) {
        if (!(error instanceof ConditionalCheckFailedException)) throw error;
        return { state: error.Item?.status?.S === "posted" ? "done" : "busy" };
      }
    },

    async saveDraft(reportId, draft, report) {
      await client.send(
        new UpdateItemCommand({
          TableName: tableName,
          Key: key(reportId),
          UpdateExpression: "SET #status = :drafted, draft = :draft, report = :report",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: {
            ":drafted": { S: "drafted" },
            ":draft": { S: JSON.stringify(draft) },
            ":report": { S: report },
          },
        }),
      );
    },

    async markPosted(reportId, replyTs) {
      await client.send(
        new UpdateItemCommand({
          TableName: tableName,
          Key: key(reportId),
          UpdateExpression: "SET #status = :posted, replyTs = :ts",
          ExpressionAttributeNames: { "#status": "status" },
          ExpressionAttributeValues: { ":posted": { S: "posted" }, ":ts": { S: replyTs } },
        }),
      );
    },
  };
}
