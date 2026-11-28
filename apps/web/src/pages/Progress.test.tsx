import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Progress } from "./Requests";

describe("request progress bar", () => {
  it("announces the current status and marks the current step", () => {
    render(<Progress status="in_progress" />);
    expect(screen.getByRole("list", { name: "Status: In progress" })).toBeInTheDocument();
    expect(screen.getByText("In progress")).toHaveClass("font-bold");
    expect(screen.getByText("Resolved")).not.toHaveClass("font-bold");
  });
});
