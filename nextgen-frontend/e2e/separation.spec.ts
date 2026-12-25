import { expect, test, type Page } from "@playwright/test";

const BANK_PAGES = ["/bank", "/bank/fund-flow", "/bank/alerts", "/bank/patterns", "/bank/behavioral",
  "/bank/reports", "/bank/monitor", "/bank/simulator"];
const CUSTOMER_PAGES = ["/app", "/app/profile"];
const PASSWORD = "a demo password";
const AML_WORDS = /launder|suspicious|\baml\b|fraud|risk/i;

const newMobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
const linksTo = (page: Page, side: string) => page.locator(`a[href="${side}"], a[href^="${side}/"], a[href="${side}-signin"]`);

async function signIn(page: Page, address: string, idLabel: string, id: string, password: string) {
  await page.goto(address);
  await page.getByLabel(idLabel).fill(id);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

const signInBank = async (page: Page) => {
  await signIn(page, "/bank-signin", "Username", "bankadmin", process.env.SEED_BANKADMIN_PASSWORD!);
  await expect(page).toHaveURL(/\/bank$/);
};

test("signed-out visitors go to the right sign-in page", async ({ page }) => {
  for (const [pages, signin] of [[BANK_PAGES, "/bank-signin"], [CUSTOMER_PAGES, "/signin"]] as const) {
    for (const path of pages) {
      await page.goto(path);
      await expect(page).toHaveURL(signin);
    }
  }
});

test("a customer opens an account, signs in and stays on the customer side", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signup");
  await page.getByLabel("Full name").fill("Priya Nair");
  await page.getByLabel("Mobile number").fill("12345");
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Open account" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toContainText(/mobile/i);
  await page.screenshot({ path: info.outputPath("signup.png") });
  await page.getByLabel("Mobile number").fill(newMobile());
  await page.getByRole("button", { name: "Open account" }).click();
  await expect(page.getByRole("heading", { name: "Save your customer ID" })).toBeVisible();
  const id = (await page.getByText(/^NG\d{8}$/).textContent())!;
  await page.screenshot({ path: info.outputPath("customer-id.png") });

  await signIn(page, "/signin", "Customer ID", id, "the wrong password");
  await expect(page.getByText("The ID or password is wrong.")).toBeVisible();
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/app$/);

  for (const path of CUSTOMER_PAGES) {
    await page.goto(path);
    await expect(page.getByText(id)).toBeVisible();
    await expect(linksTo(page, "/bank")).toHaveCount(0);
    expect(await page.title()).toBe("NextGen Bank");
    expect(await page.locator("body").innerText()).not.toMatch(AML_WORDS);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`${path.slice(1).replace("/", "-")}.png`), fullPage: true });
  }

  await page.goto("/bank/alerts");
  await expect(page).toHaveURL(/\/app$/);

  await page.goto("/app/profile");
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("New password").fill(`${PASSWORD} 2`);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.getByText("Password changed.")).toBeVisible();

  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/signin");
  await page.goBack();
  await expect(page).toHaveURL("/signin");
  await signIn(page, "/signin", "Customer ID", id, `${PASSWORD} 2`);
  await expect(page).toHaveURL(/\/app$/);
});

test("bank staff can open every bank page, and none links to the customer app", async ({ page }, info) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on("pageerror", (error) => problems.push(`${page.url()}: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400) problems.push(`${response.status()} ${response.url()}`);
  });
  await signInBank(page);
  for (const path of BANK_PAGES) {
    await page.goto(path);
    await expect(page.locator("main button").first()).toBeVisible({ timeout: 20_000 });
    await expect(linksTo(page, "/app")).toHaveCount(0);
    await expect(page.locator('a[href="/signin"], a[href="/signup"]')).toHaveCount(0);
    await page.waitForTimeout(1500);
    await page.screenshot({ path: info.outputPath(`${path.slice(1).replace("/", "-")}.png`) });
  }
  await page.goto("/app");
  await expect(page).toHaveURL(/\/bank$/);
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/bank-signin");
  expect(problems).toEqual([]);
});

test("old addresses still work", async ({ page }) => {
  await signInBank(page);
  for (const [from, to] of [["/dashboard", "/bank"], ["/sar-report?accountId=A1", "/bank/reports?accountId=A1"], ["/alerts/", "/bank/alerts"]]) {
    await page.goto(from);
    await expect(page).toHaveURL(to);
  }
});

test("the landing page has a sign-in link for each side", async ({ page }, info) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Customer sign in" })).toHaveAttribute("href", "/signin");
  await expect(page.getByRole("link", { name: "Bank sign in" })).toHaveAttribute("href", "/bank-signin");
  await page.screenshot({ path: info.outputPath("landing.png") });
  await page.goto("/bank-signin");
  await page.screenshot({ path: info.outputPath("bank-signin.png") });
  await page.goto("/signin");
  await page.screenshot({ path: info.outputPath("signin.png") });
});
