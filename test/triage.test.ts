import { ConditionalCheckFailedException } from "@aws-sdk/client-dynamodb";
import { describe, expect, it, vi } from "vitest";
import { type Dependencies, processReport } from "../src/triage/app.ts";
import { listOpenIssues } from "../src/triage/github.ts";
import { draftTriage } from "../src/triage/llm.ts";
import { buildBlocks, postThreadReply } from "../src/triage/slack.ts";
import { type Claim, createStore } from "../src/triage/store.ts";
import type { Issue, Triage } from "../src/triage/types.ts";

const report = { eventId: "Ev1", channel: "C1", messageTs: "1.2", user: "U1", text: "Login broken" };
const issues: Issue[] = [
  { number: 1, title: "Login <fails>", body: "Safari", url: "https://github.com/o/r/issues/1" },
  { number: 2, title: "Dark mode", body: "", url: "https://github.com/o/r/issues/2" },
];
const triage: Triage = {
  title: "Login button broken",
  body: "Clicking does nothing.",
  duplicates: [{ number: 1, reason: "Same <!channel> button" }],
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("processReport", () => {
  function setup(claim: Claim) {
    const calls: string[] = [];
    const deps = {
      store: {
        claim: vi.fn(async () => claim),
        saveDraft: vi.fn(async () => void calls.push("save")),
        markPosted: vi.fn(async () => void calls.push("mark")),
      },
      listOpenIssues: vi.fn(async () => issues),
      draftTriage: vi.fn(async () => triage),
      reply: vi.fn(async () => {
        calls.push("reply");
        return "3.4";
      }),
    } satisfies Dependencies;
    return { deps, calls };
  }

  it("saves the draft before replying, then marks it posted", async () => {
    const { deps, calls } = setup({ state: "claimed" });

    await processReport(report, deps);

    expect(calls).toEqual(["save", "reply", "mark"]);
    expect(deps.store.saveDraft).toHaveBeenCalledWith(
      "Ev1",
      { triage, issues: [issues[0]] },
      "Login broken",
    );
    expect(deps.store.markPosted).toHaveBeenCalledWith("Ev1", "3.4");
  });

  it("reuses a saved draft instead of calling the model again", async () => {
    const { deps } = setup({ state: "claimed", draft: { triage, issues } });

    await processReport(report, deps);

    expect(deps.draftTriage).not.toHaveBeenCalled();
    expect(deps.reply).toHaveBeenCalledOnce();
  });

  it("does nothing for a report already answered", async () => {
    const { deps } = setup({ state: "done" });

    await processReport(report, deps);

    expect(deps.listOpenIssues).not.toHaveBeenCalled();
    expect(deps.reply).not.toHaveBeenCalled();
  });

  it("fails for a report in progress, so the queue retries later", async () => {
    const { deps } = setup({ state: "busy" });

    await expect(processReport(report, deps)).rejects.toThrow("in progress");
    expect(deps.reply).not.toHaveBeenCalled();
  });
});

describe("store.claim", () => {
  const claimWith = (send: () => Promise<unknown>) =>
    createStore({ send } as never, "table", 60).claim("Ev1");

  const refused = (status: string) => async () => {
    throw new ConditionalCheckFailedException({
      message: "refused",
      $metadata: {},
      Item: { status: { S: status } },
    });
  };

  it("claims a new report", async () => {
    await expect(claimWith(async () => ({ Attributes: {} }))).resolves.toEqual({
      state: "claimed",
    });
  });

  it("returns the draft left by a failed attempt", async () => {
    const draft = { triage, issues };

    await expect(
      claimWith(async () => ({ Attributes: { draft: { S: JSON.stringify(draft) } } })),
    ).resolves.toEqual({ state: "claimed", draft });
  });

  it.each([
    ["posted", "done"],
    ["processing", "busy"],
  ])("reports a %s item as %s", async (status, state) => {
    await expect(claimWith(refused(status))).resolves.toEqual({ state });
  });

  it("does not hide other errors", async () => {
    await expect(
      claimWith(async () => {
        throw new Error("throttled");
      }),
    ).rejects.toThrow("throttled");
  });
});

describe("draftTriage", () => {
  const answer = (value: unknown, status = "completed") =>
    json({
      status,
      output: [
        { type: "reasoning" },
        { type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] },
      ],
    });
  const run = (send: typeof fetch) =>
    draftTriage({ apiKey: "test-key", model: "test-model", report: "r", issues, fetch: send });

  it("asks for a strict schema and does not store the response", async () => {
    const send = vi.fn<typeof fetch>(async () => answer(triage));

    await expect(run(send)).resolves.toEqual(triage);

    const body = JSON.parse(send.mock.calls[0]![1]!.body as string);
    expect(body).toMatchObject({
      model: "test-model",
      store: false,
      text: { format: { type: "json_schema", strict: true } },
    });
  });

  it("drops invented and repeated issue numbers", async () => {
    const duplicates = [1, 99, 1, 2].map((number) => ({ number, reason: "x" }));

    const result = await run(async () => answer({ ...triage, duplicates }));

    expect(result.duplicates.map((duplicate) => duplicate.number)).toEqual([1, 2]);
  });

  it("fails on an incomplete answer", async () => {
    await expect(run(async () => answer(triage, "incomplete"))).rejects.toThrow("incomplete");
  });

  it("reports the HTTP status and error code", async () => {
    await expect(
      run(async () => json({ error: { code: "insufficient_quota" } }, 429)),
    ).rejects.toThrow("429 insufficient_quota");
  });
});

describe("listOpenIssues", () => {
  it("leaves out pull requests", async () => {
    const send = async () =>
      json([
        { number: 1, title: "Bug", body: null, html_url: "u1" },
        { number: 2, title: "PR", body: "", html_url: "u2", pull_request: {} },
      ]);

    await expect(listOpenIssues("o/r", "t", send)).resolves.toEqual([
      { number: 1, title: "Bug", body: "", url: "u1" },
    ]);
  });

  it("fails on an HTTP error", async () => {
    await expect(listOpenIssues("o/r", "t", async () => json({}, 404))).rejects.toThrow("404");
  });
});

describe("Slack reply", () => {
  it("escapes untrusted text and offers one button per action", () => {
    const blocks = buildBlocks("Ev1", triage, issues);
    const rendered = JSON.stringify(blocks);

    expect(rendered).not.toContain("<!channel>");
    expect(rendered).toContain("#1 Login &lt;fails&gt;>");
    const actions = blocks.at(-1) as { elements: { action_id: string }[] };
    expect(actions.elements.map((element) => element.action_id)).toEqual([
      "create_issue",
      "comment_issue_1",
      "dismiss",
    ]);
  });

  const reply = { token: "t", channel: "C1", threadTs: "1.2", title: "T", blocks: [] };

  it("replies in the thread of the report", async () => {
    const send = vi.fn<typeof fetch>(async () => json({ ok: true, ts: "3.4" }));

    await expect(postThreadReply(reply, send)).resolves.toBe("3.4");
    expect(JSON.parse(send.mock.calls[0]![1]!.body as string).thread_ts).toBe("1.2");
  });

  it("fails when Slack answers ok: false", async () => {
    await expect(
      postThreadReply(reply, async () => json({ ok: false, error: "missing_scope" })),
    ).rejects.toThrow("missing_scope");
  });
});
