import type { BugReport } from "../shared/bug-report.ts";
import { buildBlocks } from "./slack.ts";
import type { Draft, Store } from "./store.ts";
import type { Issue, Triage } from "./types.ts";

export interface Dependencies {
  store: Store;
  listOpenIssues: () => Promise<Issue[]>;
  draftTriage: (report: string, issues: Issue[]) => Promise<Triage>;
  reply: (report: BugReport, title: string, blocks: object[]) => Promise<string>;
}

/** Throwing sends the message back to the queue, then to the dead-letter queue. */
export async function processReport(report: BugReport, deps: Dependencies): Promise<void> {
  const claim = await deps.store.claim(report.eventId);
  if (claim.state === "done") return;
  if (claim.state === "busy") throw new Error(`Report ${report.eventId} is already in progress`);

  let draft: Draft | undefined = claim.draft;
  if (!draft) {
    const issues = await deps.listOpenIssues();
    const triage = await deps.draftTriage(report.text, issues);
    const listed = new Set(triage.duplicates.map((duplicate) => duplicate.number));
    draft = { triage, issues: issues.filter((issue) => listed.has(issue.number)) };
    // Saved before replying, so the buttons always find their draft.
    await deps.store.saveDraft(report.eventId, draft, report.text);
  }

  const blocks = buildBlocks(report.eventId, draft.triage, draft.issues);
  const replyTs = await deps.reply(report, draft.triage.title, blocks);
  await deps.store.markPosted(report.eventId, replyTs);
}
