import { expect, test } from "@playwright/test";
import { AML_WORDS, customer, PASSWORD, signInBank } from "./helpers";

test("bank staff approve and reject held payments, and the log shows both", async ({ page, baseURL }, info) => {
  await signInBank(page);
  // Risky generated payments are held for review.
  await expect.poll(async () => {
    await page.request.post("/api/bank/simulator/simulate", { headers: { origin: baseURL! }, data: { preset: "money_laundering" } });
    return (await (await page.request.get("/api/bank/reviews")).json()).total;
  }, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);

  await page.goto("/bank/alerts");
  const queue = page.getByRole("region", { name: "Payment reviews" });
  const first = queue.locator(".review-list li").first();
  await first.getByRole("button", { name: "Approve" }).click();
  await expect(first.getByLabel("Reason for your decision")).toBeFocused();   // the note is required
  await page.screenshot({ path: info.outputPath("reviews.png") });
  for (const [decision, answer] of [["Approve", /^Approved/], ["Reject", /^Rejected/]] as const) {
    const id = (await first.locator(".review-id").textContent())!.split(",")[0];
    await first.getByLabel("Reason for your decision").fill(`${decision} after a phone call`);
    await first.getByRole("button", { name: decision }).click();
    await expect(queue.locator(".console-result")).toHaveText(answer);
    await expect(queue.getByText(id)).toHaveCount(0);
  }
  await queue.getByRole("button", { name: "Decided" }).click();
  await expect(queue.getByText("Reject after a phone call")).toBeVisible();
  await page.screenshot({ path: info.outputPath("decided.png") });

  await page.goto("/bank/audit");
  // Every page fits in the menu on a normal laptop.
  for (const width of [1280, 1366, 1536, 1600, 1740]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.locator(".workspace-routes").evaluate((menu) => menu.scrollWidth - menu.clientWidth), `menu at ${width}`).toBeLessThanOrEqual(0);
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByLabel("Search the audit log").fill("payment");
  await expect(page.getByRole("cell", { name: "Payment approved" }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Payment rejected" }).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("audit.png") });
});

test("the console shows drafts and unmeasured numbers honestly", async ({ page }, info) => {
  await signInBank(page);
  await expect(page.getByText("Not measured")).toBeVisible();
  await expect(page.locator(".workspace-model-label")).toHaveText("Scoring: Boosted trees");
  const account = (await page.locator(".dashboard-account").first().textContent())!;
  await page.waitForTimeout(1500);
  await page.screenshot({ path: info.outputPath("dashboard.png") });
  await page.setViewportSize({ width: 1740, height: 900 });
  const network = page.getByRole("region", { name: "Network Risk Topology" });
  await expect(network.locator("line").first()).toBeAttached();
  await page.waitForTimeout(3000);
  expect(await network.locator("svg.graph-canvas").evaluate((svg) => {
    const box = svg.getBoundingClientRect();
    return Array.from(svg.querySelectorAll("circle")).filter((dot) => {
      const { left, right, top, bottom } = dot.getBoundingClientRect();
      return left < box.left - 2 || right > box.right + 2 || top < box.top - 2 || bottom > box.bottom + 2;
    }).length;
  })).toBe(0);
  await network.screenshot({ path: info.outputPath("network.png") });

  await page.goto(`/bank/reports?accountId=${encodeURIComponent(account)}`);
  await page.getByRole("button", { name: "Generate draft" }).click();
  await expect(page.getByText("Draft saved. Not filed.")).toBeVisible();
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByText("Not filed, and not checked against").first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("draft.png"), fullPage: true });
  await page.reload();
  await page.getByRole("region", { name: "Saved drafts" }).getByRole("button", { name: /^Open SAR-DRAFT-/ }).first().click();
  await expect(page.locator(".sar-prose")).toContainText("A person must check it first");
});

test("the monitor shows real payments only", async ({ page, baseURL }, info) => {
  await signInBank(page);
  await page.goto("/bank/monitor");
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  const sent = await (await page.request.post("/api/bank/simulator/simulate", { headers: { origin: baseURL! }, data: {} })).json();
  await expect(page.getByLabel("Transactions").getByText(sent.transaction.sender).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("monitor.png") });
});

test("a freeze stops payments, and a voice change needs the bank", async ({ browser, page: bank, baseURL }, info) => {
  test.setTimeout(90_000);
  const { page, login_id } = await customer(browser, baseURL!, "Tara Bose");
  await signInBank(bank);
  await bank.goto("/bank/customers");
  await bank.getByLabel("Search customers").fill(login_id);
  await bank.getByRole("link", { name: "Tara Bose" }).click();
  await bank.getByRole("button", { name: "Freeze account" }).click();
  await expect(bank.getByRole("button", { name: "Unfreeze account" })).toBeVisible();

  await page.goto("/app/pay");
  await page.getByLabel("UPI ID or mobile number").fill("priya@demo");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Amount in rupees").fill("10");
  await page.getByRole("button", { name: "Review payment" }).click();
  await page.getByRole("button", { name: "Pay ₹10.00" }).click();
  await expect(page.getByText("Payments from this account are paused. Contact your bank.")).toBeVisible();
  await bank.getByRole("button", { name: "Unfreeze account" }).click();
  await expect(bank.getByRole("button", { name: "Freeze account", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Pay ₹10.00" }).click();
  await expect(page).toHaveURL(/\/app\/pay\?id=/);
  await expect(bank.getByRole("cell", { name: /^pending voice/ })).toBeVisible({ timeout: 15_000 });
  await bank.screenshot({ path: info.outputPath("customer.png") });

  await page.goto("/app/profile");
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Ask to change my voice" }).click();
  await expect(page.getByText("Your bank is checking your request.")).toBeVisible();
  await bank.goto("/bank/customers");
  const request = bank.locator(".voice-request").filter({ hasText: "Tara Bose" });
  await expect(request).toBeVisible();
  await bank.screenshot({ path: info.outputPath("customers.png") });
  await request.getByRole("button", { name: "Approve" }).click();
  await expect(request).toHaveCount(0);

  await page.clock.install();
  await page.goto("/app/profile");
  await page.screenshot({ path: info.outputPath("voice-approved.png"), fullPage: true });
  await page.getByRole("link", { name: "Record my new voice" }).click();
  await page.getByLabel("I agree").check();
  await expect(page.getByRole("button", { name: "Check my microphone" })).toBeDisabled();
  await page.getByLabel("Your password").fill("a wrong password");
  await page.getByRole("button", { name: "Check my microphone" }).click();
  await expect(page.getByText("We can hear you")).toBeVisible();
  await page.getByRole("button", { name: "Start 2-minute recording" }).click();
  await page.waitForTimeout(9_000);
  await page.clock.fastForward(61_000);
  await page.getByRole("button", { name: "Finish now" }).click();
  // A typing mistake must not cost another two minutes of talking.
  await expect(page.getByText("The current password is wrong.")).toBeVisible();
  await page.screenshot({ path: info.outputPath("voice-retry.png"), fullPage: true });
  await page.getByLabel("Your password").fill(PASSWORD);
  await page.getByRole("button", { name: "Send the same recording again" }).click();
  await expect(page.getByText("Your new voice is saved.")).toBeVisible();
  expect(await page.locator("body").innerText()).not.toMatch(AML_WORDS);
  await page.goto("/app/transactions");
  await expect(page.getByText("Cancelled", { exact: true }).last()).toBeVisible();
});
