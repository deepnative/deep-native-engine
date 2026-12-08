import { randomUUID } from "node:crypto";
import {
  ASSIGNMENT_CONSENT_TEXT,
  ASSIGNMENT_CONSENT_VERSION,
  type AssignmentEvidenceInstruction,
} from "./assignment-evidence-values.ts";
import type { AssignmentEvidenceStore } from "./assignment-evidence.ts";
import {
  EVIDENCE_NAME_HELP,
  validEvidenceName,
  type EvidenceStore,
  type OwnedEvidence,
} from "./evidence.ts";
import type { LocalAiConsentStore } from "./local-ai-consent.ts";
import type { ToolResult } from "./mcp-protocol.ts";
import type * as Reads from "./mcp-tools.ts";
import type * as Writes from "./mcp-write-tools.ts";
import type { Outcome, Prepared, WriteTool } from "./mcp-write-tools.ts";
import {
  PREPARED_SAMPLES,
  type PreparedInstruction,
} from "./prepared-sample-values.ts";
import type { PreparedSampleStore } from "./prepared-samples.ts";
import { refusal, type UploadAdmissionStore } from "./upload-admission.ts";

/**
 * #971 (slice 20 of #915; owner, 8 December 2026): what a student's agent,
 * holding a key that can make changes, changes on Private evidence: saving a
 * text sample or a revision, the private review queue, deleting, simulation
 * permissions and runs, and the two kinds of copy. Each tool reads what the
 * form shows, then calls the store method the form calls as the key's owner,
 * so ownership, the safety state, consent and limits are the stores' own
 * checks. No tool takes a member reference.
 *
 * Every form here that asks for a tick takes two calls, and the first states
 * what the tick says. A save or a copy counts against the same upload
 * admission limits as the form. The request key a copy carries is made on the
 * first call and kept with the confirmation code, so one confirmation makes
 * at most one copy.
 */
export interface EvidenceChangeStores {
  privateEvidence?: {
    evidence: Pick<
      EvidenceStore,
      "owned" | "upload" | "submitForReview" | "revokePrivateReview" | "remove"
    >;
    uploadAdmission?: Pick<UploadAdmissionStore, "admit">;
    simulations: Pick<
      LocalAiConsentStore,
      "list" | "grant" | "withdraw" | "enqueue" | "enqueueMetered" | "run"
    >;
    /** Present only where provided examples are switched on. */
    preparedSamples?: Pick<PreparedSampleStore, "open" | "create">;
    /** Present only where assignment copies are switched on. */
    assignmentEvidence?: Pick<AssignmentEvidenceStore, "open" | "create">;
  };
}
export type EvidenceWriteKit = Pick<typeof Reads, "data" | "refused"> &
  Pick<typeof Writes, "CODE" | "TWO_CALLS" | "changing">;
type Args = Record<string, unknown>;
type Write<B> = WriteTool<B, EvidenceChangeStores>;
type Private = NonNullable<EvidenceChangeStores["privateEvidence"]>;
type Property = { type: string; description: string; enum?: string[] };

const says = (text: string): ToolResult => ({
  isError: true,
  content: [{ type: "text", text }],
});
const explained = (text: string): Outcome => ({ kind: "explained", text });
const ready = (value: Record<string, unknown>): Outcome => ({
  kind: "ready",
  value,
});
/** A reference: short and not empty. */
const ref = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 100;
/** A store's ready answer has to be used before its own deadline. */
const current = (result: { deadline: number }) =>
  Number.isFinite(result.deadline) && performance.now() < result.deadline;

const SAMPLE_MAX = 4000;
const NO_SAMPLE = "Only one of your own evidence samples can be changed.";
const WAITS =
  "It waits for the site's safety check. Until that passes it can't be downloaded, sent for review, revised or used in a simulation; list_evidence shows its state.";
const NOT_SAVED =
  "Nothing was saved: this text sample could not be saved. Check its title and contents.";
const NOT_ELIGIBLE =
  "Nothing was changed: this sample is not eligible for the review queue. Read list_evidence for its safety state, consent and whether it was already sent.";
