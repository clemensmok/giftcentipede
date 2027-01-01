const app = document.getElementById("app");
const storageKey = (roundId) => `giftcentipede:v2:${roundId}`;

function loadSession(roundId) {
  try {
    return JSON.parse(localStorage.getItem(storageKey(roundId)) || "null");
  } catch {
    return null;
  }
}

function saveSession(roundId, session) {
  localStorage.setItem(storageKey(roundId), JSON.stringify(session));
}

function currentRoundId() {
  const match = location.pathname.match(/^\/r\/([^/]+)/);
  return match ? match[1] : null;
}

async function api(path, { method = "GET", token, body } = {}) {
  const headers = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const res = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const error = new Error(data.error || "發生錯誤");
    error.status = res.status;
    throw error;
  }
  return data;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === "className") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key.startsWith("on") && typeof value === "function") {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (value !== undefined && value !== null) {
      node.setAttribute(key, value);
    }
  }
  for (const child of children) {
    if (child) node.appendChild(child);
  }
  return node;
}

function setView(nodes) {
  app.replaceChildren(...nodes);
}

function nameList(names) {
  return el(
    "div",
    { className: "names" },
    names.map((name) => el("span", { className: "chip", text: name }))
  );
}

function prefersReducedMotion() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function startFallingDecor() {
  const layer = document.getElementById("fallLayer");
  if (!layer || prefersReducedMotion() || layer.childElementCount) return;
  const icons = ["🎁", "🎀", "✨", "⭐"];
  for (let i = 0; i < 14; i++) {
    const item = document.createElement("span");
    item.className = "fall-item";
    item.textContent = icons[i % icons.length];
    item.style.left = `${(i * 7 + 4) % 100}%`;
    item.style.animationDuration = `${10 + (i % 5) * 2}s`;
    item.style.animationDelay = `${(i % 6) * 0.8}s`;
    item.style.fontSize = `${0.9 + (i % 3) * 0.25}rem`;
    layer.appendChild(item);
  }
}

function burstConfetti() {
  if (prefersReducedMotion()) return;
  const colors = ["#c41e3a", "#ffd700", "#228b22", "#fff"];
  for (let i = 0; i < 28; i++) {
    const bit = document.createElement("span");
    bit.className = "confetti";
    bit.style.left = `${Math.random() * 100}%`;
    bit.style.top = "-8px";
    bit.style.background = colors[i % colors.length];
    bit.style.animationDelay = `${Math.random() * 0.25}s`;
    document.body.appendChild(bit);
    setTimeout(() => bit.remove(), 1800);
  }
}

function giftBox() {
  const box = el("div", { className: "gift-box shake", "aria-hidden": "true" }, [
    el("div", { className: "lid" }),
    el("div", { className: "box" }),
    el("div", { className: "ribbon" }),
    el("div", { className: "bow" }),
  ]);
  if (!prefersReducedMotion()) {
    setTimeout(() => box.classList.add("open"), 700);
  } else {
    box.classList.remove("shake");
    box.classList.add("open");
  }
  return el("div", { className: "gift-stage" }, [box]);
}

function renderHome() {
  const nameInput = el("input", {
    id: "hostName",
    maxlength: "20",
    placeholder: "例如：阿明",
    autocomplete: "nickname",
  });
  const error = el("p", { className: "error" });
  const button = el("button", {
    className: "gold",
    text: "建立回合",
    onClick: async () => {
      error.textContent = "";
      button.disabled = true;
      try {
        const created = await api("/api/rounds", {
          method: "POST",
          body: { hostName: nameInput.value },
        });
        saveSession(created.roundId, {
          hostToken: created.hostToken,
          participantToken: created.participantToken,
        });
        location.href = created.sharePath;
      } catch (err) {
        error.textContent = err.message;
        button.disabled = false;
      }
    },
  });

  setView([
    el("div", { className: "stack" }, [
      giftBox(),
      el("p", {
        className: "muted",
        text: "建立之後，將連結傳俾朋友。大家用自己電話打開、輸入自己個名。主持人開始之後，每次只得一個人見到自己要送俾邊個。",
      }),
      el("label", { for: "hostName", text: "你的名字" }),
      nameInput,
      error,
      button,
    ]),
  ]);
}

