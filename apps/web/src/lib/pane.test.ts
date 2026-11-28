import { afterEach, describe, expect, it } from "vitest";
import { csrfToken, PANE, paneHeaders, paneUrl } from "./api";

afterEach(() => {
  for (const n of ["cv_csrf", "cv_csrf__left", "cv_csrf__right"]) document.cookie = `${n}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`;
});

describe("live demo panes", () => {
  it("is not a pane outside the Live demo iframes", () => {
    expect(PANE).toBeNull();
    expect(paneUrl("/api/v1/me/events")).toBe("/api/v1/me/events");
    expect(paneHeaders()).toEqual({});
  });

  it("reads each pane's own CSRF cookie and never another pane's", () => {
    document.cookie = "cv_csrf=main1";
    document.cookie = "cv_csrf__left=left1";
    document.cookie = "cv_csrf__right=right1";
    expect(csrfToken(null)).toBe("main1");
    expect(csrfToken("left")).toBe("left1");
    expect(csrfToken("right")).toBe("right1");
    expect(paneHeaders("right")).toEqual({ "X-CV-Pane": "right" });
  });
});