const NO_PERMISSION =
  "Nothing was changed: that simulation permission is no longer available. Read list_ai_simulations.";
const NO_SIMULATION =
  "Nothing was queued: refresh list_ai_simulations and check the permission on this exact version. Simulations may be paused on this site.";
const TOO_MANY =
  "Nothing was queued: you already have 3 unfinished AI requests. Try again once one finishes.";
const COPY_FAILED: Record<string, string> = {
  denied: "Nothing was copied: this isn't available to this account.",
  invalid: "Nothing was copied: that request isn't one this site accepts.",
  conflict:
    "Nothing was copied: the source or the wording it is copied under changed. Call the tool again from its first call.",
  disabled:
    "Nothing was copied: this kind of copy is switched off on this site.",
};

const TEXT = {
  name: {
    type: "string",
    description: `The sample's title. ${EVIDENCE_NAME_HELP}`,
  },
  text: {
    type: "string",
    description: "The sample's text, up to 4,000 characters.",
  },
  rightsConfirmed: {
    type: "string",
    description:
      '"yes": the student created this sample or has the rights to it.',
    enum: ["yes"],
  },
  privateReview: {
    type: "string",
    description:
      '"yes": the student allows this sample to be used for private review.',
    enum: ["yes"],
  },
};
const EVIDENCE = {
  evidenceId: {
    type: "string",
    description: "The sample's id, from list_evidence.",
  },
};
const RECEIPT = {
  receiptId: {
    type: "string",
    description: "The permission's `receiptId`, from list_ai_simulations.",
  },
};

interface Upload {
  name: string;
  text: string;
  revisesId?: string;
}
/** The form's checks on a text sample, or what the form says. */
const sample = (args: Args): Upload | ToolResult => {
  if (typeof args.name !== "string" || !validEvidenceName(args.name))
    return says(
      `Nothing was saved. Check the sample title. ${EVIDENCE_NAME_HELP}`,
    );
  if (
    typeof args.text !== "string" ||
    !args.text.trim() ||
    args.text.length > SAMPLE_MAX ||
    args.rightsConfirmed !== "yes" ||
    args.privateReview !== "yes"
  )
    return says(
      'Nothing was saved: enter text of up to 4,000 characters, and pass rightsConfirmed and privateReview as "yes" to confirm the student\'s rights and private-review consent.',
    );
  return { name: args.name, text: args.text };
};
/** The page's rule for which sample can take a revision. */
const revisable = (item: OwnedEvidence) =>
  item.mediaType === "text/plain" &&
  item.quarantineState === "clean" &&
  item.privateReviewAllowed &&
  (item.submissionStatus === "queued" ||
    item.submissionStatus === "reviewed") &&
  !item.hasRevision &&
  item.revisionNumber < 20;