function renderJoin(round, roundId) {
  const closed = round.status !== "registering";
  const existingInput = document.getElementById("joinName");
  const existingForm = app.querySelector("[data-join-form]");
  if (!closed && existingInput && existingForm) {
    const namesBox = existingForm.querySelector("[data-join-names]");
    if (namesBox) namesBox.replaceChildren(nameList(round.participantNames || []));
    return;
  }

  const nameInput = el("input", {
    id: "joinName",
    maxlength: "20",
    placeholder: "輸入你的名字",
    autocomplete: "nickname",
  });
  const error = el("p", { className: "error" });
  const button = el("button", {
    className: "primary",
    text: "加入回合",
    onClick: async () => {
      error.textContent = "";
      button.disabled = true;
      try {
        const joined = await api(`/api/rounds/${roundId}/join`, {
          method: "POST",
          body: { name: nameInput.value },
        });
        const session = loadSession(roundId) || {};
        session.participantToken = joined.participantToken;
        saveSession(roundId, session);
        await renderRound();
      } catch (err) {
        error.textContent = err.message;
        button.disabled = false;
      }
    },
  });

  setView([
    el("div", { className: "stack", "data-join-form": "1" }, [
      el("p", {
        className: "muted",
        text: closed
          ? "這個回合已經開始，不能再加入。"
          : "輸入你的名字加入。請用自己的電話，不要共用。",
      }),
      el("div", { "data-join-names": "1" }, [nameList(round.participantNames || [])]),
      closed ? null : el("label", { for: "joinName", text: "你的名字" }),
      closed ? null : nameInput,
      error,
      closed ? null : button,
    ]),
  ]);
}

function renderHostControls(roundId, session, host) {
  const shareUrl = `${location.origin}/r/${roundId}`;
  const copyBtn = el("button", {
    className: "ghost",
    text: "複製分享連結",
    onClick: async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copyBtn.textContent = "已複製";
      } catch {
        copyBtn.textContent = "請長按下面連結複製";
      }
    },
  });
  const startBtn = el("button", {
    className: "gold",
    text: host.canStart ? "截止報名並開始" : "至少 3 人才能開始",
    onClick: async () => {
      startBtn.disabled = true;
      try {
        await api(`/api/rounds/${roundId}/start`, {
          method: "POST",
          token: session.hostToken,
        });
        await renderRound();
      } catch (err) {
        startBtn.disabled = false;
        alert(err.message);
      }
    },
  });
  startBtn.disabled = !host.canStart;

  return el("div", { className: "stack", "data-host-lobby": "1" }, [
    el("p", { className: "muted", text: "你是主持人。開始之後，你都只會在輪到自己時見到送禮對象。" }),
    el("div", { className: "linkbox", text: shareUrl }),
    copyBtn,
    startBtn,
  ]);
}

function updateHostLobby(host) {
  const lobby = app.querySelector("[data-host-lobby]");
  if (!lobby) return false;
  const startBtn = lobby.querySelector("button.gold");
  if (startBtn) {
    startBtn.disabled = !host.canStart;
    startBtn.textContent = host.canStart ? "截止報名並開始" : "至少 3 人才能開始";
  }
  return true;
}

