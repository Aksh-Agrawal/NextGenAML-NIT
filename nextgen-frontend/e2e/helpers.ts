import { expect, type Browser, type Page } from "@playwright/test";

export const PASSWORD = "a demo password";
export const AML_WORDS = /launder|suspicious|\baml\b|fraud|risk|alert|flagged/i;

export async function signIn(page: Page, address: string, idLabel: string, id: string, password: string) {
  await page.goto(address);
  await page.getByLabel(idLabel).fill(id);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
}

export const signInBank = async (page: Page) => {
  await signIn(page, "/bank-signin", "Username", "bankadmin", process.env.SEED_BANKADMIN_PASSWORD!);
  await expect(page).toHaveURL(/\/bank$/);
};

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

export const newMobile = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, "0")}`;

/** A signed-in customer with an open account, in a separate phone-sized browser. */
export async function customer(browser: Browser, baseURL: string, name: string) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, permissions: ["microphone"], baseURL,
  });
  const headers = { origin: baseURL };
  const mobile = newMobile();
  const { login_id } = await (await context.request.post("/api/auth/signup", { headers, data: { name, mobile, password: PASSWORD } })).json();
  await context.request.post("/api/auth/sign-in", { headers, data: { login_id, password: PASSWORD } });
  const kyc = await context.request.post("/api/customer/kyc/voice", {
    headers, multipart: { consent: "true", audio: { name: "voice.wav", mimeType: "audio/wav", buffer: recording() } },
  });
  expect(kyc.status(), await kyc.text()).toBe(200);
  return { page: await context.newPage(), mobile, login_id: login_id as string };
}
