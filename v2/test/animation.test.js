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

describe("version 2 animations", () => {
  let dataDir;
  let server;
  let base;

  before(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "gift-v2-anim-"));
    const app = createApp({ dataDir });
    ({ server, base } = await listen(app));
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  it("plays turn and completion animations once, and polling does not replay them", async (t) => {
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
      await host.waitForSelector(".gift-box");
      assert.equal(await host.title(), "禮物人型蜈蚣");
      assert.ok((await host.$$(".fall-item")).length > 0);

      await host.type("#hostName", "阿明");
      await Promise.all([
        host.waitForNavigation({ waitUntil: "networkidle0" }),
        host.click("button.gold"),
      ]);
      const share = host.url();
      assert.equal(
        await host.$eval(".linkbox", (el) => el.textContent),
        `${new URL(share).origin}/r/${new URL(share).pathname.split("/").pop()}`
      );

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

      const pages = [host, mei, keung];
      let giver = null;
      const started = Date.now();
      while (!giver && Date.now() - started < 4000) {
        for (const page of pages) {
          if (await page.$(".reveal.sparkle .target.pop")) giver = page;
        }
        if (!giver) await sleep(40);
      }
      assert.ok(giver, "current giver should see the sparkle reveal");

      const revealBefore = await giver.evaluate(() => {
        const card = document.querySelector(".reveal");
        window.__revealNode = card;
        return card.className;
      });
      await sleep(2200);
      const revealAfter = await giver.evaluate(() => ({
        sameNode: window.__revealNode === document.querySelector(".reveal"),
        className: document.querySelector(".reveal")?.className || "",
      }));
      assert.equal(revealAfter.sameNode, true, "poll rebuilt the reveal card");
      assert.equal(revealAfter.className, revealBefore);

      for (let i = 0; i < 3; i++) {
        let current = null;
        const waitStart = Date.now();
        while (!current && Date.now() - waitStart < 4000) {
          for (const page of pages) {
            const text = await page.$eval("#app", (el) => el.innerText);
            if (text.includes("已送出") && text.includes("你要送禮俾")) current = page;
          }
          if (!current) await sleep(40);
        }
        assert.ok(current);
        await current.click("button.gold");
        await sleep(250);
      }

      await host.waitForSelector(".result-row");
      const confettiAfterFinish = await host.$$eval(".confetti", (nodes) => nodes.length);
      assert.ok(confettiAfterFinish > 0, "completion should burst confetti");
      const resultNode = await host.evaluate(() => {
        window.__resultNode = document.querySelector(".result-row");
        return document.querySelectorAll(".result-row.fly").length;
      });
      assert.ok(resultNode > 0);

      await sleep(2200);
      const afterPoll = await host.evaluate(() => ({
        sameResult: window.__resultNode === document.querySelector(".result-row"),
        confetti: document.querySelectorAll(".confetti").length,
      }));
      assert.equal(afterPoll.sameResult, true, "poll rebuilt the result rows");
    } finally {
      await browser.close();
    }
  });

  it("skips motion when prefers-reduced-motion is set", async (t) => {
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
      await page.emulateMediaFeatures([
        { name: "prefers-reduced-motion", value: "reduce" },
      ]);
      await page.goto(base, { waitUntil: "networkidle0" });
      await page.waitForSelector(".gift-box");
      const motion = await page.evaluate(() => ({
        falling: document.querySelectorAll(".fall-item").length,
        shake: document.querySelector(".gift-box").classList.contains("shake"),
      }));
      assert.equal(motion.falling, 0);
      assert.equal(motion.shake, false);
    } finally {
      await browser.close();
    }
  });
});
