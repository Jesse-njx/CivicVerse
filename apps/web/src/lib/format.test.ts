import { describe, expect, it } from "vitest";
import { fmtDateTime, ISSUE_CATEGORIES, STATUS_LABEL, STATUS_ORDER } from "./format";

describe("format helpers", () => {
  it("formats times in America/Toronto regardless of the browser zone", () => {
    // 15:00 UTC on 28 Nov 2026 is 10:00 in Toronto (EST, UTC-5).
    expect(fmtDateTime("2026-11-28T15:00:00Z")).toMatch(/10:00/);
  });

  it("covers exactly the categories the API accepts", () => {
    expect(ISSUE_CATEGORIES.map((c) => c.value).sort()).toEqual(["accessibility", "lighting", "other", "parks", "roads", "waste"]);
  });

  it("labels every workflow state", () => {
    for (const s of STATUS_ORDER) expect(STATUS_LABEL[s]).toBeTruthy();
  });
});
