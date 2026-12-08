import { expect, it, vi } from "vitest";
import { ASSIGNMENT_CONSENT_TEXT } from "../../src/assignment-evidence-values.ts";
import { confirmations } from "../../src/mcp-confirmations.ts";
import {
  evidenceWrites,
  type EvidenceChangeStores,
} from "../../src/mcp-evidence-write-tools.ts";
import type { ToolResult } from "../../src/mcp-protocol.ts";
import { data, refused } from "../../src/mcp-tools.ts";
import {
  CODE,
  TWO_CALLS,
  WRITE_TOOL_NAMES,
  changing,
  run,
  type ChangeContext,
} from "../../src/mcp-write-tools.ts";
import { PREPARED_SAMPLES } from "../../src/prepared-sample-values.ts";

// #971 MCPEVW-01..06 against fakes: a student's key that can make changes
// changes Private evidence. Invented samples only.
const token = "a".repeat(64),
  evidenceId = "11111111-1111-4111-8111-111111111111",
  receiptId = "22222222-2222-4222-8222-222222222222",
  jobId = "33333333-3333-4333-8333-333333333333",
  attemptId = "44444444-4444-4444-8444-444444444444",
  copyId = "55555555-5555-4555-8555-555555555555",
  UUID =
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NAMES = [
  "save_evidence_text",
  "revise_evidence",
  "send_evidence_for_review",
  "stop_evidence_review_access",
  "delete_evidence",
  "permit_ai_simulation",
  "withdraw_ai_simulation_permission",
  "queue_ai_simulation",
  "queue_metered_ai_simulation",
  "run_ai_simulation",
  "copy_provided_example",
  "copy_assignment_submission",
];
const ONE_CALL = ["queue_ai_simulation", "run_ai_simulation"];
const INVALID = /isn't valid/;
const tools = evidenceWrites({ data, refused, CODE, TWO_CALLS, changing });
type Private = NonNullable<EvidenceChangeStores["privateEvidence"]>;
type Args = Record<string, unknown>;

const gives = (result: unknown) =>
  vi.fn(async (..._args: unknown[]) => result as never);
const item = (over: Args = {}) => ({
  id: evidenceId,
  name: "Invented sample.txt",
  mediaType: "text/plain",
  quarantineState: "clean",
  privateReviewAllowed: true,
  privateReviewRevokedAt: null,
  submissionStatus: "queued",
  revisionNumber: 1,
  hasRevision: false,
  ...over,
});
const choice = (over: Args = {}) => ({
  evidenceId,
  name: "Invented sample.txt",
  revisionNumber: 1,
  receiptId,
  grantedAt: new Date(),
  withdrawnAt: null,
  jobs: [],
  ...over,
});
const written = {
  name: "Invented sample.txt",
  text: "Invented sample text",
  rightsConfirmed: "yes",
  privateReview: "yes",
};
const fresh = (kind: string, value: Args = {}) => ({
  kind,
  ...value,
  deadline: performance.now() + 60_000,
});
const receipt = { receiptId: copyId, evidenceId };
const source = {
  attemptId,
  sequence: 1,
  contentId: "SYN-971",
  contentVersion: 1,
  title: "Invented assignment",
  rubric: "Invented rubric",
  rubricVersion: 1,
  response: "Invented submitted answer",
  submittedAt: new Date(),
  sourceSha256: "a".repeat(64),
};

