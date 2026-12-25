import { expect, test, type Page } from "@playwright/test";

const BANK_PAGES = ["/bank", "/bank/fund-flow", "/bank/alerts", "/bank/patterns", "/bank/behavioral",
  "/bank/reports", "/bank/monitor", "/bank/simulator"];
const CUSTOMER_PAGES = ["/app", "/app/kyc", "/app/pay", "/app/transactions", "/app/profile"];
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
  await expect(page).toHaveURL("/app/kyc");

  for (const path of ["/app", "/app/pay", "/app/profile"]) {
    await page.goto(path);
    await expect(page.getByText(path === "/app/pay" ? "Set up your voice first" : id)).toBeVisible();
    await expect(linksTo(page, "/bank")).toHaveCount(0);
    expect(await page.title()).toBe("NextGen Bank");
    expect(await page.locator("body").innerText()).not.toMatch(AML_WORDS);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`${path.slice(1).replace("/", "-")}.png`), fullPage: true });
  }

  await page.goto("/bank/alerts");
  await expect(page).toHaveURL("/app/kyc");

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
  await expect(page).toHaveURL("/app/kyc");
});

test("voice KYC explains a failure, allows a retry, then opens the account", async ({ page, context }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto("/signup");
  const { login_id } = await page.evaluate(async ([mobile, password]) => (await fetch("/api/auth/signup", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "Meera Shah", mobile, password }),
  })).json(), [newMobile(), PASSWORD]);
  await signIn(page, "/signin", "Customer ID", login_id, PASSWORD);
  await expect(page).toHaveURL("/app/kyc");

  await expect(page.getByRole("button", { name: "Check my microphone" })).toBeDisabled();
  await page.screenshot({ path: info.outputPath("kyc.png"), fullPage: true });
  await page.getByLabel("I agree").check();
  await page.getByRole("button", { name: "Check my microphone" }).click();
  await expect(page.getByText("Microphone access was blocked")).toBeVisible();

  await context.grantPermissions(["microphone"]);
  const recordFor = async (realSeconds: number) => {
    await page.getByRole("button", { name: /Record again|Check my microphone/ }).click();
    await expect(page.getByText("We can hear you")).toBeVisible();
    await page.waitForFunction(() => Number(document.querySelector("[role=meter]")?.getAttribute("aria-valuenow")) > 5, null, { polling: "raf" });
    await page.screenshot({ path: info.outputPath("microphone.png"), fullPage: true });
    await page.getByRole("button", { name: "Start 2-minute recording" }).click();
    await expect(page.getByRole("button", { name: /You can finish in/ })).toBeDisabled();
    await page.waitForTimeout(realSeconds * 1000);
    await page.clock.fastForward(61_000);
    await page.screenshot({ path: info.outputPath("recording.png"), fullPage: true });
    await page.getByRole("button", { name: "Finish now" }).click();
  };
  await recordFor(1);
  await expect(page.getByText("seconds of speech were found")).toBeVisible();
  await page.screenshot({ path: info.outputPath("kyc-failed.png"), fullPage: true });

  await page.route("**/api/customer/kyc/voice", (route) => route.abort(), { times: 1 });
  await recordFor(9);
  await expect(page.getByText("Couldn't reach the server")).toBeVisible();
  await page.getByRole("button", { name: "Send the same recording again" }).click();

  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByText("₹10,000.00")).toBeVisible();
  await page.screenshot({ path: info.outputPath("home.png"), fullPage: true });
  await page.goto("/app/profile");
  await expect(page.getByText(/^meera\d{4}@demo$/)).toBeVisible();
  await expect(page.getByRole("img", { name: /QR code for meera/ })).toBeVisible();
  await page.screenshot({ path: info.outputPath("profile.png"), fullPage: true });
  await page.goto("/app/kyc");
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
