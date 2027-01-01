import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("backup original page", () => {
  it("shows the title 禮物人型蜈蚣 and keeps the original draw page otherwise", async () => {
    const html = await readFile(join(root, "送禮人形蜈蚣.html"), "utf8");
    assert.match(html, /<title>禮物人型蜈蚣<\/title>/);
    assert.match(html, /禮物人型蜈蚣<\/h1>/);
    assert.equal(html.includes("人型禮物蜈蚣"), false);
    assert.match(html, /開始抽籤/);
    assert.match(html, /禁止互相送禮/);
  });

  it("shows the same title on the version 2 page", async () => {
    const html = await readFile(join(root, "v2", "public", "index.html"), "utf8");
    assert.match(html, /<title>禮物人型蜈蚣<\/title>/);
    assert.match(html, /<h1>禮物人型蜈蚣<\/h1>/);
    assert.equal(html.includes("人型禮物蜈蚣"), false);
    assert.equal(html.includes("輪住揭曉，一人一步"), false);
  });
});
