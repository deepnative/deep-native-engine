import { expect, it } from "vitest";
import {
  nextReminderOn,
  reminderAllowed,
  reminderEmail,
} from "../../src/invoice-reminders.ts";

// #883 (owner, 4 December 2026): payment reminders by hand.
const document = {
  number: "DN-2026-0007",
  issuedOn: "2026-11-01",
  dueOn: "2026-11-15",
  issuer: "Invented issuer",
  billedTo: "Invented student",
  lines: [{ description: "Invented coaching", amountCents: 20000 }],
  billing: { kind: "one_time" as const },
  currency: "CAD" as const,
  taxCents: 2600,
  paidCents: 2600,
  instructions: "Pay by Interac e-Transfer to invented@example.invalid.",
  sample: false,
};
it("REMIND-01/02 the reminder's subject and sentence, then the invoice's offline payment wording", () => {
  expect(reminderEmail(document, 22600, 20000, "2026-12-04")).toEqual({
    subject: "Reminder: invoice DN-2026-0007",
    text: "Reminder: invoice DN-2026-0007 for CAD 226.00 was due on 15 Nov 2026 and has a balance of CAD 200.00.\n\nPay by Interac e-Transfer to invented@example.invalid. Please put the invoice number DN-2026-0007 in the e-Transfer message or on the cheque. Payment is confirmed after staff records received funds against this invoice.",
  });
  // On the due date itself and before, it "is due".
  for (const today of ["2026-11-15", "2026-11-02"])
    expect(reminderEmail(document, 22600, 20000, today).text).toMatch(
      /^Reminder: invoice DN-2026-0007 for CAD 226\.00 is due on 15 Nov 2026 and has a balance of CAD 200\.00\.\n\n/,
    );
  // An invoice issued before due dates existed names none.
  expect(
    reminderEmail({ ...document, dueOn: undefined }, 22600, 22600, "2026-12-04")
      .text,
  ).toMatch(
    /^Reminder: invoice DN-2026-0007 for CAD 226\.00 has a balance of CAD 226\.00\.\n\n/,
  );
  // A sample says it can't be paid, as its PDF does.
  expect(
    reminderEmail({ ...document, sample: true }, 22600, 20000, "2026-12-04")
      .text,
  ).toContain("This sample cannot be paid.");
});
it("REMIND-03 only a sent, live invoice with a balance due, not refunded in full, of a current student", () => {
  const sent = {
    ownerId: "o",
    totalCents: 1000,
    paidCents: 400,
    voidReason: null,
    delivery: "sent",
  };
  expect(reminderAllowed(sent)).toBe(true);
  expect(reminderAllowed({ ...sent, paidCents: 0, refundedCents: 0 })).toBe(
    true,
  );
  expect(reminderAllowed({ ...sent, refundedCents: 100 })).toBe(true);
  for (const refused of [
    { ...sent, paidCents: 1000 },
    { ...sent, refundedCents: 400 },
    { ...sent, voidReason: "Wrong" },
    { ...sent, delivery: "not_sent" },
    { ...sent, delivery: "sending" },
    { ...sent, delivery: "unconfirmed" },
    { ...sent, ownerId: null },
    { ...sent, ownerId: undefined },
  ])
    expect(reminderAllowed(refused)).toBe(false);
});
it("REMIND-04/05 a sent reminder holds the next one back until 7 days later; others don't", () => {
  const r = (
    on: string,
    outcome: "sent" | "failed" | "unconfirmed" | null,
  ) => ({
    on,
    email: "a@example.invalid",
    outcome,
  });
  expect(nextReminderOn([], "2026-12-04")).toBeNull();
  expect(nextReminderOn([r("2026-12-01", "sent")], "2026-12-04")).toBe(
    "2026-12-08",
  );
  expect(nextReminderOn([r("2026-12-01", "sent")], "2026-12-08")).toBeNull();
  // Across a month end, and the latest sent one counts.
  expect(
    nextReminderOn(
      [r("2026-12-30", "sent"), r("2026-12-02", "sent")],
      "2026-12-31",
    ),
  ).toBe("2027-01-06");
  expect(
    nextReminderOn(
      [
        r("2026-12-04", "failed"),
        r("2026-12-04", "unconfirmed"),
        r("2026-12-04", null),
      ],
      "2026-12-04",
    ),
  ).toBeNull();
});
