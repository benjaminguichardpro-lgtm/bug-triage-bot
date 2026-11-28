const TIMEOUT_MS = 10_000;

/** Calls the GitHub REST API for one repository. A `body` makes it a POST. */
export async function callGitHub<T>(
  repository: string,
  token: string,
  path: string,
  body?: object,
  send: typeof fetch = fetch,
): Promise<T> {
  const response = await send(`https://api.github.com/repos/${repository}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "user-agent": "bug-triage-bot",
    },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`GitHub request failed: ${response.status}`);

  return (await response.json()) as T;
}