function renderMe(me, roundId, session, isHost = false) {
  const blocks = [];

  if (me.status === "registering") {
    blocks.push(
      el("p", { className: "muted", text: `你已報名：${me.name}` }),
      el("p", {
        className: "muted",
        text: isHost
          ? "等人齊之後，撳上面「截止報名並開始」。重新整理都不會失去身份。"
          : "等主持人截止報名並開始。重新整理都不會失去身份。",
      }),
      el("div", { "data-me-names": "1" }, [nameList(me.participantNames || [])])
    );
  } else if (me.status === "completed") {
    const rows = Array.isArray(me.results) ? me.results : [];
    blocks.push(
      el("p", { className: "muted", text: "全部人都已送出。以下是今次全部分配：" }),
      el(
        "div",
        { className: "results" },
        rows.map((row, index) =>
          el("div", {
            className: prefersReducedMotion() ? "result-row" : "result-row fly",
            style: prefersReducedMotion() ? undefined : `animation-delay: ${index * 0.12}s`,
          }, [
            el("span", { className: "result-giver", text: row.giver }),
            el("span", { className: "result-arrow", text: "→" }),
            el("span", { className: "result-receiver", text: row.receiver }),
          ])
        )
      )
    );
    if (isHost && session.hostToken) {
      const resetBtn = el("button", {
        className: "ghost",
        text: "重新開始",
        onClick: async () => {
          resetBtn.disabled = true;
          try {
            await api(`/api/rounds/${roundId}/reset`, {
              method: "POST",
              token: session.hostToken,
            });
            const sessionNow = loadSession(roundId) || session;
            delete sessionNow.myTarget;
            saveSession(roundId, sessionNow);
            lastPaintKey = "";
            celebratedRound = "";
            await renderRound();
          } catch (err) {
            resetBtn.disabled = false;
            alert(err.message);
          }
        },
      });
      blocks.push(
        el("p", {
          className: "muted",
          text: "重新開始會保留而家呢班人同同一條連結，方便再開一輪。",
        }),
        resetBtn
      );
    }
  } else if (me.yourTurn) {
    const remembered = me.targetName;
    if (remembered) {
      const sessionNow = loadSession(roundId) || session;
      sessionNow.myTarget = remembered;
      saveSession(roundId, sessionNow);
    }
    const giveBtn = el("button", {
      className: "gold",
      text: "已送出",
      onClick: async () => {
        giveBtn.disabled = true;
        try {
          await api(`/api/rounds/${roundId}/given`, {
            method: "POST",
            token: session.participantToken,
          });
          await renderRound();
        } catch (err) {
          giveBtn.disabled = false;
          alert(err.message);
        }
      },
    });
    blocks.push(
      el("div", { className: prefersReducedMotion() ? "reveal" : "reveal sparkle" }, [
        el("div", { className: "who", text: `${me.name}，你要送禮俾` }),
        el("div", { className: prefersReducedMotion() ? "target" : "target pop", text: remembered || "" }),
      ]),
      el("p", { className: "muted", text: "送出之後先撳「已送出」。下一個人要等你確認，先會見到自己的對象。" }),
      giveBtn
    );
  } else if (me.alreadyGave) {
    const mine = (loadSession(roundId) || {}).myTarget;
    blocks.push(
      el("p", { className: "muted", text: "你已確認送出。" }),
      mine
        ? el("p", { className: "muted", text: `你記得自己要送俾：${mine}` })
        : el("p", { className: "muted", text: "請等候其他人完成。" })
    );
  } else {
    blocks.push(
      el("p", { className: "muted", text: `${me.name}，未輪到你。` }),
      el("p", { className: "muted", text: "上一個人確認已送出之後，如果你係收禮嗰位，就會輪到你。" })
    );
  }

  return el("div", { className: "stack", "data-me-panel": "1" }, blocks);
}

let pollTimer = null;
let renderInFlight = null;
let lastPaintKey = "";
let celebratedRound = "";

async function renderRound() {
  while (renderInFlight) await renderInFlight;

  renderInFlight = (async () => {
    const roundId = currentRoundId();
    if (!roundId) {
      renderHome();
      return;
    }

    try {
      const round = await api(`/api/rounds/${roundId}`);
      const session = loadSession(roundId);
      const nodes = [];

      let host = null;
      if (session?.hostToken) {
        host = await api(`/api/rounds/${roundId}/host`, { token: session.hostToken });
      }

      if (session?.participantToken) {
        const me = await api(`/api/rounds/${roundId}/me`, {
          token: session.participantToken,
        });
        if (
          me.status === "registering" &&
          app.querySelector("[data-host-lobby]") &&
          app.querySelector("[data-me-panel]")
        ) {
          if (host) updateHostLobby(host);
          const namesBox = app.querySelector("[data-me-names]");
          if (namesBox) {
            namesBox.replaceChildren(nameList(me.participantNames || []));
          }
          return;
        }
        if (host?.status === "registering") {
          nodes.push(renderHostControls(roundId, session, host));
        }
        nodes.push(renderMe(me, roundId, session, Boolean(session.hostToken)));

        const paintKey = [
          roundId,
          me.status,
          me.yourTurn ? "turn" : "wait",
          me.targetName || "",
          me.alreadyGave ? "gave" : "",
          (me.results || []).map((row) => `${row.giver}>${row.receiver}`).join("|"),
        ].join(":");
        if (paintKey === lastPaintKey) return;
        lastPaintKey = paintKey;
        setView(nodes);
        if (me.status === "completed" && celebratedRound !== roundId) {
          celebratedRound = roundId;
          burstConfetti();
        }
        return;
      } else {
        renderJoin(round, roundId);
        return;
      }

      setView(nodes);
    } catch (err) {
      setView([el("p", { className: "error", text: err.message })]);
    }
  })();

  try {
    await renderInFlight;
  } finally {
    renderInFlight = null;
  }
}

async function pollLoop() {
  try {
    if (currentRoundId()) await renderRound();
  } finally {
    pollTimer = setTimeout(pollLoop, 1000);
  }
}

startFallingDecor();
renderRound().finally(() => {
  pollTimer = setTimeout(pollLoop, 1000);
});
