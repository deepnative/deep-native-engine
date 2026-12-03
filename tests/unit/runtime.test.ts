import { EventEmitter } from "node:events";
import type { AddressInfo } from "node:net";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, it, expect, vi } from "vitest";
const doubles = vi.hoisted(() => ({
  end: vi.fn(),
  migrate: vi.fn(),
  seed: vi.fn(),
  listen: vi.fn(),
  app: vi.fn(),
  recover: vi.fn(),
  azureStorage: vi.fn(),
  pool: undefined as EventEmitter | undefined,
  poolOptions: {} as Record<string, unknown>,
  databasePassword: vi.fn(),
  emailSender: vi.fn(),
  invoiceSender: vi.fn(),
  invoiceStore: vi.fn(),
  generateInvoices: vi.fn(),
  memberEmail: vi.fn(),
  signOut: vi.fn(),
  removeExpired: vi.fn(),
  launchCleanup: vi.fn(),
}));
vi.mock("../../src/invoice-retention.ts", () => ({
  invoiceRetention: () => ({
    removeExpired: doubles.removeExpired,
    retainedUntil: vi.fn(),
  }),
  RETENTION_FIRST_SWEEP_MS: 0,
  RETENTION_SWEEP_INTERVAL_MS: 60 * 60 * 1000,
}));
vi.mock("../../src/azure-email-sender.ts", () => ({
  azureEmailSender: doubles.emailSender,
  azureInvoiceSender: doubles.invoiceSender,
}));
vi.mock("../../src/simple-invoice-store.ts", () => ({
  simpleInvoiceStore: doubles.invoiceStore,
}));
vi.mock("../../src/member-email-access.ts", () => ({
  memberEmailAccess: doubles.memberEmail,
  signOutMember: doubles.signOut,
}));
vi.mock("../../src/azure-object-storage.ts", () => ({
  azureObjectStorage: doubles.azureStorage,
}));
vi.mock("../../src/azure-database.ts", () => ({
  azureDatabasePassword: doubles.databasePassword,
}));
vi.mock("pg", async () => {
  const { EventEmitter } = await import("node:events");
  return {
    Pool: class extends EventEmitter {
      constructor(options: Record<string, unknown>) {
        super();
        doubles.poolOptions = options;
        doubles.pool = this;
      }
      end = doubles.end;
    },
  };
});
vi.mock("../../src/store.ts", () => ({
  migrate: doubles.migrate,
  store: vi.fn(),
}));
vi.mock("../../src/app.ts", () => ({
  app: doubles.app,
}));
vi.mock("../../src/catalog.ts", () => ({
  catalogStore: vi.fn(),
  seedDraftPack: doubles.seed,
}));
vi.mock("../../src/launch-cleanup.ts", () => ({
  launchCleanupAtStart: doubles.launchCleanup,
}));
vi.mock("../../src/deletion-recovery.ts", () => ({
  recoverPendingMemberDeletions: doubles.recover,
}));
import { evidenceCapabilityClock, start } from "../../src/runtime.ts";
const env = {
  DNE_DATABASE_URL:
    "postgresql://localhost/dne_test_0123456789abcdef0123456789abcdef",
  DNE_PORT: "4567",
  DNE_APP_MODE: "test",
};
const hostedEnv = {
  ...env,
  DNE_APP_MODE: "demo",
  DNE_PUBLIC_ORIGIN: "https://engine.deepnative.io",
  DNE_DATABASE_URL:
    "postgresql://member:secret@database.postgres.database.azure.com/engine?sslmode=verify-full",
  DNE_AZURE_BLOB_ACCOUNT_URL: "https://enginefiles.blob.core.windows.net",
  DNE_AZURE_BLOB_CONTAINER: "private-evidence",
  DNE_AZURE_MANAGED_IDENTITY_CLIENT_ID: "be45b9bd-d4b8-4a5c-bc6a-4feb40f9ea3c",
};
it("ATTEND-08 runtime attendance creation requires actual local staff entry alongside its explicit flag", async () => {
  server();
  const running = await start({
    ...env,
    DNE_EVENT_ATTENDANCE: "enabled",
    DNE_EVENT_REGISTRATION: "enabled",
    DNE_LOCAL_STAFF_ENTRY: "disabled",
  });
  try {
    const options = doubles.app.mock.calls[0]![1];
    await options.memberSignOut("a".repeat(64), true);
    expect(doubles.signOut).toHaveBeenCalledWith(
      expect.anything(),
      "a".repeat(64),
      true,
    );
    expect(
      await options.eventAttendance.checkPermission("b".repeat(64), {
        registrationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        administratorId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      }),
    ).toEqual({ kind: "denied" });
  } finally {
    await running.close();
  }
});
beforeEach(() => {
  vi.clearAllMocks();
  doubles.app.mockImplementation(() => ({ listen: doubles.listen }));
  doubles.end.mockResolvedValue(undefined);
  doubles.invoiceStore.mockReturnValue({
    generateScheduled: doubles.generateInvoices,
  });
  doubles.generateInvoices.mockResolvedValue({
    kind: "ready",
    value: { created: 0 },
  });
  doubles.invoiceSender.mockReturnValue({ send: vi.fn() });
  doubles.migrate.mockResolvedValue(undefined);
  doubles.removeExpired.mockResolvedValue(0);
  doubles.seed.mockResolvedValue(12);
  doubles.azureStorage.mockReturnValue({
    requiresWriteRecovery: true,
    put: vi.fn(),
    get: vi.fn(),
    remove: vi.fn(),
  });
  doubles.recover.mockResolvedValue({
    examined: 0,
    completed: 0,
    failed: 0,
    nextCursor: null,
  });
});
it("HOSTED-01/03 retains the public HTTPS address after binding and selects only configured Azure objects", async () => {
  server();
  const settings = hostedEnv;
  const running = await start(settings);
  try {
    expect(running.origin).toBe(settings.DNE_PUBLIC_ORIGIN);
    expect(doubles.app.mock.calls[0]![1].origin).toBe(
      settings.DNE_PUBLIC_ORIGIN,
    );
    expect(doubles.app.mock.calls[0]![1].hostedOrigin).toBe(
      settings.DNE_PUBLIC_ORIGIN,
    );
    expect(doubles.azureStorage).toHaveBeenCalledExactlyOnceWith({
      origin: settings.DNE_PUBLIC_ORIGIN,
      blobAccountUrl: settings.DNE_AZURE_BLOB_ACCOUNT_URL,
      blobContainer: settings.DNE_AZURE_BLOB_CONTAINER,
      managedIdentityClientId: settings.DNE_AZURE_MANAGED_IDENTITY_CLIENT_ID,
    });
    expect(doubles.listen).toHaveBeenCalledWith(4567, "127.0.0.1");
  } finally {
    await running.close();
  }
});
// #892 LAUNCH-12: only the launch release's setting starts the cleanup,
// after migrations and before the site listens.
it("LAUNCH-12 runs the launch cleanup at start-up only when the launch release asks", async () => {
  server();
  const plain = await start({ ...hostedEnv, DNE_DEMO_SITE: "disabled" });
  await plain.close();
  expect(doubles.launchCleanup).not.toHaveBeenCalled();
  server();
  const launch = await start({
    ...hostedEnv,
    DNE_DEMO_SITE: "disabled",
    DNE_LAUNCH_CLEANUP: "892",
  });
  try {
    expect(doubles.launchCleanup).toHaveBeenCalledOnce();
    expect(doubles.launchCleanup.mock.calls[0]![0]).toBe(doubles.pool);
    expect(doubles.migrate.mock.invocationCallOrder[0]).toBeLessThan(
      doubles.launchCleanup.mock.invocationCallOrder[0]!,
    );
    expect(doubles.launchCleanup.mock.invocationCallOrder[0]).toBeLessThan(
      doubles.listen.mock.invocationCallOrder.at(-1)!,
    );
  } finally {
    await launch.close();
  }
});
it("EMAIL-ACCESS-04 connects only an explicitly configured hosted sender", async () => {
  server();
  doubles.emailSender.mockReturnValue({ send: vi.fn() });
  doubles.memberEmail.mockReturnValue({ requestSignIn: vi.fn() });
  const running = await start({
    ...hostedEnv,
    DNE_EMAIL_ENDPOINT: "https://synthetic.communication.azure.com",
    DNE_EMAIL_SENDER: "noreply@example.com",
  });
  try {
    expect(doubles.emailSender).toHaveBeenCalledExactlyOnceWith(
      "https://synthetic.communication.azure.com",
      "noreply@example.com",
      hostedEnv.DNE_AZURE_MANAGED_IDENTITY_CLIENT_ID,
    );
    expect(doubles.memberEmail).toHaveBeenCalledWith(
      doubles.pool,
      expect.anything(),
      hostedEnv.DNE_PUBLIC_ORIGIN,
    );
    expect(doubles.app.mock.calls[0]![1].memberEmail).toBe(
      doubles.memberEmail.mock.results[0]?.value,
    );
  } finally {
    await running.close();
  }
});
it("HOSTED-06 advances private-object cleanup independently and reports unconfirmed cleanup without private data", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    server();
    const next = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    doubles.recover.mockResolvedValueOnce({
      examined: 0,
      completed: 0,
      failed: 0,
      nextCursor: null,
      objectWrites: { examined: 10, completed: 8, failed: 1, nextCursor: next },
    });
    const running = await start(hostedEnv);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(doubles.recover.mock.calls[1]?.[4]).toBe(next);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "Private object cleanup remains unconfirmed.",
    );
    await running.close();
  } finally {
    log.mockRestore();
    vi.useRealTimers();
  }
});
it("RETEXP-01 looks for expired kept invoices once per interval and reports a failed sweep without detail", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    server();
    doubles.removeExpired.mockReset().mockResolvedValueOnce(null);
    const running = await start(hostedEnv);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(doubles.removeExpired).toHaveBeenCalledOnce();
    expect(doubles.app.mock.calls.at(-1)![1].invoiceRetention).toBeDefined();
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "Expired invoice removal will be retried.",
    );
    await running.close();
  } finally {
    log.mockRestore();
    vi.useRealTimers();
  }
});
it("controls only test evidence capabilities with a validated private clock file", () => {
  const root = mkdtempSync(join(tmpdir(), "dne-test-clock-"));
  const file = join(root, ".test-evidence-clock");
  try {
    const clock = evidenceCapabilityClock("test", root, "1");
    expect(Math.abs(clock() - Date.now())).toBeLessThan(1000);
    writeFileSync(file, "1800000000000");
    expect(clock()).toBe(1800000000000);
    expect(evidenceCapabilityClock("demo", root, "1")()).not.toBe(
      1800000000000,
    );
    expect(evidenceCapabilityClock("test", root, undefined)()).not.toBe(
      1800000000000,
    );
    writeFileSync(file, "Infinity");
    expect(clock).toThrow("Invalid test evidence clock.");
    writeFileSync(file, "999999999999999999999");
    expect(clock).toThrow("Invalid test evidence clock.");
    rmSync(file);
    mkdirSync(file);
    expect(clock).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
function server(error?: Error) {
  const address = vi.fn<() => AddressInfo | string | null>().mockReturnValue({
    address: "127.0.0.1",
    family: "IPv4",
    port: 4567,
  });
  const emitter = Object.assign(new EventEmitter(), {
    address,
    listening: false,
  });
  const close = vi.fn((cb: (error?: Error) => void) => {
    emitter.listening = false;
    cb(error);
  });
  doubles.listen.mockImplementation(() => {
    queueMicrotask(() => {
      emitter.listening = true;
      emitter.emit("listening");
    });
    return Object.assign(emitter, { close });
  });
  return { emitter, close, address };
}

it("starts after migration and closes both listener and pool", async () => {
  const s = server();
  const running = await start(env);
  expect(doubles.migrate).toHaveBeenCalledOnce();
  expect(doubles.seed).toHaveBeenCalledOnce();
  expect(doubles.listen).toHaveBeenCalledWith(4567, "127.0.0.1");
  expect(running).toMatchObject({
    port: 4567,
    origin: "http://127.0.0.1:4567",
  });
  await running.close();
  expect(s.close).toHaveBeenCalledOnce();
  expect(doubles.end).toHaveBeenCalledOnce();
});

it("LWORK-01/05 supplies the member workspace and editorial publication stores to the app", async () => {
  server();
  const running = await start(env);
  try {
    const options = doubles.app.mock.calls[0]![1];
    expect(options.learningWorkspace).toEqual(
      expect.objectContaining({
        source: expect.any(Function),
        create: expect.any(Function),
        save: expect.any(Function),
        history: expect.any(Function),
      }),
    );
    expect(options.learningWorkspacePublication).toEqual(
      expect.objectContaining({
        preview: expect.any(Function),
        import: expect.any(Function),
      }),
    );
  } finally {
    await running.close();
  }
});
it("closes the pool when migration or bind fails", async () => {
  doubles.migrate.mockRejectedValueOnce(new Error("migration failed"));
  await expect(start(env)).rejects.toThrow("migration failed");
  expect(doubles.end).toHaveBeenCalledOnce();
  const emitter = new EventEmitter();
  doubles.listen.mockImplementation(() => {
    queueMicrotask(() => emitter.emit("error", new Error("address in use")));
    return emitter;
  });
  await expect(start(env)).rejects.toThrow("address in use");
  expect(doubles.end).toHaveBeenCalledTimes(2);
});
it("still closes the pool after a listener-close failure", async () => {
  server(new Error("already closed"));
  const running = await start(env);
  await expect(running.close()).rejects.toThrow("already closed");
  expect(doubles.end).toHaveBeenCalledOnce();
});
it("closes the pool when draft import fails", async () => {
  doubles.seed.mockRejectedValueOnce(new Error("draft import failed"));
  await expect(start(env)).rejects.toThrow("draft import failed");
  expect(doubles.end).toHaveBeenCalledOnce();
});

it("handles idle database errors without terminating or logging private connection details", async () => {
  server();
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const running = await start(env);
    expect(() =>
      doubles.pool!.emit("error", new Error("secret credential")),
    ).not.toThrow();
    expect(log).toHaveBeenCalledWith(
      "Database connection interrupted; retry the request.",
    );
    await running.close();
  } finally {
    log.mockRestore();
  }
});

it("runs bounded deletion recovery without overlap and waits for it at shutdown", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    server();
    let finish!: (value: {
      examined: number;
      completed: number;
      failed: number;
      nextCursor: string;
    }) => void;
    doubles.recover.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const running = await start(env);
    expect(doubles.recover).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(doubles.recover).toHaveBeenCalledOnce();
    const closing = running.close();
    await Promise.resolve();
    expect(doubles.end).not.toHaveBeenCalled();
    finish({ examined: 1, completed: 0, failed: 1, nextCursor: "cursor" });
    await closing;
    expect(log).toHaveBeenCalledWith(
      "A pending local deletion will be retried.",
    );
    expect(doubles.end).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(doubles.recover).toHaveBeenCalledOnce();
  } finally {
    log.mockRestore();
    vi.useRealTimers();
  }
});

