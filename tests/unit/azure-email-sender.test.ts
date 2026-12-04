import { beforeEach, expect, it, vi } from "vitest";
const sdk = vi.hoisted(() => ({
  credential: vi.fn(),
  client: vi.fn(),
  beginSend: vi.fn(),
  pollUntilDone: vi.fn(),
}));
vi.mock("@azure/identity", () => ({
  ManagedIdentityCredential: class {
    constructor(options: unknown) {
      sdk.credential(options);
    }
  },
}));
vi.mock("@azure/communication-email", () => ({
  EmailClient: class {
    constructor(...args: unknown[]) {
      sdk.client(...args);
    }
    beginSend = sdk.beginSend;
  },
}));
import {
  azureEmailSender,
  azureInvoiceSender,
} from "../../src/azure-email-sender.ts";
import { invoicePdf } from "../../src/simple-invoice-pdf.ts";
import { pdfText } from "../support/pdf-text.ts";
import { DEEP_NATIVE_INVOICE_ISSUER } from "../../src/invoice-issuer.ts";
import { simpleInvoiceSettings } from "../../src/simple-invoice-config.ts";
// #880: every invoice email carries its PDF; these tests use a stand-in.
const pdf = {
  name: "DN-invented.pdf",
  content: Buffer.from("%PDF-1.3 stand-in"),
};

beforeEach(() => {
  vi.clearAllMocks();
  sdk.beginSend.mockResolvedValue({ pollUntilDone: sdk.pollUntilDone });
  sdk.pollUntilDone.mockResolvedValue({ status: "Succeeded" });
});

it("sends one private sign-in link using only the selected hosted managed identity", async () => {
  const sender = azureEmailSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  );
  await sender.send(
    "member@example.com",
    "https://engine.deepnative.io/email/confirm?code=invented",
  );
  expect(sdk.credential).toHaveBeenCalledExactlyOnceWith({
    clientId: "invented-identity",
  });
  expect(sdk.client).toHaveBeenCalledExactlyOnceWith(
    "https://synthetic.communication.azure.com",
    expect.anything(),
  );
  expect(sdk.beginSend).toHaveBeenCalledExactlyOnceWith(
    {
      senderAddress: "noreply@example.com",
      content: {
        subject: "Your Deep Native Engine sign-in link",
        plainText: expect.stringContaining(
          "https://engine.deepnative.io/email/confirm?code=invented",
        ),
      },
      recipients: { to: [{ address: "member@example.com" }] },
    },
    { abortSignal: expect.any(AbortSignal) },
  );
  expect(sdk.pollUntilDone).toHaveBeenCalledExactlyOnceWith({
    abortSignal: expect.any(AbortSignal),
  });
});

it("EMAIL-DIAG-01 keeps the provider's error code when a send is not confirmed", async () => {
  sdk.pollUntilDone.mockResolvedValue({
    status: "Failed",
    error: { code: "EmailDroppedAllRecipientsSuppressed", message: "private" },
  });
  const sender = azureEmailSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  );
  await expect(
    sender.send("member@example.com", "https://example.com/link"),
  ).rejects.toMatchObject({
    code: "EmailDroppedAllRecipientsSuppressed",
    message: "Email send was not confirmed",
  });
});

it("does not report delivery when the provider does not confirm it", async () => {
  sdk.pollUntilDone.mockResolvedValue({ status: "Failed" });
  await expect(
    azureEmailSender(
      "https://synthetic.communication.azure.com",
      "noreply@example.com",
      "invented-identity",
    ).send("member@example.com", "private-link"),
  ).rejects.toThrow("Email send was not confirmed");
});

