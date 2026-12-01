import express from "express";
import request from "supertest";
import { expect, it, vi } from "vitest";
import {
  coachingAttention,
  mountCoachingAttention,
  withCoachingAttention,
} from "../../src/coaching-attention.ts";
import { withAccountView } from "../../src/account-view.ts";
import { withMembership } from "../../src/membership-presentation.ts";
import { COOKIE } from "../../src/session.ts";
import { page } from "../../src/views.ts";
import { withLoopback } from "../support/loopback-server.ts";

const token = "a".repeat(64);
const header = (html: string) =>
  html.slice(html.indexOf("<header"), html.indexOf("</header>"));

it("#865 STUNOTE-01 the student's Coaching link carries the count, in words too", () => {
  const signedIn = (render: () => string) =>
    withMembership({ signedIn: true, signInAvailable: true }, render);
  expect(header(signedIn(() => page("x", "")))).toContain(
    '<a href="/account/coaching">Coaching</a>',
  );
  expect(
    header(signedIn(() => withCoachingAttention(1, () => page("x", "")))),
  ).toContain(
    '<a href="/account/coaching">Coaching<span class="nav-marker" aria-hidden="true">1</span><span class="visually-hidden"> (1 period needs your attention)</span></a>',
  );
  expect(
    header(signedIn(() => withCoachingAttention(3, () => page("x", "")))),
  ).toContain("(3 periods need your attention)");
  // A coach's Coaching link opens their students; it carries no marker.
  expect(
    header(
      signedIn(() =>
        withAccountView(
          { roles: ["student", "coach"], view: "coach", csrf: "c" },
          () => withCoachingAttention(2, () => page("x", "")),
        ),
      ),
    ),
  ).toContain('<a href="/coach">Coaching</a>');
  expect(coachingAttention()).toBe(0);
});

it("#865 STUNOTE-01 one count per signed-in page request; nothing for others or on failure", async () => {
  const count = vi.fn<(t: string) => Promise<number>>();
  const app = express();
  mountCoachingAttention(app, { coachingAttention: count });
  app.all("/", (_req, res) => {
    res.send(String(coachingAttention()));
  });
  const get = (cookie?: string) =>
    withLoopback(app, (s) => {
      const r = request(s).get("/");
      return cookie ? r.set("Cookie", cookie) : r;
    });
  count.mockResolvedValueOnce(2);
  expect((await get(`${COOKIE}=${token}`)).text).toBe("2");
  expect(count).toHaveBeenLastCalledWith(token);
  count.mockResolvedValueOnce(0);
  expect((await get(`${COOKIE}=${token}`)).text).toBe("0");
  count.mockRejectedValueOnce(new Error("invented outage"));
  expect((await get(`${COOKIE}=${token}`)).text).toBe("0");
  expect((await get()).text).toBe("0");
  expect((await get(`${COOKIE}=not-a-token`)).text).toBe("0");
  // Two cookies of the same name are ambiguous: no lookup.
  expect(
    (await get(`${COOKIE}=${token}; ${COOKIE}=${"b".repeat(64)}`)).text,
  ).toBe("0");
  // Posts render no header marker and cost no query.
  expect(
    (
      await withLoopback(app, (s) =>
        request(s).post("/").set("Cookie", `${COOKIE}=${token}`),
      )
    ).text,
  ).toBe("0");
  expect(count).toHaveBeenCalledTimes(3);
  // Without a store nothing is mounted.
  const bare = express();
  mountCoachingAttention(bare, undefined);
  bare.get("/", (_req, res) => {
    res.send(String(coachingAttention()));
  });
  expect((await withLoopback(bare, (s) => request(s).get("/"))).text).toBe("0");
});
