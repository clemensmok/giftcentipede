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

async function json(res) {
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text), text };
  } catch {
    return { status: res.status, body: null, text };
  }
}

async function api(base, path, { method = "GET", token, body } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(`${base}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return json(res);
}

function assertNoForeignTargets(payload, allowedTarget) {
  const text = JSON.stringify(payload);
  const names = ["阿明", "阿美", "阿強", "阿珍"];
  for (const name of names) {
    if (name === allowedTarget) continue;
    const patterns = [
      `"targetName":"${name}"`,
      `"receiver":"${name}"`,
      `"assignment":"${name}"`,
    ];
    for (const pattern of patterns) {
      assert.equal(
        text.includes(pattern),
        false,
        `response leaked ${pattern}: ${text}`
      );
    }
  }
  assert.equal("pairings" in (payload || {}), false);
  assert.equal("cycle" in (payload || {}), false);
  assert.equal("assignments" in (payload || {}), false);
}

describe("shared gift chain", () => {
  let dataDir;
  let server;
  let base;
  let app;

  before(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "gift-v2-"));
    app = createApp({ dataDir });
    ({ server, base } = await listen(app));
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });

  it("draws one cycle covering everyone and never assigns self", async () => {
    const created = await api(base, "/api/rounds", {
      method: "POST",
      body: { hostName: "阿明" },
    });
    assert.equal(created.status, 201);
    const { roundId, hostToken, participantToken } = created.body;

    const others = [];
    for (const name of ["阿美", "阿強", "阿珍"]) {
      const joined = await api(base, `/api/rounds/${roundId}/join`, {
        method: "POST",
        body: { name },
      });
      assert.equal(joined.status, 201);
      others.push({ name, token: joined.body.participantToken });
    }

    const started = await api(base, `/api/rounds/${roundId}/start`, {
      method: "POST",
      token: hostToken,
    });
    assert.equal(started.status, 200);

    const people = [{ name: "阿明", token: participantToken }, ...others];
    const seenTargets = new Set();
    let current = null;

    for (const person of people) {
      const view = await api(base, `/api/rounds/${roundId}/me`, {
        token: person.token,
      });
      assert.equal(view.status, 200);
      if (view.body.yourTurn) current = { ...person, view: view.body };
    }

    assert.ok(current, "exactly one person should start with a turn");
    const firstGiver = current.name;
    const walked = [];

    for (let i = 0; i < people.length; i++) {
      assert.equal(current.view.yourTurn, true);
      assert.equal(typeof current.view.targetName, "string");
      assert.notEqual(current.view.targetName, current.name);
      assert.equal(seenTargets.has(current.view.targetName), false);
      seenTargets.add(current.view.targetName);
      walked.push([current.name, current.view.targetName]);

      for (const person of people) {
        if (person.token === current.token) continue;
        const otherView = await api(base, `/api/rounds/${roundId}/me`, {
          token: person.token,
        });
        assert.equal(otherView.body.yourTurn, false);
        assert.equal(otherView.body.targetName, undefined);
        assertNoForeignTargets(otherView.body, undefined);
      }

      const hostPeek = await api(base, `/api/rounds/${roundId}/host`, {
        token: hostToken,
      });
      assert.equal(hostPeek.status, 200);
      assert.equal(hostPeek.body.pairings, undefined);
      assert.equal(hostPeek.body.cycle, undefined);
      assertNoForeignTargets(hostPeek.body, undefined);

      const given = await api(base, `/api/rounds/${roundId}/given`, {
        method: "POST",
        token: current.token,
      });
      assert.equal(given.status, 200);

      if (i < people.length - 1) {
        const nextName = walked[walked.length - 1][1];
        const nextPerson = people.find((p) => p.name === nextName);
        const nextView = await api(base, `/api/rounds/${roundId}/me`, {
          token: nextPerson.token,
        });
        assert.equal(nextView.body.yourTurn, true);
        current = { ...nextPerson, view: nextView.body };

        const previousStill = await api(base, `/api/rounds/${roundId}/me`, {
          token: people.find((p) => p.name === walked[walked.length - 1][0]).token,
        });
        assert.equal(previousStill.body.yourTurn, false);
      }
    }

    assert.equal(seenTargets.size, people.length);
    assert.equal(walked[walked.length - 1][1], firstGiver);

    const done = await api(base, `/api/rounds/${roundId}/me`, {
      token: participantToken,
    });
    assert.equal(done.body.status, "completed");
    assert.equal(Array.isArray(done.body.results), true);
    assert.equal(done.body.results.length, people.length);
  });

  it("reveals every pairing to each participant only after the chain finishes", async () => {
    const created = await api(base, "/api/rounds", {
      method: "POST",
      body: { hostName: "阿明" },
    });
    const { roundId, hostToken, participantToken } = created.body;
    const mei = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿美" },
    });
    const keung = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿強" },
    });
    await api(base, `/api/rounds/${roundId}/start`, {
      method: "POST",
      token: hostToken,
    });

    const people = [
      { name: "阿明", token: participantToken },
      { name: "阿美", token: mei.body.participantToken },
      { name: "阿強", token: keung.body.participantToken },
    ];

    const during = await api(base, `/api/rounds/${roundId}/me`, {
      token: participantToken,
    });
    assert.equal(during.body.results, undefined);

    for (let i = 0; i < people.length; i++) {
      let giver;
      for (const person of people) {
        const view = await api(base, `/api/rounds/${roundId}/me`, {
          token: person.token,
        });
        assert.equal(view.body.results, undefined);
        if (view.body.yourTurn) giver = person;
      }
      assert.ok(giver);
      const given = await api(base, `/api/rounds/${roundId}/given`, {
        method: "POST",
        token: giver.token,
      });
      assert.equal(given.status, 200);
    }

    const expectedNames = new Set(people.map((p) => p.name));
    for (const person of people) {
      const done = await api(base, `/api/rounds/${roundId}/me`, {
        token: person.token,
      });
      assert.equal(done.body.status, "completed");
      assert.equal(Array.isArray(done.body.results), true);
      assert.equal(done.body.results.length, 3);
      const givers = new Set(done.body.results.map((row) => row.giver));
      const receivers = new Set(done.body.results.map((row) => row.receiver));
      assert.deepEqual(givers, expectedNames);
      assert.deepEqual(receivers, expectedNames);
      for (const row of done.body.results) {
        assert.notEqual(row.giver, row.receiver);
      }
    }

    const stranger = await api(base, `/api/rounds/${roundId}`);
    assert.equal(stranger.body.results, undefined);
    const noToken = await api(base, `/api/rounds/${roundId}/me`);
    assert.equal(noToken.status, 401);
  });

  it("lets only the host reset a completed round without hiding results beforehand", async () => {
    const created = await api(base, "/api/rounds", {
      method: "POST",
      body: { hostName: "阿明" },
    });
    const { roundId, hostToken, participantToken } = created.body;
    const mei = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿美" },
    });
    const keung = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿強" },
    });
    const tokens = [
      participantToken,
      mei.body.participantToken,
      keung.body.participantToken,
    ];

    const early = await api(base, `/api/rounds/${roundId}/reset`, {
      method: "POST",
      token: hostToken,
    });
    assert.equal(early.status, 409);

    await api(base, `/api/rounds/${roundId}/start`, {
      method: "POST",
      token: hostToken,
    });

    const drawnReset = await api(base, `/api/rounds/${roundId}/reset`, {
      method: "POST",
      token: hostToken,
    });
    assert.equal(drawnReset.status, 409);

    for (let i = 0; i < tokens.length; i++) {
      let giverToken = null;
      for (const token of tokens) {
        const view = await api(base, `/api/rounds/${roundId}/me`, { token });
        if (view.body.yourTurn) giverToken = token;
      }
      assert.ok(giverToken);
      const given = await api(base, `/api/rounds/${roundId}/given`, {
        method: "POST",
        token: giverToken,
      });
      assert.equal(given.status, 200);
    }

    const beforeReset = await api(base, `/api/rounds/${roundId}/me`, {
      token: mei.body.participantToken,
    });
    assert.equal(beforeReset.body.status, "completed");
    assert.equal(beforeReset.body.results.length, 3);

    const participantReset = await api(base, `/api/rounds/${roundId}/reset`, {
      method: "POST",
      token: mei.body.participantToken,
    });
    assert.equal(participantReset.status, 401);

    const stillComplete = await api(base, `/api/rounds/${roundId}/me`, {
      token: mei.body.participantToken,
    });
    assert.equal(stillComplete.body.status, "completed");
    assert.equal(stillComplete.body.results.length, 3);

    const reset = await api(base, `/api/rounds/${roundId}/reset`, {
      method: "POST",
      token: hostToken,
    });
    assert.equal(reset.status, 200);
    assert.equal(reset.body.status, "registering");
    assert.deepEqual(reset.body.participantNames, ["阿明", "阿美", "阿強"]);

    const afterReset = await api(base, `/api/rounds/${roundId}/me`, {
      token: mei.body.participantToken,
    });
    assert.equal(afterReset.body.status, "registering");
    assert.equal(afterReset.body.results, undefined);
    assert.deepEqual(afterReset.body.participantNames, ["阿明", "阿美", "阿強"]);
  });

  it("does not unlock the next person until 已送出", async () => {
    const created = await api(base, "/api/rounds", {
      method: "POST",
      body: { hostName: "阿明" },
    });
    const { roundId, hostToken, participantToken } = created.body;
    const mei = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿美" },
    });
    const keung = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿強" },
    });
    await api(base, `/api/rounds/${roundId}/start`, {
      method: "POST",
      token: hostToken,
    });

    const people = [
      { name: "阿明", token: participantToken },
      { name: "阿美", token: mei.body.participantToken },
      { name: "阿強", token: keung.body.participantToken },
    ];

    let giver;
    for (const person of people) {
      const view = await api(base, `/api/rounds/${roundId}/me`, {
        token: person.token,
      });
      if (view.body.yourTurn) giver = { ...person, targetName: view.body.targetName };
    }
    assert.ok(giver);

    const recipient = people.find((p) => p.name === giver.targetName);
    const before = await api(base, `/api/rounds/${roundId}/me`, {
      token: recipient.token,
    });
    assert.equal(before.body.yourTurn, false);
    assert.equal(before.body.targetName, undefined);

    const stolen = await api(base, `/api/rounds/${roundId}/given`, {
      method: "POST",
      token: recipient.token,
    });
    assert.equal(stolen.status, 403);

    const stillWaiting = await api(base, `/api/rounds/${roundId}/me`, {
      token: recipient.token,
    });
    assert.equal(stillWaiting.body.yourTurn, false);
    assert.equal(stillWaiting.body.targetName, undefined);

    const given = await api(base, `/api/rounds/${roundId}/given`, {
      method: "POST",
      token: giver.token,
    });
    assert.equal(given.status, 200);

    const after = await api(base, `/api/rounds/${roundId}/me`, {
      token: recipient.token,
    });
    assert.equal(after.body.yourTurn, true);
    assert.equal(typeof after.body.targetName, "string");
  });

  it("keeps round state after the server restarts", async () => {
    const created = await api(base, "/api/rounds", {
      method: "POST",
      body: { hostName: "阿明" },
    });
    const { roundId, hostToken, participantToken } = created.body;
    await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿美" },
    });
    const keung = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿強" },
    });
    await api(base, `/api/rounds/${roundId}/start`, {
      method: "POST",
      token: hostToken,
    });

    const before = await api(base, `/api/rounds/${roundId}/me`, {
      token: participantToken,
    });

    await new Promise((resolve) => server.close(resolve));
    app = createApp({ dataDir });
    ({ server, base } = await listen(app));

    const restoredHost = await api(base, `/api/rounds/${roundId}/host`, {
      token: hostToken,
    });
    assert.equal(restoredHost.status, 200);
    assert.equal(restoredHost.body.status, "drawn");
    assert.deepEqual(restoredHost.body.participantNames, ["阿明", "阿美", "阿強"]);

    const restoredMe = await api(base, `/api/rounds/${roundId}/me`, {
      token: participantToken,
    });
    assert.equal(restoredMe.status, 200);
    assert.equal(restoredMe.body.status, "drawn");
    assert.equal(restoredMe.body.yourTurn, before.body.yourTurn);
    assert.equal(restoredMe.body.targetName, before.body.targetName);

    const restoredKeung = await api(base, `/api/rounds/${roundId}/me`, {
      token: keung.body.participantToken,
    });
    assert.equal(restoredKeung.status, 200);
    if (!restoredKeung.body.yourTurn) {
      assert.equal(restoredKeung.body.targetName, undefined);
    }
  });

  it("rejects a stranger reading someone else's assignment", async () => {
    const created = await api(base, "/api/rounds", {
      method: "POST",
      body: { hostName: "阿明" },
    });
    const { roundId, hostToken } = created.body;
    const mei = await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿美" },
    });
    await api(base, `/api/rounds/${roundId}/join`, {
      method: "POST",
      body: { name: "阿強" },
    });
    await api(base, `/api/rounds/${roundId}/start`, {
      method: "POST",
      token: hostToken,
    });

    const noToken = await api(base, `/api/rounds/${roundId}/me`);
    assert.equal(noToken.status, 401);

    const wrong = await api(base, `/api/rounds/${roundId}/me`, {
      token: "not-a-real-token",
    });
    assert.equal(wrong.status, 401);

    const meiView = await api(base, `/api/rounds/${roundId}/me`, {
      token: mei.body.participantToken,
    });
    const publicRound = await api(base, `/api/rounds/${roundId}`);
    assert.equal(publicRound.status, 200);
    assert.equal(publicRound.body.pairings, undefined);
    assertNoForeignTargets(publicRound.body, undefined);
    if (!meiView.body.yourTurn) {
      assert.equal(meiView.body.targetName, undefined);
    }
  });

  it("shows names as plain text in the page shell", async () => {
    const page = await fetch(`${base}/`);
    const html = await page.text();
    const script = await fetch(`${base}/app.js`);
    const js = await script.text();
    assert.equal(html.includes("innerHTML"), false);
    assert.equal(js.includes("innerHTML"), false);
    assert.match(js, /textContent|createTextNode/);
  });
});
