import { expect, test, type Browser } from "@playwright/test";

// The voice model and Sarvam are stand-ins here (see server.py), and Chrome's test microphone beeps.
const PASSWORD = "a demo password";
const AML_WORDS = /launder|suspicious|\baml\b|fraud|risk|alert|flagged/i;

/** Four seconds of a 220 Hz tone, as a 16 kHz mono WAV. */
function recording(): Buffer {
  const wav = Buffer.alloc(44 + 128_000);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + 128_000, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24);
  wav.writeUInt32LE(32_000, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(128_000, 40);
  for (let i = 0; i < 64_000; i += 1) wav.writeInt16LE(Math.round(9000 * Math.sin((i * 2 * Math.PI * 220) / 16_000)), 44 + i * 2);
  return wav;
}

/** A signed-in customer with an open account, in a separate phone-sized browser. */
async function customer(browser: Browser, baseURL: string, name: string) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, permissions: ["microphone"], baseURL,
  });
  const headers = { origin: baseURL };
  const mobile = `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;
  const { login_id } = await (await context.request.post("/api/auth/signup", { headers, data: { name, mobile, password: PASSWORD } })).json();
  await context.request.post("/api/auth/sign-in", { headers, data: { login_id, password: PASSWORD } });
  const kyc = await context.request.post("/api/customer/kyc/voice", {
    headers, multipart: { consent: "true", audio: { name: "voice.wav", mimeType: "audio/wav", buffer: recording() } },
  });
  expect(kyc.status(), await kyc.text()).toBe(200);
  return { page: await context.newPage(), mobile };
}

test("a customer pays by voice, and both people see it", async ({ browser, baseURL }, info) => {
  test.setTimeout(120_000);
  const [{ page }, { page: other, mobile }] = await Promise.all(
    ["Asha Rao", "Kabir Sen"].map((name) => customer(browser, baseURL!, name)));
  const messages: string[] = [];
  const problems: string[] = [];
  for (const each of [page, other]) {
    each.on("websocket", (socket) => socket.on("framereceived", ({ payload }) => messages.push(String(payload))));
    each.on("pageerror", (error) => problems.push(error.message));
  }
  const shot = async (name: string) => {
    expect(await page.locator("body").innerText()).not.toMatch(AML_WORDS);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
    await page.screenshot({ path: info.outputPath(`${name}.png`), fullPage: true });
  };

  await other.goto("/app");
  await expect(other.getByText("₹10,000.00")).toBeVisible();

  await page.goto("/app");
  await page.getByRole("link", { name: "Send money" }).click();
  await page.getByLabel("UPI ID or mobile number").fill("nobody@demo");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("No account uses this")).toBeVisible();
  await page.getByLabel("UPI ID or mobile number").fill(mobile);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Pay Kabir Sen" })).toBeVisible();
  await page.getByLabel("Amount in rupees").fill("10,000.01");
  await page.getByRole("button", { name: "Review payment" }).click();
  await expect(page.getByText("Enter a smaller amount")).toBeVisible();
  await page.getByLabel("Amount in rupees").fill("1,250.75");
  await page.getByLabel("Note (optional)").fill("Dinner");
  await shot("pay-amount");
  await page.getByRole("button", { name: "Review payment" }).click();
  await shot("pay-review");

  // The first answer is lost on the way back. Pressing Pay again must not make a second payment.
  await page.route("**/api/customer/payments", async (route) => {
    await route.fetch();
    await route.abort();
  }, { times: 1 });
  await page.getByRole("button", { name: "Pay ₹1,250.75" }).click();
  await expect(page.getByText("Couldn't reach the server")).toBeVisible();
  await page.getByRole("button", { name: "Pay ₹1,250.75" }).click();

  await expect(page.locator(".voice-phrase")).toBeVisible({ timeout: 15_000 });
  await shot("pay-voice");
  await expect(page.getByRole("heading", { name: "Receipt" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Payment complete.")).toBeVisible();
  await shot("pay-receipt");

  // Kabir's open page changes by itself.
  await expect(other.getByText("₹11,250.75")).toBeVisible();
  await expect(other.getByRole("link", { name: /Asha Rao/ })).toBeVisible();

  await page.getByRole("link", { name: "Back to home" }).click();
  await expect(page.getByText("₹8,749.25")).toBeVisible();
  await page.locator(".trend button").last().click();
  await expect(page.locator(".trend-value")).toContainText(/₹1,250.75 on/);
  await shot("home");

  // A second payment, cancelled after a reload in the middle.
  await page.getByRole("link", { name: "Send money" }).click();
  await page.getByRole("button", { name: /Kabir Sen/ }).click();
  await page.getByLabel("Amount in rupees").fill("40");
  await page.getByRole("button", { name: "Review payment" }).click();
  await page.getByRole("button", { name: "Pay ₹40.00" }).click();
  await expect(page).toHaveURL(/\/app\/pay\?id=/);
  await page.reload();
  await page.getByRole("button", { name: "Cancel payment" }).click();
  await expect(page.getByText("This payment was cancelled.")).toBeVisible();

  await page.getByRole("link", { name: "Transactions" }).click();
  await expect(page.locator(".payment-list li")).toHaveCount(2);
  await shot("transactions");
  await page.getByLabel("Search").fill("dinner");
  await expect(page.locator(".payment-list li")).toHaveCount(1);
  await page.locator(".payment-list a").click();
  await expect(page.getByText("Dinner")).toBeVisible();
  await shot("transaction");
  await page.getByRole("link", { name: "All transactions" }).click();
  await expect(page.locator(".payment-list li")).toHaveCount(1);
  await page.getByLabel("Status").selectOption("failed");
  await expect(page.getByText("No transactions match these filters.")).toBeVisible();

  expect(messages.length).toBeGreaterThan(0);
  expect(messages.join()).not.toMatch(AML_WORDS);
  expect(problems).toEqual([]);
});