it("retries a failed deletion scan without logging private errors", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    server();
    doubles.recover.mockRejectedValueOnce(new Error("private storage path"));
    const running = await start(env);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(doubles.recover).toHaveBeenCalledTimes(2);
    expect(doubles.recover.mock.calls[1]?.[2]).toBeNull();
    expect(log).toHaveBeenCalledWith(
      "Pending local deletion recovery is unavailable.",
    );
    await running.close();
  } finally {
    log.mockRestore();
    vi.useRealTimers();
  }
});

it("publishes the actual OS-assigned origin to request options before starting recovery", async () => {
  const s = server();
  s.address.mockReturnValue({
    address: "127.0.0.1",
    family: "IPv4",
    port: 54321,
  });
  let optionsAtRecovery: { port: number; origin: string } | undefined;
  doubles.recover.mockImplementationOnce(async () => {
    const options = doubles.app.mock.calls[0]![1] as {
      port: number;
      origin: string;
    };
    optionsAtRecovery = { port: options.port, origin: options.origin };
    return { examined: 0, completed: 0, failed: 0, nextCursor: null };
  });
  const running = await start({ ...env, DNE_PORT: "0" });
  try {
    expect(doubles.listen).toHaveBeenCalledExactlyOnceWith(0, "127.0.0.1");
    expect(doubles.recover).toHaveBeenCalledOnce();
    expect(optionsAtRecovery).toEqual({
      port: 54321,
      origin: "http://127.0.0.1:54321",
    });
    expect(running).toMatchObject({
      port: 54321,
      origin: "http://127.0.0.1:54321",
    });
  } finally {
    await running.close();
  }
});
it("preserves normalized origin checks for the configured default HTTP port", async () => {
  const s = server();
  s.address.mockReturnValue({ address: "127.0.0.1", family: "IPv4", port: 80 });
  const running = await start({ ...env, DNE_PORT: "80" });
  try {
    expect(doubles.listen).toHaveBeenCalledExactlyOnceWith(80, "127.0.0.1");
    expect(running.origin).toBe("http://127.0.0.1");
    expect(doubles.app.mock.calls[0]![1]).toMatchObject({
      origin: "http://127.0.0.1",
    });
  } finally {
    await running.close();
  }
});
it.each([
  null,
  "unexpected socket path",
  { address: "127.0.0.1", family: "IPv4", port: 0 },
])(
  "closes the bound listener and pool before rejecting an unusable TCP address %j",
  async (address) => {
    const s = server();
    s.address.mockReturnValue(address);
    await expect(start({ ...env, DNE_PORT: "0" })).rejects.toThrow(
      "no bound TCP address",
    );
    expect(s.close).toHaveBeenCalledOnce();
    expect(s.emitter.listening).toBe(false);
    expect(doubles.end).toHaveBeenCalledOnce();
    expect(doubles.recover).not.toHaveBeenCalled();
  },
);
it("still ends the pool if listener cleanup fails after a bound startup failure", async () => {
  const s = server(new Error("listener cleanup failed"));
  s.address.mockImplementationOnce(() => {
    throw new Error("address inspection failed");
  });
  await expect(start(env)).rejects.toThrow("listener cleanup failed");
  expect(s.close).toHaveBeenCalledOnce();
  expect(doubles.end).toHaveBeenCalledOnce();
  expect(doubles.recover).not.toHaveBeenCalled();
});