/** Stores that accept everything, with any part replaced. */
const stores = (
  over: { [K in keyof Private]?: Record<string, unknown> } = {},
) => {
  const release = vi.fn(async () => undefined);
  const found = {
    evidence: {
      owned: gives([item()]),
      upload: gives({ kind: "created", id: copyId, state: "pending" }),
      submitForReview: gives(true),
      revokePrivateReview: gives(true),
      remove: gives(true),
      ...over.evidence,
    },
    uploadAdmission: {
      admit: gives({ kind: "admitted", release }),
      ...over.uploadAdmission,
    },
    simulations: {
      list: gives([choice()]),
      grant: gives({ kind: "granted", receiptId }),
      withdraw: gives(true),
      enqueue: gives({ kind: "queued", jobId }),
      enqueueMetered: gives({ kind: "queued", jobId }),
      run: gives({ kind: "completed", jobId, status: "succeeded" }),
      ...over.simulations,
    },
    preparedSamples: {
      open: gives(fresh("ready", { goal: "everyday" })),
      create: gives(fresh("created", { receipt })),
      ...over.preparedSamples,
    },
    assignmentEvidence: {
      open: gives(fresh("ready", { source })),
      create: gives(fresh("created", { receipt })),
      ...over.assignmentEvidence,
    },
  };
  return {
    privateEvidence: found as unknown as Private,
    fakes: found,
    release,
  };
};
const without = (part: keyof Private) => {
  const made = stores();
  delete made.privateEvidence[part];
  return made;
};
const context = () => ({
  keyId: "key",
  log: {
    begin: vi.fn(async () => ({ kind: "ready", id: "change" })),
    finish: vi.fn(async () => undefined),
  },
  confirmations: confirmations(),
});
const call = (
  made: EvidenceChangeStores,
  name: string,
  args: Args = {},
  held = context(),
) =>
  run(
    tools.find((item) => item.name === name)!,
    made,
    token,
    args,
    held as unknown as ChangeContext,
  );
const body = (result: ToolResult) =>
  result.structuredContent as Record<string, ReturnType<typeof JSON.parse>>;
const said = (result: ToolResult) => {
  expect(result.isError).toBe(true);
  const [first] = result.content;
  return first && "text" in first ? first.text : "";
};
/** Both calls of a two-step tool: what the first said, and the second's answer. */
const twice = async (
  made: EvidenceChangeStores,
  name: string,
  args: Args = {},
) => {
  const held = context();
  const first = body(await call(made, name, args, held));
  expect(first.changed, name).toBe(false);
  const second = await call(
    made,
    name,
    { ...args, confirmationCode: first.confirmationCode },
    held,
  );
  return { willChange: first.willChange, second, held };
};
/** A two-step tool's answer when the store refuses on the second call. */
const refusedTwice = async (
  over: Parameters<typeof stores>[0],
  name: string,
  args: Args = {},
) => said((await twice(stores(over), name, args)).second);
const refusedOnce = async (
  over: Parameters<typeof stores>[0],
  name: string,
  args: Args = {},
) => said(await call(stores(over), name, args));
const invalid = async (name: string, ...each: Args[]) => {
  for (const args of each)
    expect(
      said(await call(stores(), name, args)),
      JSON.stringify(args),
    ).toMatch(INVALID);
};

it("AC2 AC3 lists the twelve evidence changes last, all but queueing and running in two calls", () => {
  expect(tools.map((tool) => tool.name)).toEqual(NAMES);
  expect(WRITE_TOOL_NAMES.slice(-NAMES.length)).toEqual(NAMES);
  expect(
    tools.filter((tool) => !tool.twoStep).map((tool) => tool.name),
  ).toEqual(ONE_CALL);
  for (const tool of tools) {
    expect(tool.annotations).toMatchObject({ readOnlyHint: false });
    expect(tool.description.includes("Takes two calls")).toBe(tool.twoStep);
    expect("confirmationCode" in tool.inputSchema.properties).toBe(
      tool.twoStep,
    );
    expect(Object.keys(tool.inputSchema.properties)).toEqual(
      expect.arrayContaining(tool.inputSchema.required as string[]),
    );
  }
  expect(
    tools.filter((t) => t.annotations?.destructiveHint).map((t) => t.name),
  ).toEqual(["delete_evidence"]);
});

it("AC1 every tool says the site isn't set up when the evidence stores aren't there", async () => {
  for (const name of NAMES)
    expect(said(await call({}, name, {}))).toContain("isn't set up");
});

