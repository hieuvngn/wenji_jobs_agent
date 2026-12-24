import fs from "node:fs";
import { chromium, firefox } from "playwright";

const firefoxPath = firefox.executablePath();
if (!firefoxPath || !fs.existsSync(firefoxPath)) {
  throw new Error(`Playwright Firefox not found at ${firefoxPath || "(empty)"}`);
}
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.setContent("<h1>CV</h1>");
  const pdf = await page.pdf({ format: "A4" });
  if (!Buffer.from(pdf.subarray(0, 5)).toString("latin1").startsWith("%PDF-")) {
    throw new Error("Chromium headless shell did not produce a PDF");
  }
} finally {
  await browser.close();
}
console.log(`Bundled browsers OK: firefox=${firefoxPath}`);