it.each(["", ":5432"])(
  "HOSTED-11 runtime wires per-connection database identity only for explicit hosted authentication %s",
  async (port) => {
    server();
    const password = vi.fn();
    doubles.databasePassword.mockReturnValue(password);
    const running = await start({
      ...hostedEnv,
      DNE_DATABASE_AUTH: "managed-identity",
      DNE_DATABASE_URL: `postgresql://dne_engine@pg-deepnative.postgres.database.azure.com${port}/deepnative?sslmode=verify-full`,
    });
    try {
      expect(doubles.poolOptions.password).toBe(password);
      const { Client } = await vi.importActual<typeof import("pg")>("pg");
      expect(new Client(doubles.poolOptions).password).toBe(password);
      expect(doubles.databasePassword).toHaveBeenCalledExactlyOnceWith(
        hostedEnv.DNE_AZURE_MANAGED_IDENTITY_CLIENT_ID,
      );
    } finally {
      await running.close();
    }
    server();
    const local = await start(env);
    try {
      expect(doubles.poolOptions).not.toHaveProperty("password");
    } finally {
      await local.close();
    }
  },
);

it("AUDIT-DELETE-01 advances individual recovery independently and reports safe retry state", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    server();
    const next = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    doubles.recover.mockResolvedValueOnce({
      examined: 0,
      completed: 0,
      failed: 0,
      nextCursor: null,
      evidenceDeletions: {
        examined: 10,
        completed: 9,
        failed: 1,
        nextCursor: next,
      },
    });
    const running = await start(env);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(doubles.recover.mock.calls[1]?.[5]).toBe(next);
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "A pending local deletion will be retried.",
    );
    await running.close();
  } finally {
    log.mockRestore();
    vi.useRealTimers();
  }
});