it("MCPEVW-01 saves a text sample in two calls, inside the upload admission the form takes", async () => {
  const made = stores();
  const held = context();
  const first = body(await call(made, "save_evidence_text", written, held));
  expect(first.changed).toBe(false);
  expect(first.willChange).toMatchObject({
    name: "Invented sample.txt",
    text: "Invented sample text",
  });
  expect(first.willChange.confirms).toContain("private review");
  expect(first.willChange.next).toContain("safety check");
  expect(made.fakes.evidence.upload).not.toHaveBeenCalled();
  expect(made.fakes.uploadAdmission.admit).not.toHaveBeenCalled();
  const second = body(
    await call(
      made,
      "save_evidence_text",
      { ...written, confirmationCode: first.confirmationCode },
      held,
    ),
  );
  expect(second).toMatchObject({
    changed: true,
    evidenceId: copyId,
    state: "pending",
  });
  expect(second.next).toContain("safety check");
  expect(made.fakes.evidence.upload).toHaveBeenCalledWith(token, {
    name: "Invented sample.txt",
    mediaType: "text/plain",
    data: Buffer.from("Invented sample text"),
    consent: {
      rightsConfirmed: true,
      privateReview: true,
      communityPublication: false,
    },
  });
  expect(made.fakes.uploadAdmission.admit).toHaveBeenCalledWith(token);
  expect(made.release).toHaveBeenCalledTimes(1);
  expect(held.log.begin).toHaveBeenCalledWith("key", "save_evidence_text");

  // No admission store: the save still happens.
  expect(
    body(
      (await twice(without("uploadAdmission"), "save_evidence_text", written))
        .second,
    ).changed,
  ).toBe(true);
  // Refused by admission: nothing is saved, and the wait is said.
  for (const [admission, words] of [
    [{ kind: "unavailable" }, "temporarily unavailable"],
    [
      { kind: "denied", reason: "member_rate", retryAfterSeconds: 30 },
      "Wait 30 seconds",
    ],
  ] as const) {
    const busy = stores({ uploadAdmission: { admit: gives(admission) } });
    expect(
      said((await twice(busy, "save_evidence_text", written)).second),
    ).toContain(words);
    expect(busy.fakes.evidence.upload).not.toHaveBeenCalled();
  }
  // The lease is given back even when the store throws.
  const broken = stores({
    evidence: {
      upload: vi.fn(async () => {
        throw Error("down");
      }),
    },
  });
  await twice(broken, "save_evidence_text", written).catch(() => undefined);
  expect(broken.release).toHaveBeenCalledTimes(1);
  for (const [kind, words] of [
    ["denied", "unavailable to this account"],
    ["invalid", "Check its title and contents"],
  ])
    expect(
      await refusedTwice(
        { evidence: { upload: gives({ kind }) } },
        "save_evidence_text",
        written,
      ),
    ).toContain(words);
  expect(
    said(await call(made, "save_evidence_text", { ...written, name: "../x" })),
  ).toContain("Check the sample title");
  for (const bad of [
    { ...written, text: " " },
    { ...written, text: "x".repeat(4001) },
  ])
    expect(said(await call(made, "save_evidence_text", bad))).toContain(
      "up to 4,000 characters",
    );
});

