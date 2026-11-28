export type ActionKind = "create" | "comment" | "dismiss";

/** What the ingress Lambda puts on the actions queue after a button click. */
export interface ActionRequest {
  reportId: string;
  kind: ActionKind;
  /** Issue to comment on, for "comment" only. */
  issue?: number;
  channel: string;
  /** Timestamp of the bot message that holds the buttons. */
  messageTs: string;
  user: string;
}