/** What a student's key that can make changes may do on Private evidence. */
export function evidenceWrites({
  data,
  refused,
  CODE,
  TWO_CALLS,
  changing,
}: EvidenceWriteKit): Write<unknown>[] {
  /** One tool: its schema and its types come from the same properties. */
  const define = <B>(
    name: string,
    title: string,
    description: string,
    properties: Record<string, Property>,
    required: string[],
    how: { twoStep: boolean; erases?: boolean },
    prepare: (
      found: Private,
      token: string,
      args: Args,
    ) => Promise<Prepared<B>>,
    apply: (found: Private, token: string, bound: B) => Promise<Outcome>,
  ): Write<unknown> => {
    const item: Write<B> = {
      name,
      title,
      description: how.twoStep ? `${description} ${TWO_CALLS}` : description,
      inputSchema: {
        type: "object",
        properties: how.twoStep ? { ...properties, ...CODE } : properties,
        required,
        additionalProperties: false,
      },
      annotations: changing(how.erases === true),
      twoStep: how.twoStep,
      types: Object.fromEntries(
        Object.entries(properties).map(([key, property]) => [
          key,
          property.type as "string" | "integer",
        ]),
      ),
      prepare: async (stores, token, args) =>
        stores.privateEvidence
          ? prepare(stores.privateEvidence, token, args)
          : refused("not-set-up"),
      apply: (stores, token, bound) =>
        apply(stores.privateEvidence!, token, bound),
    };
    return item as unknown as Write<unknown>;
  };
  /** One of the owner's samples, as Private evidence lists it. */
  const owned = async (found: Private, token: string, args: Args) =>
    ref(args.evidenceId)
      ? ((await found.evidence.owned(token)).find(
          (item) => item.id === args.evidenceId,
        ) ?? says(NO_SAMPLE))
      : refused("invalid");
  /** Runs a save or a copy inside the same admission the form takes. */
  const admitted = async (
    found: Private,
    token: string,
    save: () => Promise<Outcome>,
  ): Promise<Outcome> => {
    const admission = await found.uploadAdmission?.admit(token);
    if (admission && admission.kind !== "admitted")
      return explained(`Nothing was saved. ${refusal(admission).action}`);
    try {
      return await save();
    } finally {
      await admission?.release();
    }
  };
  const upload = (found: Private, token: string, bound: Upload) =>
    admitted(found, token, async () => {
      const saved = await found.evidence.upload(token, {
        name: bound.name,
        mediaType: "text/plain",
        data: Buffer.from(bound.text),
        consent: {
          rightsConfirmed: true,
          privateReview: true,
          communityPublication: false,
        },
        ...(bound.revisesId ? { revisesId: bound.revisesId } : {}),
      });
      return saved.kind === "created"
        ? ready({ evidenceId: saved.id, state: saved.state, next: WAITS })
        : explained(
            saved.kind === "denied"
              ? "Nothing was saved: private evidence is unavailable to this account right now."
              : bound.revisesId
                ? "Nothing was saved. The original or its eligibility may have changed; read list_evidence before trying again."
                : NOT_SAVED,
          );
    });
  /** The owner's permission with that receipt, as the simulation page lists it. */
  /** A working permission. A withdrawn one is listed without its receipt. */
  const permission = async (found: Private, token: string, args: Args) =>
    ref(args.receiptId)
      ? ((await found.simulations.list(token)).find(
          (choice) => choice.receiptId === args.receiptId,
        ) ?? says(NO_PERMISSION))
      : refused("invalid");
  const queued = (
    result: Awaited<ReturnType<LocalAiConsentStore["enqueue"]>>,
  ): Outcome =>
    result.kind === "queued"
      ? ready({ jobId: result.jobId, queued: true })
      : explained(
          result.kind === "limit_reached"
            ? TOO_MANY
            : result.kind === "ceiling_reached"
              ? "Nothing was queued: the test spending ceiling has no room for this request. No test request was held and no provider was contacted."
              : NO_SIMULATION,
        );
  /** A copy's answer: the receipt, or the store's reason. */
  const copied = (
    result:
      | {
          kind: "created" | "replayed";
          receipt: { receiptId: string; evidenceId: string | null };
          deadline: number;
        }
      | { kind: string },
  ): Outcome =>
    "receipt" in result
      ? current(result)
        ? ready({
            evidenceId: result.receipt.evidenceId,
            receiptId: result.receipt.receiptId,
            alreadyCopied: result.kind === "replayed",
          })
        : { kind: "unavailable" }
      : COPY_FAILED[result.kind]
        ? explained(COPY_FAILED[result.kind]!)
        : { kind: "unavailable" };
  const uncopied = (kind: string) =>
    COPY_FAILED[kind] ? says(COPY_FAILED[kind]) : refused("unavailable");

  return [
    define<Upload>(
      "save_evidence_text",
      "Save a private text sample",
      "Save a new private text sample, as Save private text sample does on Private evidence. Only text: images and PDFs are added in the browser. A saved sample waits for the site's safety check before anything else can be done with it.",
      TEXT,
      ["name", "text", "rightsConfirmed", "privateReview"],
      { twoStep: true },
      async (_found, _token, args) => {
        const made = sample(args);
        if ("content" in made) return made;
        return {
          summary: {
            name: made.name,
            text: made.text,
            confirms:
              "I created this sample or have the rights to it, and I explicitly allow it to be used for private review.",
            next: WAITS,
          },
          bound: made,
        };
      },
      upload,
    ),
    define<Upload>(
      "revise_evidence",
      "Save a revision of a sample",
      "Save a revised version of one of the student's text samples, as Save revision does. Only a clean text sample that was sent for review, allows private review and has no revision yet can be revised. The revision is a new sample and waits for the safety check.",
      { ...EVIDENCE, ...TEXT },
      ["evidenceId", "name", "text", "rightsConfirmed", "privateReview"],
      { twoStep: true },
      async (found, token, args) => {
        const parent = await owned(found, token, args);
        if ("content" in parent) return parent;
        if (!revisable(parent))
          return says(
            "Nothing was saved: this sample cannot be revised. A revision needs a clean text sample that allows private review, was sent for review and has no revision yet.",
          );
        const made = sample(args);
        if ("content" in made) return made;
        return {
          summary: {
            revises: { evidenceId: parent.id, name: parent.name },
            name: made.name,
            text: made.text,
            confirms:
              "I created this revision or have the rights to it, and I explicitly allow it to be used for private review.",
            next: WAITS,
          },
          bound: { ...made, revisesId: parent.id },
        };
      },
      upload,
    ),
    define<{ evidenceId: string }>(
      "send_evidence_for_review",
      "Send a sample for private review",
      "Put one clean sample in the private review queue, as Queue for review consideration does. No qualified reviewer or response time is promised.",
      EVIDENCE,
      ["evidenceId"],
      { twoStep: true },
      async (found, token, args) => {
        const item = await owned(found, token, args);
        if ("content" in item) return item;
        if (item.submissionStatus === "queued")
          return data({
            changed: false,
            alreadyQueued: true,
            evidenceId: item.id,
          });
        if (item.quarantineState !== "clean" || !item.privateReviewAllowed)
          return says(NOT_ELIGIBLE);
        return {
          summary: {
            evidenceId: item.id,
            name: item.name,
            confirms:
              "I understand that no qualified reviewer is assigned and no response time is promised.",
          },
          bound: { evidenceId: item.id },
        };
      },
      async (found, token, { evidenceId }) =>
        (await found.evidence.submitForReview(token, evidenceId))
          ? ready({ evidenceId, queued: true })
          : explained(NOT_ELIGIBLE),
    ),
    define<{ evidenceId: string }>(
      "stop_evidence_review_access",
      "Stop private-review access to a sample",
      "Withdraw the student's private-review consent for one sample, as Revoke review consent does. A queued submission is withdrawn. It can't be given again for this sample.",
      EVIDENCE,
      ["evidenceId"],
      { twoStep: true },
      async (found, token, args) => {
        const item = await owned(found, token, args);
        if ("content" in item) return item;
        if (!item.privateReviewAllowed)
          return data({
            changed: false,
            alreadyStopped: true,
            evidenceId: item.id,
          });
        return {
          summary: {
            evidenceId: item.id,
            name: item.name,
            ends: "Private-review access to this sample stops and a queued submission is withdrawn. Consent can't be given again for this sample.",
          },
          bound: { evidenceId: item.id },
        };
      },
      async (found, token, { evidenceId }) =>
        (await found.evidence.revokePrivateReview(token, evidenceId))
          ? ready({ evidenceId, reviewAccessStopped: true })
          : explained(`Nothing was changed. ${NO_SAMPLE}`),
    ),
    define<{ evidenceId: string }>(
      "delete_evidence",
      "Delete a sample",
      "Delete one of the student's samples, as Delete sample does: the file and what was derived from it.",
      EVIDENCE,
      ["evidenceId"],
      { twoStep: true, erases: true },
      async (found, token, args) => {
        const item = await owned(found, token, args);
        if ("content" in item) return item;
        return {
          summary: {
            evidenceId: item.id,
            name: item.name,
            ends: "This sample and what was derived from it are deleted. It can't be restored.",
          },
          bound: { evidenceId: item.id },
        };
      },
      async (found, token, { evidenceId }) =>
        (await found.evidence.remove(token, evidenceId))
          ? ready({ evidenceId, deleted: true })
          : explained(`Nothing was deleted. ${NO_SAMPLE}`),
    ),

    define<{ evidenceId: string }>(
      "permit_ai_simulation",
      "Permit a simulated AI run on a sample",
      "Give the student's permission for a simulated AI run on one exact clean sample version, as Grant simulation permission does. It is a simulation: no live AI provider is contacted.",
      EVIDENCE,
      ["evidenceId"],
      { twoStep: true },
      async (found, token, args) => {
        if (!ref(args.evidenceId)) return refused("invalid");
        const choice = (await found.simulations.list(token)).find(
          (item) => item.evidenceId === args.evidenceId && !item.sourceDeleted,
        );
        if (!choice || choice.retired)
          return says(
            "Nothing was changed: only a current, clean sample of yours can be used in a simulation. Read list_ai_simulations.",
          );
        if (choice.receiptId && !choice.withdrawnAt)
          return data({
            changed: false,
            alreadyPermitted: true,
            receiptId: choice.receiptId,
          });
        return {
          summary: {
            evidenceId: choice.evidenceId,
            name: choice.name,
            revisionNumber: choice.revisionNumber,
            confirms:
              "I permit this exact sample version to be used for a simulated AI run on this site. No live AI provider is contacted.",
          },
          bound: { evidenceId: choice.evidenceId },
        };
      },
      async (found, token, { evidenceId }) => {
        const granted = await found.simulations.grant(token, evidenceId);
        return granted.kind === "granted"
          ? ready({ evidenceId, receiptId: granted.receiptId })
          : explained(
              "Nothing was changed: check the sample's current version and safety state (list_evidence).",
            );
      },
    ),
    define<{ receiptId: string }>(
      "withdraw_ai_simulation_permission",
      "Withdraw a simulation permission",
      "Withdraw the student's permission for simulated AI runs on a sample version, as Withdraw permission does. A simulation that hasn't started is cancelled.",
      RECEIPT,
      ["receiptId"],
      { twoStep: true },
      async (found, token, args) => {
        const choice = await permission(found, token, args);
        if ("content" in choice) return choice;
        return {
          summary: {
            receiptId: choice.receiptId,
            name: choice.name,
            ends: "The permission ends. A simulation that hasn't started is cancelled, and a held test request is given back.",
          },
          bound: { receiptId: choice.receiptId! },
        };
      },
      async (found, token, { receiptId }) =>
        (await found.simulations.withdraw(token, receiptId))
          ? ready({ receiptId, withdrawn: true })
          : explained(NO_PERMISSION),
    ),
    define<{ receiptId: string }>(
      "queue_ai_simulation",
      "Queue a simulation",
      "Queue one simulated AI run under a permission the student gave, as Queue simulation does. It uses no test request. It counts toward the student's 3 unfinished AI requests.",
      RECEIPT,
      ["receiptId"],
      { twoStep: false },
      async (_found, _token, args) =>
        ref(args.receiptId)
          ? { summary: {}, bound: { receiptId: args.receiptId } }
          : refused("invalid"),
      async (found, token, { receiptId }) =>
        queued(await found.simulations.enqueue(token, receiptId, receiptId)),
    ),
    define<{ receiptId: string; key: string }>(
      "queue_metered_ai_simulation",
      "Queue a simulation that uses a test request",
      "Queue one simulated AI run that holds one of the student's existing test requests, as Use one test request does. The request is used when the simulation runs and given back if the permission is withdrawn first.",
      RECEIPT,
      ["receiptId"],
      { twoStep: true },
      async (found, token, args) => {
        const choice = await permission(found, token, args);
        if ("content" in choice) return choice;
        return {
          summary: {
            receiptId: choice.receiptId,
            name: choice.name,
            confirms:
              "Use one of my existing test requests for this simulation. No live AI provider is contacted.",
          },
          bound: { receiptId: choice.receiptId!, key: randomUUID() },
        };
      },
      async (found, token, { receiptId, key }) =>
        queued(await found.simulations.enqueueMetered(token, receiptId, key)),
    ),
    define<{ jobId: string }>(
      "run_ai_simulation",
      "Run a queued simulation",
      "Run one queued simulation, as Run simulation does. The answer is produced by the site's own deterministic simulation: no live AI provider is contacted.",
      {
        jobId: {
          type: "string",
          description: "The queued simulation's id, from list_ai_simulations.",
        },
      },
      ["jobId"],
      { twoStep: false },
      async (_found, _token, args) =>
        ref(args.jobId)
          ? { summary: {}, bound: { jobId: args.jobId } }
          : refused("invalid"),
      async (found, token, { jobId }) => {
        const result = await found.simulations.run(token, jobId);
        return result.kind === "completed"
          ? ready({ jobId, status: result.status ?? "completed" })
          : explained(
              result.kind === "ceiling_reached"
                ? "Nothing was sent to the provider. The test request stays reserved and can run when there is room, or withdraw the permission to get it back."
                : result.kind === "unavailable"
                  ? "The simulation didn't run: simulations may be paused, or this attempt failed. It will not retry automatically. No live AI provider was contacted. Read list_ai_simulations."
                  : "Nothing was run: that isn't a queued simulation of yours. No live AI provider was contacted.",
            );
      },
    ),

    define<PreparedInstruction>(
      "copy_provided_example",
      "Copy a provided example into evidence",
      "Copy one of the site's provided invented examples into the student's private evidence, as Choose a provided example does. The copy is ready at once and allows private review.",
      {
        templateId: {
          type: "string",
          description: "Which provided example.",
          enum: PREPARED_SAMPLES.map((item) => item.id),
        },
      },
      ["templateId"],
      { twoStep: true },
      async (found, token, args) => {
        const template = PREPARED_SAMPLES.find(
          (item) => item.id === args.templateId,
        );
        if (!template) return refused("invalid");
        if (!found.preparedSamples) return refused("not-set-up");
        const open = await found.preparedSamples.open(token);
        if (open.kind !== "ready") return uncopied(open.kind);
        return {
          summary: {
            templateId: template.id,
            name: template.name,
            text: template.text,
            confirms:
              "Copy this provided invented example into my private evidence, and allow the copy to be used for private review.",
          },
          bound: {
            operationId: randomUUID(),
            templateId: template.id,
            templateVersion: template.version,
            templateDigest: template.digest,
            providedExample: true,
            privateReview: true,
          },
        };
      },
      async (found, token, bound) =>
        admitted(found, token, async () =>
          copied(await found.preparedSamples!.create(token, bound)),
        ),
    ),
    define<AssignmentEvidenceInstruction>(
      "copy_assignment_submission",
      "Copy a submitted assignment version into evidence",
      "Make a private feedback copy of one submitted assignment version in the student's evidence, as Create private feedback copy does. Review is requested separately (send_evidence_for_review).",
      {
        attemptId: {
          type: "string",
          description: "The attempt's id, from list_assignment_attempts.",
        },
        sequence: {
          type: "integer",
          description: "The submission's number in the attempt, 1 to 10.",
        },
      },
      ["attemptId", "sequence"],
      { twoStep: true },
      async (found, token, args) => {
        if (
          !ref(args.attemptId) ||
          !Number.isSafeInteger(args.sequence) ||
          (args.sequence as number) < 1 ||
          (args.sequence as number) > 10
        )
          return refused("invalid");
        if (!found.assignmentEvidence) return refused("not-set-up");
        const open = await found.assignmentEvidence.open(
          token,
          args.attemptId,
          args.sequence as number,
        );
        if (open.kind !== "ready") return uncopied(open.kind);
        const { source } = open;
        return {
          summary: {
            attemptId: source.attemptId,
            sequence: source.sequence,
            title: source.title,
            text: source.response,
            confirms: ASSIGNMENT_CONSENT_TEXT,
          },
          bound: {
            operationId: randomUUID(),
            attemptId: source.attemptId,
            sequence: source.sequence,
            contentId: source.contentId,
            contentVersion: source.contentVersion,
            rubricVersion: source.rubricVersion,
            sourceSha256: source.sourceSha256,
            privateReview: true,
            consentVersion: ASSIGNMENT_CONSENT_VERSION,
          },
        };
      },
      async (found, token, bound) =>
        admitted(found, token, async () =>
          copied(await found.assignmentEvidence!.create(token, bound)),
        ),
    ),
  ];
}