it("MCPEVW-02 revises only a sample the page would revise, sends for review and stops review access", async () => {
  const made = stores();
  const revision = { evidenceId, ...written, name: "Invented revision.txt" };
  const revised = await twice(made, "revise_evidence", revision);
  expect(revised.willChange).toMatchObject({
    revises: { evidenceId, name: "Invented sample.txt" },
    name: "Invented revision.txt",
  });
  expect(body(revised.second)).toMatchObject({ evidenceId: copyId });
  expect(made.fakes.evidence.upload).toHaveBeenCalledWith(
    token,
    expect.objectContaining({ revisesId: evidenceId }),
  );
  for (const over of [
    { mediaType: "image/png" },
    { quarantineState: "pending" },
    { privateReviewAllowed: false },
    { submissionStatus: null },
    { submissionStatus: "withdrawn" },
    { hasRevision: true },
    { revisionNumber: 20 },
  ])
    expect(
      await refusedOnce(
        { evidence: { owned: gives([item(over)]) } },
        "revise_evidence",
        revision,
      ),
    ).toContain("cannot be revised");
  expect(
    body(
      (
        await twice(
          stores({
            evidence: {
              owned: gives([item({ submissionStatus: "reviewed" })]),
            },
          }),
          "revise_evidence",
          revision,
        )
      ).second,
    ).changed,
  ).toBe(true);
  expect(
    await refusedOnce(
      { evidence: { owned: gives([]) } },
      "revise_evidence",
      revision,
    ),
  ).toContain("Only one of your own");
  expect(
    said(await call(made, "revise_evidence", { ...revision, text: "" })),
  ).toContain("up to 4,000 characters");
  expect(
    await refusedTwice(
      { evidence: { upload: gives({ kind: "invalid" }) } },
      "revise_evidence",
      revision,
    ),
  ).toContain("original or its eligibility may have changed");
  await invalid("revise_evidence", { ...revision, evidenceId: "" });

  const fresher = stores({
    evidence: { owned: gives([item({ submissionStatus: null })]) },
  });
  const sent = await twice(fresher, "send_evidence_for_review", { evidenceId });
  expect(sent.willChange.confirms).toContain("no qualified reviewer");
  expect(body(sent.second)).toEqual({
    changed: true,
    evidenceId,
    queued: true,
  });
  expect(fresher.fakes.evidence.submitForReview).toHaveBeenCalledWith(
    token,
    evidenceId,
  );
  expect(
    body(await call(made, "send_evidence_for_review", { evidenceId })),
  ).toEqual({ changed: false, alreadyQueued: true, evidenceId });
  expect(
    await refusedTwice(
      {
        evidence: {
          owned: gives([item({ submissionStatus: null })]),
          submitForReview: gives(false),
        },
      },
      "send_evidence_for_review",
      { evidenceId },
    ),
  ).toContain("not eligible for the review queue");
  for (const over of [
    { quarantineState: "pending" },
    { privateReviewAllowed: false },
  ])
    expect(
      await refusedOnce(
        {
          evidence: {
            owned: gives([item({ submissionStatus: null, ...over })]),
          },
        },
        "send_evidence_for_review",
        { evidenceId },
      ),
    ).toContain("not eligible for the review queue");
  await invalid("send_evidence_for_review", {});

  const stopped = await twice(made, "stop_evidence_review_access", {
    evidenceId,
  });
  expect(stopped.willChange.ends).toContain("can't be given again");
  expect(body(stopped.second)).toEqual({
    changed: true,
    evidenceId,
    reviewAccessStopped: true,
  });
  expect(
    body(
      await call(
        stores({
          evidence: { owned: gives([item({ privateReviewAllowed: false })]) },
        }),
        "stop_evidence_review_access",
        { evidenceId },
      ),
    ),
  ).toEqual({ changed: false, alreadyStopped: true, evidenceId });
  expect(
    await refusedTwice(
      { evidence: { revokePrivateReview: gives(false) } },
      "stop_evidence_review_access",
      { evidenceId },
    ),
  ).toContain("Only one of your own");
  expect(
    await refusedOnce(
      { evidence: { owned: gives([]) } },
      "stop_evidence_review_access",
      { evidenceId },
    ),
  ).toContain("Only one of your own");
});

it("MCPEVW-03 deletes a sample in two calls, and never one that isn't the owner's", async () => {
  const made = stores();
  const deleted = await twice(made, "delete_evidence", { evidenceId });
  expect(deleted.willChange).toMatchObject({ name: "Invented sample.txt" });
  expect(body(deleted.second)).toEqual({
    changed: true,
    evidenceId,
    deleted: true,
  });
  expect(made.fakes.evidence.remove).toHaveBeenCalledWith(token, evidenceId);
  const other = stores({ evidence: { owned: gives([item({ id: copyId })]) } });
  expect(said(await call(other, "delete_evidence", { evidenceId }))).toBe(
    "Only one of your own evidence samples can be changed.",
  );
  expect(other.fakes.evidence.remove).not.toHaveBeenCalled();
  expect(
    await refusedTwice(
      { evidence: { remove: gives(false) } },
      "delete_evidence",
      { evidenceId },
    ),
  ).toContain("Nothing was deleted");
});

