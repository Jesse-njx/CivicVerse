import { expect, test } from "@playwright/test";

/**
 * Guided Live demo in ONE browser context (one cookie jar): the resident pane and the staff pane each
 * hold their own server session. The coach must advance only on real events from each pane.
 */
test("guided live demo: two sessions in one window, coach follows real events", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("start-live-demo").click();
  await expect(page).toHaveURL(/\/live-demo$/);
  const coach = page.getByTestId("coach");
  await expect(coach).toContainText("Sign in on both sides");

  await page.getByTestId("demo-signin").click();
  await expect(page.getByTestId("coach-title")).toHaveText("Resident: add a photo");

  const left = page.frameLocator('[data-testid="pane-left"]');
  const right = page.frameLocator('[data-testid="pane-right"]');

  // Start from the seeded state (runs as the staff pane's session).
  await page.getByRole("button", { name: "Reset demo data" }).click();
  await page.getByTestId("demo-confirm-reset").click();
  await expect(right.getByTestId("admin-queue")).toBeVisible();
  await expect(page.getByTestId("coach-title")).toHaveText("Resident: add a photo");

  // Both sides are really signed in as different users, in the same browser profile.
  await expect(page.getByLabel("Resident side")).toContainText("Resident A (Alex)");
  await expect(page.getByLabel("Staff side")).toContainText("Staff (Sam)");

  await left.getByTestId("use-sample-photo").click();
  await expect(left.getByText(/Re-encoded by the server/)).toBeVisible();
  await expect(page.getByTestId("coach-title")).toHaveText("Resident: pin the location");

  await left.getByRole("button", { name: "Next: location" }).click();
  await expect(left.locator(".maplibregl-canvas")).toBeVisible();
  await left.getByRole("button", { name: /Pin at map centre/ }).click();
  await left.getByTestId("to-details").click();
  await expect(page.getByTestId("coach-title")).toHaveText("Resident: describe and submit");

  await left.getByLabel("What is the problem?").fill("The street light outside the theatre on King Street has been out for three nights.");
  await left.getByRole("button", { name: /Suggest a category/ }).click();
  await expect(left.getByTestId("suggestion")).toContainText("Street light");
  await left.getByRole("checkbox", { name: /checked that my description/ }).check();
  await left.getByRole("checkbox", { name: /Demo portal - not sent/ }).check();
  await left.getByTestId("submit-issue").click();
  const ref = (await left.getByTestId("issue-ref").textContent())!.trim();
  expect(ref).toMatch(/^SJ-[A-Z0-9]{6}$/);
  await expect(page.getByTestId("coach-title")).toHaveText("Resident: open the tracking page");

  // The staff pane got it live, without a reload.
  const row = right.getByTestId("admin-queue").getByRole("button", { name: new RegExp(ref) });
  await expect(row).toBeVisible();

  await left.getByRole("link", { name: "Track this request" }).click();
  await expect(left.getByTestId("issue-status")).toContainText("Submitted");
  await expect(page.getByTestId("coach-title")).toHaveText("Staff: open the new ticket");
  await expect(coach).toContainText(/reached the staff queue at/);

  await row.click();
  await expect(page.getByTestId("coach-title")).toHaveText("Staff: acknowledge");
  const panel = right.getByTestId("issue-panel");
  await panel.getByTestId("act-acknowledged").click();
  await expect(left.getByTestId("issue-status")).toContainText("Acknowledged");
  await expect(page.getByTestId("coach-title")).toHaveText("Staff: assign");
  await panel.getByTestId("act-assigned").click();
  await panel.getByTestId("confirm-action").click();
  await expect(page.getByTestId("coach-title")).toHaveText("Staff: start work");
  await panel.getByTestId("act-in_progress").click();
  await expect(page.getByTestId("coach-title")).toHaveText("Staff: mark resolved");
  await panel.getByTestId("act-resolved").click();

  // Resident pane updates on its own; the coach finishes only when that live update really arrived.
  await expect(left.getByTestId("issue-status")).toContainText("Resolved");
  await expect(page.getByTestId("coach-summary")).toContainText(ref);
  await expect(page.getByTestId("coach-summary")).toContainText("Resident saw Resolved (live)");

  // Dismiss and restart.
  await page.getByTestId("coach-dismiss").click();
  await expect(coach).toBeHidden();
  await page.getByRole("button", { name: "Show guide" }).click();
  await page.getByTestId("demo-restart").click();
  await expect(page.getByTestId("coach-title")).toHaveText("Resident: add a photo");
});

test("staff dashboard, needs attention and council report", async ({ page }) => {
  await page.goto("/");
  const resp = page.waitForResponse((r) => r.url().endsWith("/api/v1/auth/demo-login") && r.ok());
  await page.getByTestId("login-admin").first().click();
  await resp;
  await page.goto("/admin");
  await expect(page.getByTestId("needs-attention")).toContainText("SJ-SAMP");
  await expect(page.getByTestId("kpi-median-ack")).not.toHaveText("-");
  await page.getByTestId("council-report-link").click();
  await expect(page.getByTestId("council-report")).toContainText("Weekly service request report");
  await expect(page.getByTestId("council-report")).toContainText("not sent to municipal authorities");
  const dl = page.waitForEvent("download");
  await page.getByTestId("report-download").click();
  expect((await dl).suggestedFilename()).toMatch(/^civicverse-weekly-report-\d{4}-\d{2}-\d{2}\.html$/);
});
