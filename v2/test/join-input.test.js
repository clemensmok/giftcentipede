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

describe("join name input", () => {
  let dataDir;
  let server;
  let base;

  before(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "gift-v2-join-"));
    const app = createApp({ dataDir });
    ({ server, base } = await listen(app));
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  it("does not clear a name being typed before the player confirms", async (t) => {
    const puppeteer = await loadPuppeteer();
    const chrome = "/usr/bin/google-chrome";
    if (!puppeteer) {
      t.skip("puppeteer-core is not available");
      return;
    }

    const created = await fetch(`${base}/api/rounds`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostName: "主持人" }),
    }).then((res) => res.json());

    const browser = await puppeteer.launch({
      executablePath: chrome,
      headless: "new",
      args: ["--no-sandbox", "--disable-gpu"],
    });

    try {
      const page = await browser.newPage();
      await page.goto(`${base}${created.sharePath}`, { waitUntil: "networkidle0" });
      await page.waitForSelector("#joinName");
      await page.type("#joinName", "阿美", { delay: 40 });
      assert.equal(await page.$eval("#joinName", (el) => el.value), "阿美");

      await new Promise((resolve) => setTimeout(resolve, 2800));
      assert.equal(
        await page.$eval("#joinName", (el) => el.value),
        "阿美",
        "typed name was cleared before confirm"
      );
    } finally {
      await browser.close();
    }
  });
});