it("MCPEVW-04 permits, queues, runs and withdraws a simulation", async () => {
  const unpermitted = stores({
    simulations: {
      list: gives([choice({ receiptId: null, grantedAt: null })]),
    },
  });
  const permitted = await twice(unpermitted, "permit_ai_simulation", {
    evidenceId,
  });
  expect(permitted.willChange.confirms).toContain("No live AI provider");
  expect(body(permitted.second)).toEqual({
    changed: true,
    evidenceId,
    receiptId,
  });
  expect(unpermitted.fakes.simulations.grant).toHaveBeenCalledWith(
    token,
    evidenceId,
  );
  const made = stores();
  expect(
    body(await call(made, "permit_ai_simulation", { evidenceId })),
  ).toEqual({ changed: false, alreadyPermitted: true, receiptId });
  // A withdrawn permission can be given again.
  expect(
    body(
      (
        await twice(
          stores({
            simulations: {
              list: gives([
                choice({ receiptId: null, withdrawnAt: new Date() }),
              ]),
            },
          }),
          "permit_ai_simulation",
          { evidenceId },
        )
      ).second,
    ).changed,
  ).toBe(true);
  for (const list of [
    [],
    [choice({ retired: true })],
    [choice({ sourceDeleted: true })],
  ])
    expect(
      await refusedOnce(
        { simulations: { list: gives(list) } },
        "permit_ai_simulation",
        { evidenceId },
      ),
    ).toContain("only a current, clean sample");
  expect(
    await refusedTwice(
      {
        simulations: {
          list: gives([choice({ receiptId: null })]),
          grant: gives({ kind: "denied" }),
        },
      },
      "permit_ai_simulation",
      { evidenceId },
    ),
  ).toContain("safety state");
  await invalid("permit_ai_simulation", { evidenceId: "" });

  expect(body(await call(made, "queue_ai_simulation", { receiptId }))).toEqual({
    changed: true,
    jobId,
    queued: true,
  });
  expect(made.fakes.simulations.enqueue).toHaveBeenCalledWith(
    token,
    receiptId,
    receiptId,
  );
  for (const [kind, words] of [
    ["limit_reached", "3 unfinished AI requests"],
    ["ceiling_reached", "spending ceiling"],
    ["conflict", "may be paused"],
    ["denied", "may be paused"],
  ])
    expect(
      await refusedOnce(
        { simulations: { enqueue: gives({ kind }) } },
        "queue_ai_simulation",
        { receiptId },
      ),
    ).toContain(words);
  await invalid("queue_ai_simulation", {});

  const metered = await twice(made, "queue_metered_ai_simulation", {
    receiptId,
  });
  expect(metered.willChange.confirms).toContain("existing test requests");
  expect(body(metered.second)).toMatchObject({ jobId, queued: true });
  expect(made.fakes.simulations.enqueueMetered).toHaveBeenCalledWith(
    token,
    receiptId,
    expect.stringMatching(UUID),
  );
  for (const list of [
    [],
    [choice({ receiptId: null, withdrawnAt: new Date() })],
  ])
    expect(
      await refusedOnce(
        { simulations: { list: gives(list) } },
        "queue_metered_ai_simulation",
        { receiptId },
      ),
    ).toContain("no longer available");
  await invalid("queue_metered_ai_simulation", { receiptId: "" });

  expect(body(await call(made, "run_ai_simulation", { jobId }))).toEqual({
    changed: true,
    jobId,
    status: "succeeded",
  });
  expect(
    body(
      await call(
        stores({ simulations: { run: gives({ kind: "completed" }) } }),
        "run_ai_simulation",
        { jobId },
      ),
    ).status,
  ).toBe("completed");
  for (const [kind, words] of [
    ["ceiling_reached", "stays reserved"],
    ["unavailable", "will not retry automatically"],
    ["denied", "isn't a queued simulation of yours"],
  ])
    expect(
      await refusedOnce(
        { simulations: { run: gives({ kind }) } },
        "run_ai_simulation",
        { jobId },
      ),
    ).toContain(words);
  await invalid("run_ai_simulation", {});

  const withdrawn = await twice(made, "withdraw_ai_simulation_permission", {
    receiptId,
  });
  expect(withdrawn.willChange.ends).toContain("cancelled");
  expect(body(withdrawn.second)).toEqual({
    changed: true,
    receiptId,
    withdrawn: true,
  });
  // A withdrawn permission is listed without its receipt, so it isn't found.
  expect(
    await refusedOnce(
      {
        simulations: {
          list: gives([choice({ receiptId: null, withdrawnAt: new Date() })]),
        },
      },
      "withdraw_ai_simulation_permission",
      { receiptId },
    ),
  ).toContain("no longer available");
  expect(
    await refusedTwice(
      { simulations: { withdraw: gives(false) } },
      "withdraw_ai_simulation_permission",
      { receiptId },
    ),
  ).toContain("no longer available");
});

