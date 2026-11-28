const TIMEOUT_MS = 10_000;

/** Stops untrusted text from creating mentions such as <!channel> or fake links. */
export const escapeMrkdwn = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** Calls a Slack Web API method that writes a message and returns its timestamp. */
export async function callSlack(
  method: "chat.postMessage" | "chat.update",
  token: string,
  body: object,
  send: typeof fetch = fetch,
): Promise<string> {
  const response = await send(`https://slack.com/api/${method}`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json; charset=utf-8",
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Slack request failed: ${response.status}`);

  // Slack reports most errors with a 200 status.
  const result = (await response.json()) as { ok: boolean; ts?: string; error?: string };
  if (!result.ok || !result.ts) throw new Error(`Slack refused the message: ${result.error}`);
  return result.ts;
}
