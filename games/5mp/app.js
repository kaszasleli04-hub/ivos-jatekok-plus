(function () {
  "use strict";

  const STORAGE_KEY = "ivos_5mp_plus_state_v1";
  const PROMPTS = window.FIVE_SEC_PROMPTS || [];
  const CIRC = 2 * Math.PI * 60;
  const DURATION_MS = 5000;

  let state = loadState();
  let timerRaf = null;
  let timerStart = 0;
  let timerRunning = false;
  let timerExpired = false;
  let lastBeepSec = 6;
  let audioCtx = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function defaultState() {
    return {
      players: ["Anna", "Bence", "Dani", "Lili"],
      targetScore: 7,
      nsfwMode: "off",
      muted: false,
      usedIds: [],
      game: null
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const p = JSON.parse(raw);
      return {
        players: Array.isArray(p.players) && p.players.length >= 2 ? p.players.slice(0, 16) : defaultState().players,
        targetScore: [5, 7, 10].includes(p.targetScore) ? p.targetScore : 7,
        nsfwMode: ["off", "mixed", "only"].includes(p.nsfwMode) ? p.nsfwMode : "off",
        muted: Boolean(p.muted),
        usedIds: Array.isArray(p.usedIds) ? p.usedIds : [],
        game: null
      };
    } catch (_) {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        players: state.players,
        targetScore: state.targetScore,
        nsfwMode: state.nsfwMode,
        muted: state.muted,
        usedIds: state.usedIds
      }));
    } catch (_) {}
  }

  function haptic(type) {
    try {
      if (window.AndroidBridge && typeof window.AndroidBridge.vibrate === "function") {
        window.AndroidBridge.vibrate(type || "light");
      }
    } catch (_) {}
  }

  function ensureAudio() {
    if (state.muted) return null;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audioCtx = new Ctx();
      }
      if (audioCtx && audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function beep(freq, dur, type, vol, delay) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(vol || 0.09, now + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + dur + 0.02);
    } catch (_) {}
  }

  function playBuzzer() {
    beep(155, 0.34, "sawtooth", 0.14, 0);
    beep(132, 0.42, "square", 0.10, 0.12);
    haptic("buzz");
  }

  function playWin() {
    beep(523, 0.14, "triangle", 0.11, 0);
    beep(659, 0.14, "triangle", 0.11, 0.09);
    beep(784, 0.24, "triangle", 0.12, 0.18);
    haptic("win");
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2000);
  }

  function showScreen(name) {
    ["screen-home", "screen-game", "screen-result"].forEach((id) => {
      $(id).classList.toggle("active", id === "screen-" + name);
    });
  }

  function getPool() {
    return PROMPTS.filter((p) => {
      if (state.nsfwMode === "off") return !p.nsfw;
      if (state.nsfwMode === "only") return Boolean(p.nsfw);
      return true;
    });
  }

  function drawPrompt(excludeId) {
    const pool = getPool();
    const used = new Set(state.usedIds);
    let avail = pool.filter((p) => !used.has(p.id) && p.id !== excludeId);
    if (!avail.length) {
      const poolIds = new Set(pool.map((p) => p.id));
      state.usedIds = state.usedIds.filter((id) => !poolIds.has(id));
      avail = pool.filter((p) => p.id !== excludeId);
      showToast("Összes kártya lement — újraindítva!");
    }
    const chosen = avail[Math.floor(Math.random() * avail.length)] || pool[0];
    return chosen;
  }

  // Home rendering
  function renderHome() {
    stopTimer();
    const list = $("players-setup-list");
    list.innerHTML = "";
    $("player-count-lbl").textContent = String(state.players.length);
    $("btn-add-player").disabled = state.players.length >= 16;

    state.players.forEach((name, idx) => {
      const row = document.createElement("div");
      row.className = "player-input-row";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.maxLength = 14;
      inp.value = name;
      inp.placeholder = (idx + 1) + ". játékos";
      inp.addEventListener("input", () => {
        state.players[idx] = inp.value;
        saveState();
      });
      row.appendChild(inp);

      if (state.players.length > 2) {
        const rm = document.createElement("button");
        rm.type = "button";
        rm.className = "rm-player";
        rm.textContent = "×";
        rm.setAttribute("aria-label", "Játékos törlése");
        rm.addEventListener("click", () => {
          state.players.splice(idx, 1);
          saveState();
          renderHome();
        });
        row.appendChild(rm);
      }
      list.appendChild(row);
    });

    document.querySelectorAll("#target-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.target) === state.targetScore);
    });
    document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.nsfw === state.nsfwMode);
    });
    const hint = $("nsfw-hint");
    hint.classList.toggle("is-nsfw", state.nsfwMode !== "off");
    hint.textContent = state.nsfwMode === "off" ? "Csak általános" : state.nsfwMode === "mixed" ? "Általános + 18+" : "Csak 18+ pikáns";

    const pool = getPool();
    const used = new Set(state.usedIds);
    const left = pool.filter((p) => !used.has(p.id)).length;
    $("bank-summary").textContent = pool.length + " kártya · " + left + " új";
  }

  // Timer
  function resetTimerUI() {
    timerRunning = false;
    timerExpired = false;
    lastBeepSec = 6;
    $("timer-ring").style.strokeDashoffset = "0";
    $("timer-ring").classList.remove("warn", "danger");
    $("timer-val").textContent = "5.0";
    $("timer-sub").textContent = "INDÍT";
    $("prompt-card").classList.remove("expired");
    $("status-hint").classList.remove("buzz");
    $("status-hint").textContent = "Olvasd fel, aztán koppints az órára!";
  }

  function stopTimer() {
    if (timerRaf) {
      cancelAnimationFrame(timerRaf);
      timerRaf = null;
    }
    timerRunning = false;
  }

  function tickTimer() {
    if (!timerRunning) return;
    const elapsed = performance.now() - timerStart;
    const leftMs = Math.max(0, DURATION_MS - elapsed);
    const frac = leftMs / DURATION_MS;

    $("timer-val").textContent = (leftMs / 1000).toFixed(1);
    $("timer-ring").style.strokeDashoffset = String(CIRC * (1 - frac));

    const secCeil = Math.ceil(leftMs / 1000);
    if (leftMs > 0 && secCeil < lastBeepSec && secCeil <= 5) {
      lastBeepSec = secCeil;
      beep(secCeil <= 2 ? 780 : 540, 0.06, "sine", 0.07, 0);
      haptic("light");
    }

    const ring = $("timer-ring");
    ring.classList.toggle("warn", leftMs <= 2500 && leftMs > 1200);
    ring.classList.toggle("danger", leftMs <= 1200);

    if (leftMs <= 0) {
      timerRunning = false;
      timerExpired = true;
      timerRaf = null;
      $("timer-val").textContent = "0.0";
      $("timer-sub").textContent = "ÚJRA";
      $("prompt-card").classList.add("expired");
      $("status-hint").classList.add("buzz");
      $("status-hint").textContent = "LEJÁRT! Iszik egy kortyot!";
      playBuzzer();
      return;
    }
    timerRaf = requestAnimationFrame(tickTimer);
  }

  function toggleTimer() {
    ensureAudio();
    if (timerRunning) {
      stopTimer();
      $("timer-sub").textContent = "ÚJRA";
      $("status-hint").textContent = "Megállítva — koppints az újrakezdéshez";
      return;
    }
    resetTimerUI();
    timerRunning = true;
    timerStart = performance.now();
    lastBeepSec = 6;
    $("timer-sub").textContent = "STOP";
    $("status-hint").textContent = "Gyerünk! 3 válasz!";
    beep(660, 0.08, "triangle", 0.09, 0);
    haptic("medium");
    timerRaf = requestAnimationFrame(tickTimer);
  }

  // Gameplay
  function startGame() {
    const cleanPlayers = state.players.map((n, i) => (n && n.trim() ? n.trim().slice(0, 14) : (i + 1) + ". játékos"));
    state.players = cleanPlayers;
    saveState();
    const first = drawPrompt(null);
    state.game = {
      players: cleanPlayers.slice(),
      scores: cleanPlayers.map(() => 0),
      turn: 0,
      target: state.targetScore,
      current: first
    };
    showScreen("game");
    renderGame();
    haptic("medium");
  }

  function renderGame() {
    const g = state.game;
    if (!g) return;
    stopTimer();
    resetTimerUI();

    $("icon-snd-on").classList.toggle("hidden", state.muted);
    $("icon-snd-off").classList.toggle("hidden", !state.muted);

    $("turn-name").textContent = g.players[g.turn];
    $("card-cat").textContent = g.current.cat;
    $("card-nsfw").classList.toggle("hidden", !g.current.nsfw);
    $("prompt-text").textContent = g.current.t;

    const strip = $("score-strip");
    strip.innerHTML = "";
    g.players.forEach((name, idx) => {
      const chip = document.createElement("div");
      chip.className = "score-chip" + (idx === g.turn ? " active" : "");
      chip.innerHTML = "<span></span><strong></strong>";
      chip.children[0].textContent = name;
      chip.children[1].textContent = g.scores[idx] + "/" + g.target;
      strip.appendChild(chip);
    });
  }

  function markUsed(id) {
    if (!state.usedIds.includes(id)) {
      state.usedIds.push(id);
      saveState();
    }
  }

  function skipPrompt() {
    if (!state.game) return;
    markUsed(state.game.current.id);
    state.game.current = drawPrompt(state.game.current.id);
    haptic("skip");
    beep(360, 0.08, "sine", 0.05, 0);
    renderGame();
    showToast("Átugorva — nincs pont");
  }

  function nextTurn(won) {
    const g = state.game;
    if (!g) return;
    stopTimer();
    markUsed(g.current.id);
    if (won) {
      g.scores[g.turn] += 1;
      beep(620, 0.12, "triangle", 0.1, 0);
      beep(820, 0.18, "triangle", 0.1, 0.08);
      haptic("medium");
      if (g.scores[g.turn] >= g.target) {
        showResult();
        return;
      }
    } else {
      beep(210, 0.18, "sawtooth", 0.08, 0);
      haptic("light");
    }
    g.turn = (g.turn + 1) % g.players.length;
    g.current = drawPrompt(g.current.id);
    renderGame();
  }

  function showResult() {
    const g = state.game;
    const rows = g.players.map((name, idx) => ({ name, score: g.scores[idx] }));
    rows.sort((a, b) => b.score - a.score);
    $("winner-title").textContent = rows[0].name + " nyert!";
    const ol = $("standings-list");
    ol.innerHTML = "";
    rows.forEach((r, idx) => {
      const li = document.createElement("li");
      li.className = "standing-row" + (idx === 0 ? " first" : "");
      li.innerHTML = "<span></span><strong></strong>";
      li.children[0].textContent = (idx + 1) + ". " + r.name;
      li.children[1].textContent = r.score + " pont";
      ol.appendChild(li);
    });
    spawnConfetti();
    playWin();
    showScreen("result");
  }

  function spawnConfetti() {
    const layer = $("confetti");
    layer.innerHTML = "";
    const colors = ["#10B981", "#34D399", "#F59E0B", "#38BDF8", "#FB7185", "#F8FAFC"];
    for (let i = 0; i < 36; i++) {
      const d = document.createElement("div");
      d.className = "confetti-piece";
      d.style.left = Math.random() * 100 + "%";
      d.style.background = colors[i % colors.length];
      d.style.animationDuration = (1.8 + Math.random() * 1.4) + "s";
      d.style.animationDelay = (Math.random() * 0.45) + "s";
      layer.appendChild(d);
    }
  }

  // Events
  $("btn-add-player").addEventListener("click", () => {
    if (state.players.length >= 16) return;
    state.players.push((state.players.length + 1) + ". játékos");
    saveState();
    renderHome();
  });

  document.querySelectorAll("#target-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      state.targetScore = Number(b.dataset.target);
      saveState();
      renderHome();
    });
  });

  document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => {
      state.nsfwMode = b.dataset.nsfw;
      saveState();
      renderHome();
    });
  });

  $("btn-reset-used").addEventListener("click", () => {
    state.usedIds = [];
    saveState();
    renderHome();
    showToast("Összes kártya újra elérhető!");
  });

  $("btn-start").addEventListener("click", startGame);
  $("btn-timer").addEventListener("click", toggleTimer);
  $("btn-skip").addEventListener("click", skipPrompt);
  $("btn-fail").addEventListener("click", () => nextTurn(false));
  $("btn-pass").addEventListener("click", () => nextTurn(true));

  $("btn-sound").addEventListener("click", () => {
    state.muted = !state.muted;
    saveState();
    $("icon-snd-on").classList.toggle("hidden", state.muted);
    $("icon-snd-off").classList.toggle("hidden", !state.muted);
  });

  $("btn-game-menu").addEventListener("click", () => {
    stopTimer();
    showScreen("home");
    renderHome();
  });

  $("btn-again").addEventListener("click", startGame);
  $("btn-result-menu").addEventListener("click", () => {
    showScreen("home");
    renderHome();
  });

  $("btn-open-rules").addEventListener("click", () => $("modal-rules").classList.remove("hidden"));
  $("modal-rules").querySelector(".sheet-close").addEventListener("click", () => $("modal-rules").classList.add("hidden"));
  $("modal-rules").addEventListener("click", (e) => {
    if (e.target === $("modal-rules")) $("modal-rules").classList.add("hidden");
  });

  window.__handleBack = function () {
    if (!$("modal-rules").classList.contains("hidden")) {
      $("modal-rules").classList.add("hidden");
      return true;
    }
    if (!$("screen-home").classList.contains("active")) {
      stopTimer();
      showScreen("home");
      renderHome();
      return true;
    }
    window.location.href = "../../index.html";
    return true;
  };

  renderHome();
})();
