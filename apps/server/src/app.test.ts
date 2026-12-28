import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  MAX_PUSH_BYTES,
  MAX_PUSH_OPS,
  newId,
  type PushResponse,
  type SyncOp,
  type UpsertData,
} from "@workout-app/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import {
  FAILED_LOGIN_WINDOW,
  MAX_FAILED_LOGINS,
  SESSION_TTL,
  setPassword,
} from "./auth.js";
import { openDb, runMigrations, type Db } from "./db.js";

const PASSWORD = "correct horse battery";
const DAY = 86_400_000;
const json = { "content-type": "application/json" };

let db: Db;
let clock: number;
let app: ReturnType<typeof createApp>;

beforeEach(async () => {
  db = openDb(":memory:");
  runMigrations(db);
  clock = 1_800_000_000_000;
  app = createApp(db, { now: () => clock });
  await setPassword(db, PASSWORD);
});

const login = (password: string) =>
  app.request("/api/auth/login", {
    method: "POST",
    headers: json,
    body: JSON.stringify({ password }),
  });

async function signIn(): Promise<string> {
  const res = await login(PASSWORD);
  expect(res.status).toBe(200);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

const get = (path: string, cookie?: string) =>
  app.request(path, { headers: cookie ? { cookie } : {} });

describe("server", () => {
  it("reports healthy on /healthz without a session", async () => {
    const res = await app.request("/healthz");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("says hello on /api/hello", async () => {
    const res = await get("/api/hello", await signIn());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ message: "Hello, world" });
  });

  it("returns JSON 404 for unknown API routes", async () => {
    const res = await get("/api/nope", await signIn());
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not found" });
  });
});

describe("auth", () => {
  it("rejects every /api route except login without a session", async () => {
    for (const [method, path] of [
      ["GET", "/api/hello"],
      ["GET", "/api/nope"],
      ["POST", "/api/sync/push"],
      ["GET", "/api/sync/pull"],
      ["GET", "/api/auth/session"],
      ["POST", "/api/auth/logout"],
    ] as const) {
      const res = await app.request(path, { method, headers: json });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
    const bogus = await get("/api/auth/session", "session=forged");
    expect(bogus.status).toBe(401);
  });

  it("sets an HttpOnly, Secure, SameSite cookie on login", async () => {
    const res = await login(PASSWORD);
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^session=[\w-]{43};/);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain(`Max-Age=${SESSION_TTL / 1000}`);
    const session = await get("/api/auth/session", cookie.split(";")[0]);
    expect(await session.json()).toEqual({ signedIn: true });
  });

  it("rejects a wrong password and an invalid body", async () => {
    expect((await login("nope")).status).toBe(401);
    const bad = await app.request("/api/auth/login", {
      method: "POST",
      headers: json,
      body: "{",
    });
    expect(bad.status).toBe(400);
  });

  it("rate limits repeated failed logins", async () => {
    for (let i = 0; i < MAX_FAILED_LOGINS; i++)
      expect((await login("nope")).status).toBe(401);
    const locked = await login(PASSWORD);
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get("retry-after"))).toBe(
      FAILED_LOGIN_WINDOW / 1000,
    );
    clock += FAILED_LOGIN_WINDOW;
    expect((await login(PASSWORD)).status).toBe(200);
  });

  it("slides the session while it's used and expires it after 90 idle days", async () => {
    const cookie = await signIn();
    clock += 60 * DAY;
    const used = await get("/api/auth/session", cookie);
    expect(used.status).toBe(200);
    expect(used.headers.get("set-cookie")).toContain("session=");
    clock += 80 * DAY;
    expect((await get("/api/auth/session", cookie)).status).toBe(200);
    clock += SESSION_TTL;
    expect((await get("/api/auth/session", cookie)).status).toBe(401);
  });

  it("doesn't rewrite the cookie on every request", async () => {
    const cookie = await signIn();
    clock += DAY / 2;
    const res = await get("/api/auth/session", cookie);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("ends the session on logout", async () => {
    const cookie = await signIn();
    const res = await app.request("/api/auth/logout", {
      method: "POST",
      headers: { cookie, origin: "http://localhost" },
    });
    expect(res.status).toBe(200);
    expect((await get("/api/auth/session", cookie)).status).toBe(401);
  });

  it("signs out every session when the password changes", async () => {
    const cookie = await signIn();
    await setPassword(db, "a new password");
    expect((await get("/api/auth/session", cookie)).status).toBe(401);
    expect((await login(PASSWORD)).status).toBe(401);
    expect((await login("a new password")).status).toBe(200);
  });

  it("blocks cross-site form posts", async () => {
    const res = await app.request("http://localhost/api/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://evil.example",
      },
      body: "password=x",
    });
    expect(res.status).toBe(403);
  });

  it("counts concurrent failed logins against the lock", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => Promise.resolve(login("nope"))),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(MAX_FAILED_LOGINS);
    expect(statuses.filter((s) => s === 429)).toHaveLength(
      20 - MAX_FAILED_LOGINS,
    );
  });

  it("logs failed logins, the lockout and blocked attempts as JSON", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      for (let i = 0; i < MAX_FAILED_LOGINS; i++) await login("nope");
      await login("still wrong");
      const events = warn.mock.calls.map(
        ([line]) => JSON.parse(String(line)) as Record<string, unknown>,
      );
      const failed = events.filter((e) => e.event === "login_failed");
      expect(failed.map((e) => e.attempt)).toEqual([1, 2, 3, 4, 5]);
      const lockouts = events.filter((e) => e.event === "login_lockout");
      expect(lockouts).toHaveLength(1);
      expect(lockouts[0]!.retryAfterSeconds).toBe(FAILED_LOGIN_WINDOW / 1000);
      const blocked = events.filter((e) => e.event === "login_blocked");
      expect(blocked).toHaveLength(1);
      expect(blocked[0]!.retryAfterSeconds).toBe(FAILED_LOGIN_WINDOW / 1000);
      for (const e of events) {
        expect(e.level).toBe("warn");
        expect(e.time).toBe(new Date(clock).toISOString());
        expect(JSON.stringify(e)).not.toContain("nope");
        expect(JSON.stringify(e)).not.toContain(PASSWORD);
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("ends every session on logout-all and needs a session itself", async () => {
    const a = await signIn();
    const b = await signIn();
    const denied = await app.request("/api/auth/logout-all", {
      method: "POST",
      headers: { origin: "http://localhost" },
    });
    expect(denied.status).toBe(401);
    const res = await app.request("/api/auth/logout-all", {
      method: "POST",
      headers: { cookie: a, origin: "http://localhost" },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(res.headers.get("set-cookie")).toContain("session=;");
    expect((await get("/api/auth/session", a)).status).toBe(401);
    expect((await get("/api/auth/session", b)).status).toBe(401);
  });
});

describe("security headers", () => {
  const expectSecure = (res: Response) => {
    expect(res.headers.get("strict-transport-security")).toBe(
      "max-age=15552000",
    );
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN");
    expect(res.headers.get("referrer-policy")).toBeTruthy();
  };

  it("sets them on health, API responses and media", async () => {
    expectSecure(await app.request("/healthz"));
    expectSecure(await get("/api/hello"));
    expectSecure(await get("/api/hello", await signIn()));
    expectSecure(await get("/api/nope", await signIn()));
    expectSecure(await app.request("/media/exercises/Pushups/0.webp"));
  });

  it("sets them on static files and the SPA fallback", async () => {
    const dir = mkdtempSync(join(tmpdir(), "web-dist-"));
    writeFileSync(join(dir, "index.html"), "<!doctype html><title>app</title>");
    vi.stubEnv("WEB_DIST", dir);
    try {
      const staticApp = createApp(db, { now: () => clock });
      const shell = await staticApp.request("/session/abc");
      expect(shell.status).toBe(200);
      expectSecure(shell);
      const asset = await staticApp.request("/index.html");
      expect(asset.status).toBe(200);
      expectSecure(asset);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("request size limits", () => {
  const project = (
    fields: Partial<UpsertData<"project">> = {},
  ): UpsertData<"project"> => ({
    id: newId(),
    createdAt: clock,
    updatedAt: clock,
    deletedAt: null,
    name: "Blue overhang",
    grade: "V5",
    status: "active",
    sentAt: null,
    notes: null,
    ...fields,
  });

  const push = (body: string, cookie?: string) =>
    app.request("/api/sync/push", {
      method: "POST",
      headers: { ...json, ...(cookie ? { cookie } : {}) },
      body,
    });

  it("rejects a push body over the limit only once signed in", async () => {
    const body = JSON.stringify({ ops: [], pad: "x".repeat(MAX_PUSH_BYTES) });
    expect((await push(body)).status).toBe(401);
    const res = await push(body, await signIn());
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Request too large" });
  });

  it("applies a maximum-size push just under the limit", async () => {
    const cookie = await signIn();
    const ops: SyncOp[] = Array.from({ length: MAX_PUSH_OPS }, () => ({
      opId: newId(),
      entity: "project",
      action: "upsert",
      data: project(),
    }));
    const pad = MAX_PUSH_BYTES - JSON.stringify({ ops }).length - 16;
    (ops[0]!.data as UpsertData<"project">).notes = "x".repeat(pad);
    const body = JSON.stringify({ ops });
    expect(body.length).toBeLessThanOrEqual(MAX_PUSH_BYTES);
    const res = await push(body, cookie);
    expect(res.status).toBe(200);
    const { results } = (await res.json()) as PushResponse;
    expect(results).toHaveLength(MAX_PUSH_OPS);
    expect(results.every((r) => r.status === "applied")).toBe(true);
  });

  it("rejects an oversized login body", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: json,
      body: JSON.stringify({ password: "x".repeat(20 * 1024) }),
    });
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "Request too large" });
  });
});
