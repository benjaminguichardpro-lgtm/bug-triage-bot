import {
  ConditionalCheckFailedException,
  type DynamoDBClient,
  UpdateItemCommand,
} from "@aws-sdk/client-dynamodb";
import type { ActionRequest } from "../shared/action-request.ts";
import type { Draft } from "../triage/store.ts";

/** The issue that was created or commented on. Empty for "dismiss". */
export interface Result {
  number?: number;
  url?: string;
}

export type Claim =
  | { state: "claimed"; draft: Draft }
  /** This same action already ran: only the Slack message may need updating. */
  | { state: "done"; draft: Draft; result: Result }
  /** This same action is running. */
  | { state: "busy" }
  /** Another button was chosen first, or the draft expired. */
  | { state: "ignored" };

export interface ActionStore {
  claim: (request: ActionRequest) => Promise<Claim>;
  complete: (reportId: string, result: Result) => Promise<void>;
}

export function createActionStore(
  client: Pick<DynamoDBClient, "send">,
  tableName: string,
  leaseSeconds: number,
  now: () => number = Date.now,
): ActionStore {
  const key = (reportId: string) => ({ reportId: { S: reportId } });
  // One report allows one action: "create", "dismiss" or "comment:<number>".
  const choiceOf = (request: ActionRequest) =>
    request.issue === undefined ? request.kind : `${request.kind}:${request.issue}`;

  return {
    // The first click wins. A retry of that same click may take over an expired lease.
    async claim(request) {
      const nowSeconds = Math.floor(now() / 1000);
      try {
        const result = await client.send(
          new UpdateItemCommand({
            TableName: tableName,
            Key: key(request.reportId),
            UpdateExpression:
              "SET actionChoice = :choice, actionStatus = :working, actionLeaseUntil = :lease",
            ConditionExpression:
              "attribute_exists(draft) AND (attribute_not_exists(actionChoice) OR " +
              "(actionChoice = :choice AND actionStatus = :working AND actionLeaseUntil < :now))",
            ExpressionAttributeValues: {
              ":choice": { S: choiceOf(request) },
              ":working": { S: "working" },
              ":lease": { N: String(nowSeconds + leaseSeconds) },
              ":now": { N: String(nowSeconds) },
            },
            ReturnValues: "ALL_NEW",
            ReturnValuesOnConditionCheckFailure: "ALL_OLD",
          }),
        );
        return { state: "claimed", draft: JSON.parse(result.Attributes!.draft!.S!) as Draft };
      } catch (error) {
        if (!(error instanceof ConditionalCheckFailedException)) throw error;

        const item = error.Item;
        if (!item?.draft?.S || item.actionChoice?.S !== choiceOf(request)) {
          return { state: "ignored" };
        }
        if (item.actionStatus?.S !== "done") return { state: "busy" };
        return {
          state: "done",
          draft: JSON.parse(item.draft.S) as Draft,
          result: JSON.parse(item.actionResult?.S ?? "{}") as Result,
        };
      }
    },

    async complete(reportId, result) {
      await client.send(
        new UpdateItemCommand({
          TableName: tableName,
          Key: key(reportId),
          UpdateExpression: "SET actionStatus = :done, actionResult = :result",
          ExpressionAttributeValues: {
            ":done": { S: "done" },
            ":result": { S: JSON.stringify(result) },
          },
        }),
      );
    },
  };
}
