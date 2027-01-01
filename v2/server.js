import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, "public");
const MIN_PARTICIPANTS = 3;
const MAX_PARTICIPANTS = 40;
const MAX_NAME_LENGTH = 20;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".ico": "image/x-icon",
};

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

function newToken() {
  return randomBytes(24).toString("hex");
}

function newRoundId() {
  return randomBytes(9).toString("base64url");
}

function safeEqualHex(a, b) {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function normalizeName(value) {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");
}

function validateName(name) {
  if (!name) return "請輸入名字";
  if (name.length > MAX_NAME_LENGTH) return `名字最多 ${MAX_NAME_LENGTH} 個字`;
  return null;
}

function shuffle(items) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randomBytes(4).readUInt32BE(0) % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildCycle(names) {
  const order = shuffle(names);
  const assignment = {};
  for (let i = 0; i < order.length; i++) {
    assignment[order[i]] = order[(i + 1) % order.length];
  }
  return { order, assignment, currentGiver: order[0] };
}

function send(res, status, body, headers = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type":
      typeof body === "string"
        ? "text/plain; charset=utf-8"
        : "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    ...headers,
  });
  res.end(payload);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 16_384) {
        reject(Object.assign(new Error("too large"), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(Object.assign(new Error("invalid json"), { status: 400 }));
      }
    });
    req.on("error", reject);
  });
}

