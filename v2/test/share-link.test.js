import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server.js";

function listen(app) {
  return new Promise((resolve) => {
    const server = app.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

async function loadPuppeteer() {
  try {
    return await import("puppeteer-core");
  } catch {
    try {
      return await import("/tmp/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js");
    } catch {
      return null;
    }
  }
}

describe("host share link", () => {
  let dataDir;
  let server;
  let base;

  before(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "gift-v2-share-"));
    const app = createApp({ dataDir });
    ({ server, base } = await listen(app));
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  it("keeps a selected share link across more than one poll", async (t) => {
    const puppeteer = await loadPuppeteer();
    if (!puppeteer) {
      t.skip("puppeteer-core is not available");
      return;
    }

    const browser = await puppeteer.launch({
      executablePath: "/usr/bin/google-chrome",
      headless: "new",
      args: ["--no-sandbox", "--disable-gpu"],
    });

    try {
      const page = await browser.newPage();
      await page.goto(base, { waitUntil: "networkidle0" });
      await page.waitForSelector("#hostName");
      await page.type("#hostName", "阿明");
      await Promise.all([
        page.waitForNavigation({ waitUntil: "networkidle0" }),
        page.click("button.gold"),
      ]);
      await page.waitForSelector(".linkbox");

      const link = await page.$eval(".linkbox", (el) => el.textContent);
      await page.evaluate(() => {
        const box = document.querySelector(".linkbox");
        const range = document.createRange();
        range.selectNodeContents(box);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      });
      assert.equal(await page.evaluate(() => window.getSelection().toString()), link);

      await new Promise((resolve) => setTimeout(resolve, 2500));
      assert.equal(
        await page.evaluate(() => window.getSelection().toString()),
        link,
        "share link selection was cleared by polling"
      );
    } finally {
      await browser.close();
    }
  });
});