it("OFFPUR-10 runs accepted recurring agreements without browser traffic and awaits shutdown", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  server();
  const running = await start({ ...env, DNE_INVOICE_MODE: "sample" });
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(doubles.generateInvoices).toHaveBeenCalledOnce();
    const options = doubles.app.mock.calls[0]![1];
    await expect(options.invoiceSender.send()).resolves.toBeUndefined();
    // #880 MAILPDF-02: sample mode keeps the simulated sender; no Azure email.
    expect(doubles.invoiceSender).not.toHaveBeenCalled();
    doubles.generateInvoices.mockResolvedValueOnce({ kind: "unavailable" });
    await vi.advanceTimersByTimeAsync(5000);
    expect(log).toHaveBeenCalledWith(
      "Recurring invoice generation remains unconfirmed.",
    );
  } finally {
    await running.close();
    log.mockRestore();
    vi.useRealTimers();
  }
});
it("TESTPAY-01/02 passes the signed test event handler to the app only when enabled locally", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  server();
  const off = await start({ ...env, DNE_INVOICE_MODE: "sample" });
  await off.close();
  expect(doubles.app.mock.lastCall![1].testProviderEvents).toBeUndefined();
  server();
  const on = await start({
    ...env,
    DNE_INVOICE_MODE: "sample",
    DNE_TEST_PROVIDER_EVENTS: "enabled",
    DNE_TEST_PROVIDER_EVENT_KEY: "invented-test-provider-key-0123456789",
  });
  await on.close();
  vi.useRealTimers();
  expect(doubles.app.mock.lastCall![1].testProviderEvents).toEqual({
    key: "invented-test-provider-key-0123456789",
    store: { apply: expect.any(Function) },
  });
});
it("OFFPUR-07 uses existing hosted mail only for explicitly configured invoices", async () => {
  const billing = {
    DNE_INVOICE_MODE: "configured",
    DNE_INVOICE_CURRENCY: "CAD",
  };
  server();
  const local = await start({ ...env, ...billing });
  try {
    expect(doubles.app.mock.calls.at(-1)![1].invoiceSender).toBeUndefined();
  } finally {
    await local.close();
  }
  server();
  const running = await start({
    ...hostedEnv,
    ...billing,
    DNE_EMAIL_ENDPOINT: "https://synthetic.communication.azure.com",
    DNE_EMAIL_SENDER: "noreply@example.invalid",
  });
  try {
    expect(doubles.invoiceSender).toHaveBeenCalledWith(
      "https://synthetic.communication.azure.com",
      "noreply@example.invalid",
      hostedEnv.DNE_AZURE_MANAGED_IDENTITY_CLIENT_ID,
    );
  } finally {
    await running.close();
  }
});
it("MCP-06 supplies agent keys to the app only when DNE_MCP is enabled", async () => {
  server();
  const off = await start(env);
  await off.close();
  expect(doubles.app.mock.lastCall![1].agentKeys).toBeUndefined();
  server();
  const on = await start({ ...env, DNE_MCP: "enabled" });
  await on.close();
  expect(doubles.app.mock.lastCall![1].agentKeys).toEqual(
    expect.objectContaining({
      open: expect.any(Function),
      create: expect.any(Function),
    }),
  );
});
