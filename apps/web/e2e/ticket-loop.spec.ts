import { expect, test, type Page } from "@playwright/test";

/**
 * The core demo loop across two isolated browser contexts (two separate cookie jars):
 * resident reports a street light with the sample photo -> staff sees it arrive live ->
 * staff acknowledges, assigns, starts and resolves -> the resident's open page updates without reload.
 */

async function signIn(page: Page, persona: string) {
  await page.goto("/");
  const resp = page.waitForResponse((r) => r.url().endsWith("/api/v1/auth/demo-login") && r.ok());
  await page.getByTestId(`login-${persona}`).first().click();
  await resp;
}

test("resident report reaches staff live and the resolution syncs back", async ({ browser }) => {
  const residentCtx = await browser.newContext();
  const staffCtx = await browser.newContext();
  const resident = await residentCtx.newPage();
  const staff = await staffCtx.newPage();

  await signIn(staff, "staff");
  await staff.goto("/admin?tab=queue");
  await expect(staff.getByTestId("admin-queue")).toBeVisible();

  await signIn(resident, "resident_a");
  await resident.goto("/report");

  // Step 1: real upload of the licensed sample photo; the server re-encodes it.
  await resident.getByTestId("use-sample-photo").click();
  await expect(resident.getByText(/Re-encoded by the server/)).toBeVisible();
  await resident.getByRole("button", { name: "Next: location" }).click();

  // Step 2: pin at the map centre (keyboard-accessible alternative to tapping).
  await expect(resident.locator(".maplibregl-canvas")).toBeVisible();
  await resident.getByRole("button", { name: /Pin at map centre/ }).click();
  await expect(resident.getByText(/Pinned at/)).toBeVisible();
  await resident.getByTestId("to-details").click();

  // Step 3: description, rules-based suggestion (editable), consent.
  await resident.getByLabel("What is the problem?").fill("The street light outside the theatre on King Street has been out for three nights.");
  await resident.getByRole("button", { name: /Suggest a category/ }).click();
  await expect(resident.getByTestId("suggestion")).toContainText("Street light");
  await expect(resident.getByRole("radio", { name: "Street light" })).toBeChecked();
  await resident.getByRole("checkbox", { name: /checked that my description/ }).check();
  await resident.getByRole("checkbox", { name: /Demo portal - not sent/ }).check();
  await resident.getByTestId("submit-issue").click();

  const ref = (await resident.getByTestId("issue-ref").textContent())!.trim();
  expect(ref).toMatch(/^SJ-[A-Z0-9]{6}$/);

  // Staff: the new ticket appears in the queue without a reload (SSE -> query invalidation).
  const row = staff.getByTestId("admin-queue").getByRole("button", { name: new RegExp(ref) });
  await expect(row).toBeVisible();
  await row.click();
  const panel = staff.getByTestId("issue-panel");
  await expect(panel).toContainText(ref);

  // Resident opens the tracking page and leaves it alone from here on.
  await resident.getByRole("link", { name: "Track this request" }).click();
  await expect(resident.getByTestId("issue-status")).toContainText("Submitted");

  await panel.getByTestId("act-acknowledged").click();
  await expect(staff.getByTestId("admin-status")).toContainText("Acknowledged");
  await expect(resident.getByTestId("issue-status")).toContainText("Acknowledged");

  await panel.getByTestId("act-assigned").click();
  await panel.getByTestId("confirm-action").click();
  await expect(staff.getByTestId("admin-status")).toContainText("Assigned");

  await panel.getByTestId("act-in_progress").click();
  await expect(staff.getByTestId("admin-status")).toContainText("In progress");

  await panel.getByTestId("act-resolved").click();
  await expect(staff.getByTestId("admin-status")).toContainText("Resolved");

  // Resident window syncs on its own.
  await expect(resident.getByTestId("issue-status")).toContainText("Resolved");
  await expect(resident.getByTestId("timeline")).toContainText("In progress → Resolved");

  // Audit record is served by the API and shown to staff.
  await expect(panel.getByTestId("audit-record")).toContainText("issue.transition");

  // A second resident cannot open this ticket (server returns 404).
  const otherCtx = await browser.newContext();
  const other = await otherCtx.newPage();
  await signIn(other, "resident_b");
  const issueUrl = resident.url();
  await other.goto(issueUrl.replace(/^https?:\/\/[^/]+/, ""));
  await expect(other.getByText(/Request not found/)).toBeVisible();

  await Promise.all([residentCtx.close(), staffCtx.close(), otherCtx.close()]);
});