it("OFFPUR-02 sends individual course invoices using a separate message from sign-in", async () => {
  const sender = azureInvoiceSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  );
  const doc = {
    number: "DN-invented",
    issuedOn: "2026-10-31",
    issuer: "Invented issuer",
    billedTo: "陳",
    lines: [
      { description: "Course A version 2", amountCents: 1000 },
      { description: "Course B version 1", amountCents: 2001 },
    ],
    billing: { kind: "one_time" as const },
    currency: "CAD" as const,
    taxCents: 390,
    paidCents: 0,
    instructions: "Invented instructions",
    sample: false,
  };
  await sender.send(
    "invented@example.invalid",
    doc,
    "https://example.invalid/account/purchases/invoices/invented",
    pdf,
  );
  const message = sdk.beginSend.mock.calls[0]![0];
  expect(message.recipients).toEqual({
    to: [{ address: "invented@example.invalid" }],
  });
  expect(message.content.subject).toBe("Deep Native invoice DN-invented");
  expect(message.content.plainText).toContain("Total: CAD 33.91");
  expect(message.content.plainText).toContain("Course A version 2: CAD 10.00");
  expect(message.content.plainText).toContain("Bill to: 陳\n");
  expect(message.content.plainText).not.toContain("15 minutes");
  expect(message.content.plainText).toContain("No automatic payment");
  await sender.send(
    "invented@example.invalid",
    { ...doc, sample: true },
    "private-invoice",
    pdf,
  );
  expect(sdk.beginSend.mock.calls[1]![0].content.plainText).toContain(
    "NOT PAYABLE",
  );
  sdk.pollUntilDone.mockResolvedValueOnce({ status: "Failed" });
  await expect(
    sender.send("invented@example.invalid", doc, "private-invoice", pdf),
  ).rejects.toThrow("not confirmed");
  sdk.beginSend.mockRejectedValueOnce(Error("Provider unavailable"));
  await expect(
    sender.send("invented@example.invalid", doc, "private-invoice", pdf),
  ).rejects.toThrow("Provider unavailable");
});

it("NOACCOUNT-01 tells an address with no account how to start, without a sign-in link", async () => {
  const sender = azureEmailSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  );
  await sender.sendNoAccount!(
    "new@example.com",
    "https://engine.deepnative.io/",
  );
  const message = sdk.beginSend.mock.calls[0]![0];
  expect(message.recipients).toEqual({ to: [{ address: "new@example.com" }] });
  expect(message.content.subject).toBe(
    "No Deep Native Engine account uses this email yet",
  );
  expect(message.content.plainText).toContain("https://engine.deepnative.io/");
  expect(message.content.plainText).toContain("My account");
  expect(message.content.plainText).not.toContain("/email/confirm");
  sdk.pollUntilDone.mockResolvedValue({ status: "Failed" });
  await expect(
    sender.sendNoAccount!("new@example.com", "https://engine.deepnative.io/"),
  ).rejects.toThrow("Email send was not confirmed");
});

it("ISSUER-06 names the issuer, HST registration and HST amount in a configured invoice email", async () => {
  await azureInvoiceSender(
    "https://invented.example.invalid",
    "DoNotReply@invented.example.invalid",
    "00000000-0000-4000-8000-000000000000",
  ).send(
    "learner@example.invalid",
    {
      number: "DN-invented",
      issuedOn: "2026-11-09",
      issuer: "Deep Native Inc. · Ontario, Canada",
      billedTo: "Invented learner",
      lines: [{ description: "Invented course", amountCents: 10000 }],
      billing: { kind: "one_time" },
      currency: "CAD",
      taxCents: 1300,
      paidCents: 0,
      instructions:
        "Pay by Interac e-Transfer to info@deepnative.io or by cheque to Deep Native Inc.",
      sample: false,
      tax: {
        label: "HST",
        registration: "713254472RT0001",
        rateBasisPoints: 1300,
      },
    },
    "https://engine.example.invalid/account/purchases/invoices/x",
    pdf,
  );
  const text = sdk.beginSend.mock.calls[0]![0].content.plainText as string;
  expect(text).toContain("From: Deep Native Inc. · Ontario, Canada");
  expect(text).toContain("HST registration number 713254472RT0001");
  expect(text).toContain("HST (13%): CAD 13.00");
  expect(text).toContain("Total: CAD 113.00");
});

it("RECIPIENT-05 adds an optional company to the invoice email's Bill to line", async () => {
  const sender = azureInvoiceSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  );
  await sender.send(
    "invented@example.invalid",
    {
      number: "DN-invented",
      issuedOn: "2026-10-31",
      issuer: "Invented issuer",
      billedTo: "陳",
      billedToCompany: "Invented Co",
      lines: [{ description: "Coaching", amountCents: 1000 }],
      billing: { kind: "one_time" },
      currency: "CAD",
      taxCents: 0,
      paidCents: 0,
      instructions: "Invented instructions",
      sample: true,
    },
    "private-invoice",
    pdf,
  );
  expect(sdk.beginSend.mock.calls.at(-1)![0].content.plainText).toContain(
    "Bill to: 陳 · Invented Co\n",
  );
});

