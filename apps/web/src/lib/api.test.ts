import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, errorMessage } from "./api";

afterEach(() => {
  vi.restoreAllMocks();
  document.cookie = "cv_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
});

describe("api client", () => {
  it("sends the double-submit CSRF header and Idempotency-Key on writes", async () => {
    document.cookie = "cv_csrf=tok123";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: "x" }), { status: 201, headers: { "content-type": "application/json" } }),
    );
    await api("/api/v1/issues", { json: { a: 1 }, idempotencyKey: "k-1" });
    const [, init] = fetchMock.mock.calls[0];
    const h = new Headers(init!.headers);
    expect(init!.method).toBe("POST");
    expect(h.get("X-CSRF-Token")).toBe("tok123");
    expect(h.get("Idempotency-Key")).toBe("k-1");
    expect(init!.credentials).toBe("same-origin");
  });

  it("does not send CSRF on GET", async () => {
    document.cookie = "cv_csrf=tok123";
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { headers: { "content-type": "application/json" } }));
    await api("/api/v1/towns/st-jacobs");
    expect(new Headers(fetchMock.mock.calls[0][1]!.headers).get("X-CSRF-Token")).toBeNull();
  });

  it("turns Problem Details into ApiError with code and current_version", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: 409, code: "version_conflict", detail: "Changed by someone else.", current_version: 4 }), {
        status: 409, headers: { "content-type": "application/problem+json" },
      }),
    );
    const err = (await api("/api/v1/admin/issues/1/transition", { json: {} }).catch((e: unknown) => e)) as ApiError;
    expect(err).toBeInstanceOf(ApiError);
    expect(err.status).toBe(409);
    expect(err.code).toBe("version_conflict");
    expect(err.body.current_version).toBe(4);
    expect(errorMessage(err)).toBe("Changed by someone else.");
  });

  it("gives a plain message for rate limits and network failures", () => {
    expect(errorMessage(new ApiError(429, { detail: "x" }, 12))).toMatch(/wait 12 seconds/);
    expect(errorMessage(new TypeError("Failed to fetch"))).toMatch(/Network problem/);
  });
});
