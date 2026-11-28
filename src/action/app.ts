import type { ActionRequest } from "../shared/action-request.ts";
import type { Triage } from "../triage/types.ts";
import type { ActionStore, Result } from "./store.ts";

export interface Dependencies {
  store: ActionStore;
  createIssue: (reportId: string, triage: Triage) => Promise<Result>;
  commentOnIssue: (reportId: string, triage: Triage, issue: number) => Promise<Result>;
  showOutcome: (request: ActionRequest, title: string, result: Result) => Promise<void>;
}

/** Runs the action a person clicked. Throwing sends the message back to the queue. */
export async function processAction(request: ActionRequest, deps: Dependencies): Promise<void> {
  const claim = await deps.store.claim(request);
  if (claim.state === "ignored") return;
  if (claim.state === "busy") throw new Error(`Report ${request.reportId} is already being handled`);

  const { triage } = claim.draft;
  let result: Result;

  if (claim.state === "done") {
    result = claim.result;
  } else {
    result = await run(request, triage, deps);
    // Recorded before updating Slack, so a Slack failure never repeats the write.
    await deps.store.complete(request.reportId, result);
  }

  await deps.showOutcome(request, triage.title, result);
}

async function run(request: ActionRequest, triage: Triage, deps: Dependencies): Promise<Result> {
  switch (request.kind) {
    case "create":
      return deps.createIssue(request.reportId, triage);
    case "comment": {
      // Only issues the bot proposed can be commented on.
      const issue = triage.duplicates.find((duplicate) => duplicate.number === request.issue);
      if (!issue) throw new Error(`Issue ${request.issue} was not proposed for this report`);
      return deps.commentOnIssue(request.reportId, triage, issue.number);
    }
    case "dismiss":
      return {};
  }
}
