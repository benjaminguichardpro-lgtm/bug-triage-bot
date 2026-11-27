/** What the ingress Lambda puts on the triage queue. */
export interface BugReport {
  /** Slack event id, stable across Slack retries. */
  eventId: string;
  channel: string;
  messageTs: string;
  user: string;
  text: string;
}
