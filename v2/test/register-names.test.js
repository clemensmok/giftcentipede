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

describe("registration name list", () => {
  let dataDir;
  let server;
  let base;

  before(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "gift-v2-names-"));
    const app = createApp({ dataDir });
    ({ server, base } = await listen(app));
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  it("shows a later joiner to a non-host participant while registration is open", async (t) => {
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
      async function fresh() {
        const ctx = await browser.createBrowserContext();
        const page = await ctx.newPage();
        await page.setViewport({ width: 390, height: 844 });
        return page;
      }

      const host = await fresh();
      await host.goto(base, { waitUntil: "networkidle0" });
      await host.waitForSelector("#hostName");
      await host.type("#hostName", "阿明");
      await Promise.all([
        host.waitForNavigation({ waitUntil: "networkidle0" }),
        host.click("button.gold"),
      ]);
      const share = host.url();

      const mei = await fresh();
      await mei.goto(share, { waitUntil: "networkidle0" });
      await mei.waitForSelector("#joinName");
      await mei.type("#joinName", "阿美");
      await mei.click("button.primary");
      await mei.waitForFunction(() =>
        document.getElementById("app").innerText.includes("你已報名")
      );

      const keung = await fresh();
      await keung.goto(share, { waitUntil: "networkidle0" });
      await keung.waitForSelector("#joinName");
      await keung.type("#joinName", "阿強");
      await keung.click("button.primary");
      await keung.waitForFunction(() =>
        document.getElementById("app").innerText.includes("你已報名")
      );

      await mei.waitForFunction(
        () => document.getElementById("app").innerText.includes("阿強"),
        { timeout: 4000 }
      );
      const meiText = await mei.$eval("#app", (el) => el.innerText);
      assert.equal(meiText.includes("阿強"), true);
      assert.equal(meiText.includes("你已報名"), true);
    } finally {
      await browser.close();
    }
  });
});
