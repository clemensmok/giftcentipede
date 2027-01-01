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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("next player unlock timing", () => {
  let dataDir;
  let server;
  let base;

  before(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "gift-v2-delay-"));
    const app = createApp({ dataDir });
    ({ server, base } = await listen(app));
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  it("lets the next player see their turn within the existing poll window", async (t) => {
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
      await host.type("#hostName", "阿明");
      await Promise.all([
        host.waitForNavigation({ waitUntil: "networkidle0" }),
        host.click("button.gold"),
      ]);
      const share = host.url();

      async function join(name) {
        const page = await fresh();
        await page.goto(share, { waitUntil: "networkidle0" });
        await page.waitForSelector("#joinName");
        await page.type("#joinName", name);
        await page.click("button.primary");
        await page.waitForFunction(() =>
          document.getElementById("app").innerText.includes("你已報名")
        );
        return page;
      }

      const mei = await join("阿美");
      const keung = await join("阿強");
      await host.reload({ waitUntil: "networkidle0" });
      await host.waitForFunction(() => {
        const btn = document.querySelector("button.gold");
        return btn && !btn.disabled;
      });
      await host.click("button.gold");

      const pages = [
        { name: "阿明", page: host },
        { name: "阿美", page: mei },
        { name: "阿強", page: keung },
      ];

      let giver = null;
      const started = Date.now();
      while (!giver && Date.now() - started < 4000) {
        for (const person of pages) {
          const text = await person.page.$eval("#app", (el) => el.innerText);
          if (text.includes("你要送禮俾") && text.includes("已送出")) giver = person;
        }
        if (!giver) await sleep(40);
      }
      assert.ok(giver, "a giver should appear after start");

      const giverText = await giver.page.$eval("#app", (el) => el.innerText);
      const target = (giverText.match(/你要送禮俾\s*(\S+)/) || [])[1];
      const next = pages.find((person) => person.name === target);
      assert.ok(next);

      const before = await next.page.$eval("#app", (el) => el.innerText);
      assert.equal(before.includes("你要送禮俾"), false);

      const clickedAt = Date.now();
      await giver.page.click("button.gold");

      let delayMs = null;
      while (Date.now() - clickedAt < 3500) {
        const text = await next.page.$eval("#app", (el) => el.innerText);
        if (text.includes("你要送禮俾") && text.includes("已送出")) {
          delayMs = Date.now() - clickedAt;
          break;
        }
        await sleep(25);
      }

      assert.notEqual(delayMs, null, "next player never saw their turn");
      assert.ok(
        delayMs <= 3000,
        `next player waited ${delayMs}ms, longer than the 2.5s poll window`
      );
    } finally {
      await browser.close();
    }
  });
});
