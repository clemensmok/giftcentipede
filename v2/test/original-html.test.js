import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("backup original page", () => {
  it("keeps 送禮人形蜈蚣.html unchanged", async () => {
    const buf = await readFile(join(root, "送禮人形蜈蚣.html"));
    const hash = createHash("sha256").update(buf).digest("hex");
    assert.equal(
      hash,
      "469fc4439959782572338cd1dc68df28e37b9a2b38e156a940f723a2093062d1"
    );
  });
});
