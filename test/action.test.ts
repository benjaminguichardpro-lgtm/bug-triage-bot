import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { describe, expect, it, vi } from "vitest";
import { type Dependencies, processAction } from "../src/action/app.ts";
import { commentOnIssue, createIssue } from "../src/action/github.ts";
import { showOutcome } from "../src/action/slack.ts";
import { type Claim, createActionStore } from "../src/action/store.ts";
import type { ActionRequest } from "../src/shared/action-request.ts";
import type { Triage } from "../src/triage/types.ts";

const triage: Triage = {
  title: "Crash for @everyone",
  body: "Ping @octo-org/team",
  duplicates: [{ number: 5, reason: "Same" }],
};
const draft = { triage, issues: [] };
const request: ActionRequest = {
  reportId: "Ev1",
  kind: "create",
  channel: "C1",
  messageTs: "3.4",
  user: "U1",
};
const result = { number: 9, url: "https://github.com/o/r/issues/9" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("processAction", () => {
  function setup(claim: Claim) {
    const calls: string[] = [];
    const deps = {
      store: {
        claim: vi.fn(async () => claim),
        complete: vi.fn(async () => void calls.push("complete")),
      },
      createIssue: vi.fn(async () => {
        calls.push("create");
        return result;
      }),
      commentOnIssue: vi.fn(async () => result),
      showOutcome: vi.fn(async () => void calls.push("show")),
    } satisfies Dependencies;
    return { deps, calls };
  }

  it("writes, records, then updates Slack", async () => {
    const { deps, calls } = setup({ state: "claimed", draft });

    await processAction(request, deps);

    expect(calls).toEqual(["create", "complete", "show"]);
    expect(deps.showOutcome).toHaveBeenCalledWith(request, triage.title, result);
  });

  it("comments only on an issue the bot proposed", async () => {
    const { deps } = setup({ state: "claimed", draft });

    await processAction({ ...request, kind: "comment", issue: 5 }, deps);
    expect(deps.commentOnIssue).toHaveBeenCalledWith("Ev1", triage, 5);

    await expect(processAction({ ...request, kind: "comment", issue: 6 }, deps)).rejects.toThrow(
      "not proposed",
    );
    expect(deps.commentOnIssue).toHaveBeenCalledOnce();
  });

  it("writes nothing on dismiss", async () => {
    const { deps } = setup({ state: "claimed", draft });

    await processAction({ ...request, kind: "dismiss" }, deps);

    expect(deps.createIssue).not.toHaveBeenCalled();
    expect(deps.commentOnIssue).not.toHaveBeenCalled();
    expect(deps.showOutcome).toHaveBeenCalledOnce();
  });

  it("only updates Slack when the write already happened", async () => {
    const { deps, calls } = setup({ state: "done", draft, result });

    await processAction(request, deps);

    expect(calls).toEqual(["show"]);
  });

  it("does nothing when another button won", async () => {
    const { deps, calls } = setup({ state: "ignored" });

    await processAction(request, deps);

    expect(calls).toEqual([]);
  });

  it("retries later while the same action is running", async () => {
    const { deps, calls } = setup({ state: "busy" });

    await expect(processAction(request, deps)).rejects.toThrow("already being handled");
    expect(calls).toEqual([]);
  });
});

describe("action store claim", () => {
  const claimWith = (send: () => Promise<unknown>) =>
    createActionStore({ send } as never, "table", 60).claim(request);
  const refused = (item: Record<string, { S: string }>) => async () => {
    throw new ConditionalCheckFailedException({ message: "no", $metadata: {}, Item: item });
  };
  const stored = { draft: { S: JSON.stringify(draft) }, actionChoice: { S: "create" } };

  it("claims the first click", async () => {
    await expect(claimWith(async () => ({ Attributes: stored }))).resolves.toEqual({
      state: "claimed",
      draft,
    });
  });

  it("ignores a different button after the first one", async () => {
    await expect(
      claimWith(refused({ ...stored, actionChoice: { S: "dismiss" } })),
    ).resolves.toEqual({ state: "ignored" });
  });

  it("ignores an expired draft", async () => {
    await expect(claimWith(refused({}))).resolves.toEqual({ state: "ignored" });
  });

  it("reports the same click while running as busy", async () => {
    await expect(
      claimWith(refused({ ...stored, actionStatus: { S: "working" } })),
    ).resolves.toEqual({ state: "busy" });
  });

  it("returns the result of a finished action", async () => {
    await expect(
      claimWith(
        refused({
          ...stored,
          actionStatus: { S: "done" },
          actionResult: { S: JSON.stringify(result) },
        }),
      ),
    ).resolves.toEqual({ state: "done", draft, result });
  });
});

describe("GitHub writes", () => {
  const written = { number: 9, html_url: result.url };

  it.each([
    ["an issue", (send: typeof fetch) => createIssue({ repository: "o/r", token: "t", send }, "Ev1", triage)],
    ["a comment", (send: typeof fetch) => commentOnIssue({ repository: "o/r", token: "t", send }, "Ev1", triage, 9)],
  ])("writes %s once, without notifying anyone", async (_name, write) => {
    const send = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === "POST" ? json(written, 201) : json([]),
    );

    await expect(write(send)).resolves.toEqual(result);

    const posted = send.mock.calls[1]![1]!.body as string;
    expect(posted).toContain("<!-- bug-triage-bot:Ev1 -->");
    expect(posted).not.toMatch(/@(everyone|octo-org)/);
  });

  it.each([
    ["issue", (send: typeof fetch) => createIssue({ repository: "o/r", token: "t", send }, "Ev1", triage)],
    ["comment", (send: typeof fetch) => commentOnIssue({ repository: "o/r", token: "t", send }, "Ev1", triage, 9)],
  ])("finds an %s left by a failed attempt instead of writing twice", async (_name, write) => {
    const send = vi.fn<typeof fetch>(async () =>
      json([{ ...written, body: "x <!-- bug-triage-bot:Ev1 -->" }]),
    );

    await expect(write(send)).resolves.toEqual(result);
    expect(send).toHaveBeenCalledOnce();
  });
});

describe("outcome message", () => {
  it("replaces the buttons with a link", async () => {
    const send = vi.fn<typeof fetch>(async () => json({ ok: true, ts: "3.4" }));

    await showOutcome("t", request, "Title", result, send);

    expect(send.mock.calls[0]![0]).toBe("https://slack.com/api/chat.update");
    const body = JSON.parse(send.mock.calls[0]![1]!.body as string);
    expect(body.ts).toBe("3.4");
    expect(JSON.stringify(body.blocks)).toContain(`<${result.url}|#9> created by <@U1>`);
    expect(JSON.stringify(body.blocks)).not.toContain("actions");
  });
});