it("MAILPDF-01 attaches the invoice PDF as application/pdf and keeps the plain-text body", async () => {
  const doc = {
    number: "INV-0042",
    issuedOn: "2026-11-30",
    terms: "net_15" as const,
    dueOn: "2026-12-15",
    issuer: "Invented issuer",
    billedTo: "Invented learner",
    lines: [{ description: "Invented course", amountCents: 10000 }],
    billing: { kind: "one_time" as const },
    currency: "CAD" as const,
    taxCents: 1300,
    paidCents: 0,
    instructions: "Invented instructions",
    sample: false,
  };
  const content = await invoicePdf(doc);
  await azureInvoiceSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  ).send("learner@example.invalid", doc, "private-invoice", {
    name: "INV-0042.pdf",
    content,
  });
  const message = sdk.beginSend.mock.calls[0]![0];
  expect(message.attachments).toEqual([
    {
      name: "INV-0042.pdf",
      contentType: "application/pdf",
      contentInBase64: content.toString("base64"),
    },
  ]);
  const attached = pdfText(
    Buffer.from(message.attachments[0].contentInBase64, "base64"),
  );
  expect(attached).toContain("# INV-0042");
  expect(attached).toContain("Total CAD 113.00");
  expect(message.content.plainText).toContain("Total: CAD 113.00");
  expect(message.content).not.toHaveProperty("html");
});

it("MAILPDF-05 the email body and the attached PDF carry the payment instructions exactly, configured and sample", async () => {
  const sender = azureInvoiceSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  );
  for (const [instructions, sample] of [
    [DEEP_NATIVE_INVOICE_ISSUER.instructions, false],
    [
      simpleInvoiceSettings({ DNE_INVOICE_MODE: "sample" }, false)!
        .instructions,
      true,
    ],
  ] as const) {
    const doc = {
      number: sample ? "SAMPLE-0001" : "INV-0001",
      issuedOn: "2026-11-30",
      issuer: "Invented issuer",
      billedTo: "Invented learner",
      lines: [{ description: "Invented course", amountCents: 10000 }],
      billing: { kind: "one_time" as const },
      currency: "CAD" as const,
      taxCents: 0,
      paidCents: 0,
      instructions,
      sample,
    };
    await sender.send("learner@example.invalid", doc, "private-invoice", {
      name: `${doc.number}.pdf`,
      content: await invoicePdf(doc),
    });
    const message = sdk.beginSend.mock.calls.at(-1)![0];
    expect(message.content.plainText).toContain(`\n\n${instructions}\n\n`);
    expect(
      pdfText(Buffer.from(message.attachments[0].contentInBase64, "base64")),
    ).toContain(`Offline payment ${instructions}`);
  }
  expect(sdk.beginSend.mock.calls.at(0)![0].content.plainText).toContain(
    "Pay by Interac e-Transfer to info@deepnative.io or by cheque to Deep Native Inc.",
  );
  expect(sdk.beginSend.mock.calls.at(-1)![0].content.plainText).toContain(
    "Sample invoice only. Do not send money.",
  );
});

it("REMIND-01/05 a payment reminder has its own subject and text with the same PDF; a refused one is known not sent", async () => {
  const sender = azureInvoiceSender(
    "https://synthetic.communication.azure.com",
    "noreply@example.com",
    "invented-identity",
  );
  const doc = {
    number: "DN-2026-0007",
    issuedOn: "2026-11-01",
    issuer: "Invented issuer",
    billedTo: "Invented student",
    lines: [{ description: "Invented coaching", amountCents: 1000 }],
    billing: { kind: "one_time" as const },
    currency: "CAD" as const,
    taxCents: 0,
    paidCents: 0,
    instructions: "Invented instructions",
    sample: false,
  };
  const reminder = {
    subject: "Reminder: invoice DN-2026-0007",
    text: "Reminder: invoice DN-2026-0007 for CAD 10.00 has a balance of CAD 10.00.\n\nInvented instructions",
  };
  await sender.send("invented@example.invalid", doc, "private", pdf, reminder);
  const message = sdk.beginSend.mock.calls[0]![0];
  expect(message.content).toEqual({
    subject: reminder.subject,
    plainText: reminder.text,
  });
  expect(message.attachments).toEqual([
    {
      name: pdf.name,
      contentType: "application/pdf",
      contentInBase64: pdf.content.toString("base64"),
    },
  ]);
  // Failed or cancelled: known not sent. Anything else: not known.
  for (const [status, notSent] of [
    ["Failed", true],
    ["Canceled", true],
    ["Running", false],
  ] as const) {
    sdk.pollUntilDone.mockResolvedValueOnce({ status });
    await expect(
      sender.send("invented@example.invalid", doc, "private", pdf, reminder),
    ).rejects.toMatchObject({ notSent });
  }
});