it("MCPEVW-05 copies a provided example and a submitted assignment version, once per confirmation", async () => {
  const made = stores();
  const [template] = PREPARED_SAMPLES;
  const provided = await twice(made, "copy_provided_example", {
    templateId: template!.id,
  });
  expect(provided.willChange).toMatchObject({
    name: template!.name,
    text: template!.text,
  });
  expect(body(provided.second)).toEqual({
    changed: true,
    evidenceId,
    receiptId: copyId,
    alreadyCopied: false,
  });
  expect(made.fakes.preparedSamples.create).toHaveBeenCalledWith(token, {
    operationId: expect.stringMatching(UUID),
    templateId: template!.id,
    templateVersion: 1,
    templateDigest: template!.digest,
    providedExample: true,
    privateReview: true,
  });
  expect(made.release).toHaveBeenCalledTimes(1);

  const submission = { attemptId, sequence: 1 };
  const copied = await twice(made, "copy_assignment_submission", submission);
  expect(copied.willChange).toMatchObject({
    title: "Invented assignment",
    text: "Invented submitted answer",
    confirms: ASSIGNMENT_CONSENT_TEXT,
  });
  expect(body(copied.second).evidenceId).toBe(evidenceId);
  expect(made.fakes.assignmentEvidence.open).toHaveBeenCalledWith(
    token,
    attemptId,
    1,
  );
  expect(made.fakes.assignmentEvidence.create).toHaveBeenCalledWith(token, {
    operationId: expect.stringMatching(UUID),
    attemptId,
    sequence: 1,
    contentId: "SYN-971",
    contentVersion: 1,
    rubricVersion: 1,
    sourceSha256: "a".repeat(64),
    privateReview: true,
    consentVersion: "assignment-feedback-v1",
  });

  const cases = [
    ["copy_provided_example", "preparedSamples", { templateId: template!.id }],
    ["copy_assignment_submission", "assignmentEvidence", submission],
  ] as const;
  for (const [name, part, args] of cases) {
    expect(said(await call(without(part), name, args))).toContain(
      "isn't set up",
    );
    for (const [kind, words] of [
      ["denied", "isn't available to this account"],
      ["invalid", "isn't one this site accepts"],
      ["conflict", "copied under changed"],
      ["disabled", "switched off"],
      ["unavailable", "can't be read right now"],
    ])
      expect(
        await refusedOnce({ [part]: { open: gives({ kind }) } }, name, args),
        `${name} ${kind}`,
      ).toContain(words);
    expect(
      body(
        (
          await twice(
            stores({
              [part]: { create: gives(fresh("replayed", { receipt })) },
            }),
            name,
            args,
          )
        ).second,
      ).alreadyCopied,
    ).toBe(true);
    expect(
      await refusedTwice(
        { [part]: { create: gives({ kind: "conflict" }) } },
        name,
        args,
      ),
    ).toContain("copied under changed");
    // An unknown outcome, or an answer past its deadline, is uncertain.
    for (const create of [
      gives({ kind: "unavailable" }),
      gives({ kind: "created", receipt, deadline: 0 }),
    ])
      expect(await refusedTwice({ [part]: { create } }, name, args)).toContain(
        "uncertain",
      );
  }
  await invalid("copy_provided_example", { templateId: "another" });
  await invalid(
    "copy_assignment_submission",
    { attemptId, sequence: 0 },
    { attemptId, sequence: 11 },
    { attemptId: "", sequence: 1 },
    { attemptId, sequence: 1.5 },
  );
});