function bearer(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

export function createApp({ dataDir }) {
  const storePath = join(dataDir, "rounds.json");
  let state = { rounds: {} };
  let writeQueue = Promise.resolve();

  async function load() {
    await mkdir(dataDir, { recursive: true });
    try {
      const raw = await readFile(storePath, "utf8");
      const parsed = JSON.parse(raw);
      state = parsed && parsed.rounds ? parsed : { rounds: {} };
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
      state = { rounds: {} };
    }
  }

  function persist() {
    writeQueue = writeQueue.then(async () => {
      const tmp = `${storePath}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(state), "utf8");
      await rename(tmp, storePath);
    });
    return writeQueue;
  }

  const ready = load();

  function findParticipant(round, token) {
    if (!token) return null;
    const hashed = hashToken(token);
    return (
      round.participants.find((p) => safeEqualHex(p.tokenHash, hashed)) || null
    );
  }

  function isHost(round, token) {
    if (!token) return false;
    return safeEqualHex(round.hostTokenHash, hashToken(token));
  }

  function publicRound(round) {
    return {
      roundId: round.id,
      status: round.status,
      participantCount: round.participants.length,
      participantNames: round.participants.map((p) => p.name),
      minParticipants: MIN_PARTICIPANTS,
    };
  }

  function meView(round, participant) {
    const view = {
      roundId: round.id,
      status: round.status,
      name: participant.name,
      participantCount: round.participants.length,
      yourTurn: false,
      alreadyGave: round.given.includes(participant.name),
    };

    if (round.status === "registering") {
      view.participantNames = round.participants.map((p) => p.name);
      return view;
    }

    if (round.status === "drawn" && round.currentGiver === participant.name) {
      view.yourTurn = true;
      view.targetName = round.assignment[participant.name];
    }

    if (round.status === "completed" && round.assignment) {
      view.results = round.participants.map((person) => ({
        giver: person.name,
        receiver: round.assignment[person.name],
      }));
    }

    return view;
  }

  function hostView(round) {
    return {
      ...publicRound(round),
      canStart:
        round.status === "registering" &&
        round.participants.length >= MIN_PARTICIPANTS,
    };
  }

  async function handleApi(req, res, url) {
    await ready;
    const parts = url.pathname.split("/").filter(Boolean);

    if (req.method === "GET" && url.pathname === "/api/health") {
      send(res, 200, { ok: true });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/rounds") {
      const body = await readBody(req);
      const hostName = normalizeName(body.hostName);
      const nameError = validateName(hostName);
      if (nameError) {
        send(res, 400, { error: nameError });
        return;
      }

      const roundId = newRoundId();
      const hostToken = newToken();
      const participantToken = newToken();
      state.rounds[roundId] = {
        id: roundId,
        hostTokenHash: hashToken(hostToken),
        status: "registering",
        participants: [
          { name: hostName, tokenHash: hashToken(participantToken) },
        ],
        assignment: null,
        currentGiver: null,
        given: [],
      };
      await persist();
      send(res, 201, {
        roundId,
        hostToken,
        participantToken,
        sharePath: `/r/${roundId}`,
      });
      return;
    }

    if (parts[0] !== "api" || parts[1] !== "rounds" || !parts[2]) {
      send(res, 404, { error: "找不到這個回合" });
      return;
    }

    const round = state.rounds[parts[2]];
    if (!round) {
      send(res, 404, { error: "找不到這個回合" });
      return;
    }

    const token = bearer(req);

    if (req.method === "GET" && parts.length === 3) {
      send(res, 200, publicRound(round));
      return;
    }

    if (req.method === "POST" && parts[3] === "join") {
      if (round.status !== "registering") {
        send(res, 409, { error: "報名已截止" });
        return;
      }
      if (round.participants.length >= MAX_PARTICIPANTS) {
        send(res, 409, { error: "人數已滿" });
        return;
      }
      const body = await readBody(req);
      const name = normalizeName(body.name);
      const nameError = validateName(name);
      if (nameError) {
        send(res, 400, { error: nameError });
        return;
      }
      const taken = round.participants.some(
        (p) => p.name.toLocaleLowerCase("zh-Hant") === name.toLocaleLowerCase("zh-Hant")
      );
      if (taken) {
        send(res, 409, { error: "這個名字已經有人用了" });
        return;
      }
      const participantToken = newToken();
      round.participants.push({
        name,
        tokenHash: hashToken(participantToken),
      });
      await persist();
      send(res, 201, { participantToken, name });
      return;
    }

    if (req.method === "GET" && parts[3] === "host") {
      if (!isHost(round, token)) {
        send(res, 401, { error: "需要主持人身份" });
        return;
      }
      send(res, 200, hostView(round));
      return;
    }

    if (req.method === "POST" && parts[3] === "reset") {
      if (!isHost(round, token)) {
        send(res, 401, { error: "需要主持人身份" });
        return;
      }
      if (round.status !== "completed") {
        send(res, 409, { error: "要等今次交換完成先可以重新開始" });
        return;
      }
      round.status = "registering";
      round.assignment = null;
      round.currentGiver = null;
      round.given = [];
      await persist();
      send(res, 200, hostView(round));
      return;
    }

    if (req.method === "POST" && parts[3] === "start") {
      if (!isHost(round, token)) {
        send(res, 401, { error: "需要主持人身份" });
        return;
      }
      if (round.status !== "registering") {
        send(res, 409, { error: "這個回合已經開始" });
        return;
      }
      if (round.participants.length < MIN_PARTICIPANTS) {
        send(res, 400, { error: `至少需要 ${MIN_PARTICIPANTS} 人才能開始` });
        return;
      }
      const names = round.participants.map((p) => p.name);
      const cycle = buildCycle(names);
      round.assignment = cycle.assignment;
      round.currentGiver = cycle.currentGiver;
      round.status = "drawn";
      round.given = [];
      await persist();
      send(res, 200, hostView(round));
      return;
    }

    if (req.method === "GET" && parts[3] === "me") {
      const participant = findParticipant(round, token);
      if (!participant) {
        send(res, 401, { error: "請先在這部電話報名" });
        return;
      }
      send(res, 200, meView(round, participant));
      return;
    }

    if (req.method === "POST" && parts[3] === "given") {
      const participant = findParticipant(round, token);
      if (!participant) {
        send(res, 401, { error: "請先在這部電話報名" });
        return;
      }
      if (round.status !== "drawn") {
        send(res, 409, { error: "現在不能確認送出" });
        return;
      }
      if (round.currentGiver !== participant.name) {
        send(res, 403, { error: "未輪到你" });
        return;
      }

      const target = round.assignment[participant.name];
      round.given.push(participant.name);
      if (round.given.length >= round.participants.length) {
        round.status = "completed";
        round.currentGiver = null;
      } else {
        round.currentGiver = target;
      }
      await persist();
      send(res, 200, meView(round, participant));
      return;
    }

    send(res, 404, { error: "找不到這個操作" });
  }

  async function handleStatic(req, res, url) {
    let pathname = decodeURIComponent(url.pathname);
    if (pathname === "/" || pathname.startsWith("/r/")) pathname = "/index.html";
    const relative = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, "");
    const filePath = join(PUBLIC_DIR, relative);
    if (!filePath.startsWith(PUBLIC_DIR)) {
      send(res, 403, "forbidden");
      return;
    }
    try {
      const data = await readFile(filePath);
      res.writeHead(200, {
        "Content-Type": MIME[extname(filePath)] || "application/octet-stream",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Cache-Control": filePath.endsWith("index.html")
          ? "no-cache"
          : "public, max-age=300",
      });
      res.end(data);
    } catch {
      send(res, 404, "not found");
    }
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname.startsWith("/api/")) {
        await handleApi(req, res, url);
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        send(res, 405, { error: "不支援這個方法" });
        return;
      }
      await handleStatic(req, res, url);
    } catch (err) {
      const status = err.status || 500;
      send(res, status, { error: status === 500 ? "伺服器發生錯誤" : err.message });
    }
  });
}

const isDirectRun = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isDirectRun) {
  const dataDir = process.env.DATA_DIR || join(__dirname, "data");
  const port = Number(process.env.PORT || 8089);
  const host = process.env.HOST || "0.0.0.0";
  const server = createApp({ dataDir });
  server.listen(port, host, () => {
    console.log(`giftcentipede v2 listening on ${host}:${port}`);
  });
}
