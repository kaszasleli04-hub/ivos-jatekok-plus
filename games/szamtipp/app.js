(function () {
  "use strict";

  const STORAGE_KEY = "ivos_szamtipp_plus_state_v1";
  const PREV_KEY = "";
  const QUESTIONS = window.SZAMTIPP_QUESTIONS || [];
  const MAX_PLAYERS = 16;
  const COLORS = [
    "#38BDF8", "#FB7185", "#34D399", "#FBBF24",
    "#A78BFA", "#FB923C", "#2DD4BF", "#F472B6",
    "#60A5FA", "#FACC15", "#4ADE80", "#E879F9",
    "#F87171", "#22D3EE", "#A3E635", "#C084FC"
  ];

  let state = loadState();
  let undoStack = [];
  let draftGuesses = {};
  let audioCtx = null;
  let toastTimer = null;

  const $ = (id) => document.getElementById(id);

  function defaultState() {
    return {
      players: ["A csapat", "B csapat"],
      totalRounds: 10,
      nsfwMode: "off",
      muted: false,
      usedIds: [],
      game: null
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          players: Array.isArray(p.players) && p.players.length >= 2 ? p.players.slice(0, MAX_PLAYERS) : defaultState().players,
          totalRounds: [5, 10, 15].includes(p.totalRounds) ? p.totalRounds : 10,
          nsfwMode: ["off", "mixed", "only"].includes(p.nsfwMode) ? p.nsfwMode : "off",
          muted: Boolean(p.muted),
          usedIds: Array.isArray(p.usedIds) ? p.usedIds : [],
          game: null
        };
      }
      // Migrate from v1 (2 fixed teams)
      const oldRaw = localStorage.getItem(PREV_KEY);
      if (oldRaw) {
        const o = JSON.parse(oldRaw);
        return {
          players: [
            typeof o.teamA === "string" && o.teamA.trim() ? o.teamA.trim().slice(0, 16) : "A csapat",
            typeof o.teamB === "string" && o.teamB.trim() ? o.teamB.trim().slice(0, 16) : "B csapat"
          ],
          totalRounds: [5, 10, 15].includes(o.totalRounds) ? o.totalRounds : 10,
          nsfwMode: ["off", "mixed", "only"].includes(o.nsfwMode) ? o.nsfwMode : "off",
          muted: Boolean(o.muted),
          usedIds: Array.isArray(o.usedIds) ? o.usedIds : [],
          game: null
        };
      }
      return defaultState();
    } catch (_) {
      return defaultState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        players: state.players,
        totalRounds: state.totalRounds,
        nsfwMode: state.nsfwMode,
        muted: state.muted,
        usedIds: state.usedIds
      }));
    } catch (_) {}
  }

  function pColor(idx) {
    return COLORS[idx % COLORS.length];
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

  function tone(freq, dur, type, vol, delay) {
    const ctx = ensureAudio();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type || "sine";
      osc.frequency.setValueAtTime(freq, now);
      g.gain.setValueAtTime(0.0001, now);
      g.gain.exponentialRampToValueAtTime(vol || 0.08, now + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + dur + 0.02);
    } catch (_) {}
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2100);
  }

  function showScreen(name) {
    ["screen-home", "screen-game", "screen-result"].forEach((id) => {
      $(id).classList.toggle("active", id === "screen-" + name);
    });
  }

  function getPool() {
    return QUESTIONS.filter((q) => {
      if (state.nsfwMode === "off") return !q.nsfw;
      if (state.nsfwMode === "only") return Boolean(q.nsfw);
      return true;
    });
  }

  function drawQuestion(excludeId) {
    const pool = getPool();
    const used = new Set(state.usedIds);
    let avail = pool.filter((q) => !used.has(q.id) && q.id !== excludeId);
    if (!avail.length) {
      const poolIds = new Set(pool.map((q) => q.id));
      state.usedIds = state.usedIds.filter((id) => !poolIds.has(id));
      avail = pool.filter((q) => q.id !== excludeId);
      showToast("Összes kérdés lement — újraindítva!");
    }
    return avail[Math.floor(Math.random() * avail.length)] || pool[0];
  }

  function formatNum(n) {
    return n.toLocaleString("hu-HU", { maximumFractionDigits: 2 });
  }

  function getUnitMultiplier(u) {
    if (!u) return 1;
    const s = u.toLowerCase();
    if (s.includes("mrd") || s.includes("milliárd")) return 1e9;
    if (s.includes("millió") || s === "m $" || s === "m") return 1e6;
    return 1;
  }

  function parseGuess(raw, unit) {
    if (typeof raw !== "string") return null;
    const cleaned = raw.trim().toLowerCase().replace(/\s+/g, "").replace(",", ".");
    if (!cleaned) return null;
    const m = cleaned.match(/^(-?\d+(?:\.\d+)?)(mrd|milliárd|millio|millió|mil|m|k|e)?$/);
    if (!m) return null;
    const val = Number(m[1]);
    if (!Number.isFinite(val)) return null;
    const suffix = m[2] || "";
    const mult = getUnitMultiplier(unit);
    if (suffix) {
      let typedMult = 1;
      if (suffix === "mrd" || suffix === "milliárd") typedMult = 1e9;
      else if (suffix.startsWith("m")) typedMult = 1e6;
      else if (suffix === "k" || suffix === "e") typedMult = 1e3;
      return mult > 1 ? (val * typedMult) / mult : val * typedMult;
    }
    if (mult === 1e6 && Math.abs(val) >= 1e5) return val / 1e6;
    if (mult === 1e9 && Math.abs(val) >= 1e6) return val / 1e9;
    return val;
  }

  function applyPreset(count) {
    if (count === 2) {
      state.players = ["A csapat", "B csapat"];
    } else {
      state.players = Array.from({ length: count }, (_, i) => (i + 1) + ". játékos");
    }
    saveState();
    renderHome();
    haptic("light");
  }

  function renderHome() {
    $("player-count-lbl").textContent = String(state.players.length);
    $("btn-add-player").disabled = state.players.length >= MAX_PLAYERS;

    const list = $("players-setup-list");
    list.innerHTML = "";
    state.players.forEach((name, idx) => {
      const row = document.createElement("div");
      row.className = "player-input-row";

      const dot = document.createElement("span");
      dot.className = "p-dot";
      dot.style.background = pColor(idx);
      row.appendChild(dot);

      const inp = document.createElement("input");
      inp.type = "text";
      inp.maxLength = 16;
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
        rm.setAttribute("aria-label", "Törlés");
        rm.addEventListener("click", () => {
          state.players.splice(idx, 1);
          saveState();
          renderHome();
        });
        row.appendChild(rm);
      }
      list.appendChild(row);
    });

    document.querySelectorAll("#rounds-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.rounds) === state.totalRounds);
    });
    document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.nsfw === state.nsfwMode);
    });
    const hint = $("nsfw-hint");
    hint.classList.toggle("is-nsfw", state.nsfwMode !== "off");
    hint.textContent = state.nsfwMode === "off" ? "Csak általános" : state.nsfwMode === "mixed" ? "Általános + 18+" : "Csak 18+ rekordok";
    const pool = getPool();
    const used = new Set(state.usedIds);
    const left = pool.filter((q) => !used.has(q.id)).length;
    $("bank-summary").textContent = pool.length + " kérdés · " + left + " új";
  }

  function snapshot() {
    if (!state.game) return;
    undoStack.push({
      game: JSON.parse(JSON.stringify(state.game)),
      usedIds: state.usedIds.slice()
    });
    if (undoStack.length > 20) undoStack.shift();
  }

  function startGame() {
    const clean = state.players.map((n, i) => (n && n.trim() ? n.trim().slice(0, 16) : (i + 1) + ". játékos"));
    state.players = clean;
    saveState();
    undoStack = [];
    draftGuesses = {};
    const first = drawQuestion(null);
    state.game = {
      players: clean.slice(),
      scores: clean.map(() => 0),
      activeIndices: clean.map((_, i) => i),
      round: 1,
      totalRounds: state.totalRounds,
      suddenDeath: false,
      revealed: false,
      awarded: false,
      lastResults: null,
      lastVerdict: "",
      current: first,
      history: []
    };
    showScreen("game");
    renderGame();
    haptic("medium");
  }

  function renderGame() {
    const g = state.game;
    if (!g) return;
    $("icon-snd-on").classList.toggle("hidden", state.muted);
    $("icon-snd-off").classList.toggle("hidden", !state.muted);
    $("btn-undo").disabled = undoStack.length === 0;

    const pill = $("round-pill");
    pill.textContent = g.suddenDeath ? "DÖNTŐ KÖR" : "KÖR " + g.round + " / " + g.totalRounds;
    pill.classList.toggle("sudden", g.suddenDeath);

    // Scoreboard strip
    const strip = $("score-strip");
    strip.innerHTML = "";
    strip.classList.toggle("two-up", g.players.length === 2);
    g.players.forEach((name, idx) => {
      const chip = document.createElement("div");
      chip.className = "score-chip";
      chip.style.borderColor = pColor(idx) + "66";
      const left = document.createElement("span");
      left.className = "sc-left";
      const dot = document.createElement("span");
      dot.className = "p-dot";
      dot.style.background = pColor(idx);
      const nm = document.createElement("span");
      nm.className = "sc-name";
      nm.textContent = name;
      left.appendChild(dot); left.appendChild(nm);
      const sc = document.createElement("strong");
      sc.style.color = pColor(idx);
      sc.textContent = String(g.scores[idx]);
      chip.appendChild(left); chip.appendChild(sc);
      strip.appendChild(chip);
    });

    $("card-cat").textContent = g.current.cat;
    $("card-nsfw").classList.toggle("hidden", !g.current.nsfw);
    $("card-unit").textContent = g.current.u;
    $("card-question").textContent = g.current.q;

    const active = g.activeIndices || g.players.map((_, i) => i);

    if (!g.revealed) {
      const gbox = $("guess-box");
      gbox.classList.remove("hidden");
      gbox.innerHTML = "";
      active.forEach((idx) => {
        const col = document.createElement("label");
        col.className = "guess-col";
        col.style.borderColor = pColor(idx) + "44";
        const lbl = document.createElement("span");
        lbl.className = "guess-lbl";
        lbl.style.color = pColor(idx);
        const dot = document.createElement("span");
        dot.className = "p-dot";
        dot.style.background = pColor(idx);
        const txt = document.createElement("span");
        txt.textContent = g.players[idx];
        lbl.appendChild(dot); lbl.appendChild(txt);

        const wrap = document.createElement("div");
        wrap.className = "guess-input-wrap";
        const inp = document.createElement("input");
        inp.type = "text";
        inp.setAttribute("inputmode", "decimal");
        inp.placeholder = "0";
        inp.autocomplete = "off";
        inp.value = draftGuesses[idx] || "";
        inp.addEventListener("input", () => { draftGuesses[idx] = inp.value; });
        const unit = document.createElement("span");
        unit.className = "guess-unit";
        unit.textContent = g.current.u;
        wrap.appendChild(inp); wrap.appendChild(unit);

        col.appendChild(lbl); col.appendChild(wrap);
        gbox.appendChild(col);
      });

      $("answer-box").classList.add("hidden");
      $("btn-reveal").classList.remove("hidden");
      $("award-row").classList.add("hidden");
      $("btn-next").classList.add("hidden");
      $("btn-skip").classList.remove("hidden");
      const mult = getUnitMultiplier(g.current.u);
      $("card-tip").textContent =
        mult === 1e6
          ? "Elég a számot beírni (pl. 500 → 500 millió), vagy szóban!"
          : mult === 1e9
            ? "Elég a számot beírni (pl. 10 → 10 Mrd), vagy szóban!"
            : "Írjátok be a tippeket, vagy hagyjátok üresen és mondjátok szóban!";
    } else {
      $("guess-box").classList.add("hidden");
      $("answer-box").classList.remove("hidden");
      $("answer-val").textContent = formatNum(g.current.a) + " " + g.current.u;
      $("answer-note").textContent = g.current.note || "";

      const dList = $("delta-list");
      dList.innerHTML = "";
      if (Array.isArray(g.lastResults) && g.lastResults.length > 0) {
        dList.classList.remove("hidden");
        g.lastResults.forEach((r) => {
          const item = document.createElement("div");
          item.className = "delta-row-item" + (r.isWinner ? " win" : "");
          const left = document.createElement("span");
          left.className = "delta-name";
          const dot = document.createElement("span");
          dot.className = "p-dot";
          dot.style.background = pColor(r.idx);
          const nm = document.createElement("span");
          nm.textContent = g.players[r.idx];
          left.appendChild(dot); left.appendChild(nm);

          const val = document.createElement("span");
          val.className = "delta-val";
          val.textContent =
            formatNum(Number(r.guess.toFixed(2))) + " " + g.current.u +
            " (±" + formatNum(Number(r.diff.toFixed(2))) + ")";
          item.appendChild(left); item.appendChild(val);
          dList.appendChild(item);
        });
      } else {
        dList.classList.add("hidden");
      }

      const vText = $("verdict-text");
      if (g.lastVerdict) {
        vText.classList.remove("hidden");
        vText.textContent = g.lastVerdict;
      } else {
        vText.classList.add("hidden");
      }

      $("btn-reveal").classList.add("hidden");
      $("btn-skip").classList.add("hidden");
      $("card-tip").textContent = g.awarded ? "Pont jóváírva — mehet a következő kör!" : "Kinek jár a +1 pont (a többiek isznak)?";

      const award = $("award-row");
      award.innerHTML = "";
      if (!g.awarded) {
        award.classList.remove("hidden");
        active.forEach((idx) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = "btn-win";
          btn.style.borderColor = pColor(idx) + "88";
          btn.style.background = pColor(idx) + "22";
          const plus = document.createElement("span");
          plus.className = "w-plus";
          plus.style.color = pColor(idx);
          plus.textContent = "+1 pont";
          const nm = document.createElement("span");
          nm.className = "w-name";
          nm.textContent = g.players[idx];
          btn.appendChild(plus); btn.appendChild(nm);
          btn.addEventListener("click", () => awardManual(idx));
          award.appendChild(btn);
        });
      } else {
        award.classList.add("hidden");
      }
      $("btn-next").classList.toggle("hidden", !g.awarded);
    }
  }

  function reveal() {
    const g = state.game;
    if (!g || g.revealed) return;
    const unit = g.current.u;
    const active = g.activeIndices || g.players.map((_, i) => i);

    const results = [];
    active.forEach((idx) => {
      const guess = parseGuess(draftGuesses[idx] || "", unit);
      if (guess !== null) {
        results.push({ idx, guess, diff: Math.abs(guess - g.current.a), isWinner: false });
      }
    });

    g.revealed = true;
    g.lastResults = null;
    g.lastVerdict = "";

    if (results.length >= 2) {
      results.sort((a, b) => a.diff - b.diff);
      const minDiff = results[0].diff;
      const winners = results.filter((r) => Math.abs(r.diff - minDiff) < 1e-9);
      winners.forEach((w) => { w.isWinner = true; });
      g.lastResults = results;

      if (winners.length === 1) {
        snapshot();
        const wi = winners[0].idx;
        g.scores[wi] += 1;
        g.awarded = true;
        g.history.push({ q: g.current.q, winnerIdx: wi });
        const exact = minDiff === 0 ? "TELITALÁLAT! " : "";
        g.lastVerdict = exact + g.players[wi] + " volt a legközelebb (+1) · a többiek isznak!";
        tone(523, 0.12, "triangle", 0.1, 0);
        tone(784, 0.2, "triangle", 0.11, 0.09);
        haptic("medium");
      } else {
        const wNames = winners.map((w) => g.players[w.idx]).join(" & ");
        g.lastVerdict = "Holtverseny: " + wNames + "! Válasszátok ki, ki kapja a pontot!";
        tone(440, 0.14, "sine", 0.08, 0);
      }
    } else if (results.length === 1) {
      g.lastResults = results;
      g.lastVerdict = "Add hozzá a többiek tippjét, vagy válaszd ki a nyertest!";
      tone(494, 0.1, "triangle", 0.08, 0);
    } else {
      tone(494, 0.1, "triangle", 0.08, 0);
      haptic("light");
    }

    markUsed(g.current.id);
    renderGame();
  }

  function markUsed(id) {
    if (!state.usedIds.includes(id)) {
      state.usedIds.push(id);
      saveState();
    }
  }

  function awardManual(idx) {
    const g = state.game;
    if (!g || g.awarded) return;
    snapshot();
    g.scores[idx] += 1;
    g.awarded = true;
    g.history.push({ q: g.current.q, winnerIdx: idx });
    tone(587, 0.12, "triangle", 0.09, 0);
    haptic("medium");
    advanceRound();
  }

  function getLeaders(g) {
    const maxScore = Math.max(...g.scores);
    const leaders = [];
    g.scores.forEach((s, i) => { if (s === maxScore) leaders.push(i); });
    return { maxScore, leaders };
  }

  function advanceRound() {
    const g = state.game;
    if (!g) return;
    draftGuesses = {};
    if (g.suddenDeath) {
      const { leaders } = getLeaders(g);
      if (leaders.length === 1) { showResult(); return; }
      g.activeIndices = leaders;
      g.current = drawQuestion(g.current.id);
      g.revealed = false;
      g.awarded = false;
      g.lastResults = null;
      g.lastVerdict = "";
      renderGame();
      return;
    }
    if (g.round >= g.totalRounds) {
      showResult();
      return;
    }
    g.round += 1;
    g.current = drawQuestion(g.current.id);
    g.revealed = false;
    g.awarded = false;
    g.lastResults = null;
    g.lastVerdict = "";
    renderGame();
  }

  function skipQuestion() {
    const g = state.game;
    if (!g || g.revealed) return;
    markUsed(g.current.id);
    draftGuesses = {};
    g.current = drawQuestion(g.current.id);
    tone(360, 0.08, "sine", 0.05, 0);
    haptic("skip");
    renderGame();
    showToast("Átugorva — nincs pont");
  }

  function undo() {
    if (!undoStack.length) return;
    const snap = undoStack.pop();
    state.game = snap.game;
    state.usedIds = snap.usedIds;
    draftGuesses = {};
    saveState();
    renderGame();
    showToast("Előző lépés visszaállítva");
  }

  function showResult() {
    const g = state.game;
    const { leaders } = getLeaders(g);
    const tie = leaders.length > 1;
    $("btn-sudden").classList.toggle("hidden", !tie);

    const title = $("winner-title");
    if (tie) {
      title.textContent = "Döntetlen! (" + leaders.length + " fő)";
      title.style.color = "#C4B5FD";
    } else {
      const wi = leaders[0];
      title.textContent = g.players[wi] + " nyert!";
      title.style.color = pColor(wi);
      spawnConfetti();
    }

    const sorted = g.players.map((name, idx) => ({ name, idx, score: g.scores[idx] }));
    sorted.sort((a, b) => b.score - a.score);
    const ol = $("standings-list");
    ol.innerHTML = "";
    sorted.forEach((r, pos) => {
      const li = document.createElement("li");
      li.className = "standing-row" + (r.score === sorted[0].score ? " first" : "");
      const left = document.createElement("span");
      left.className = "st-left";
      const dot = document.createElement("span");
      dot.className = "p-dot";
      dot.style.background = pColor(r.idx);
      const nm = document.createElement("span");
      nm.textContent = (pos + 1) + ". " + r.name;
      left.appendChild(dot); left.appendChild(nm);
      const sc = document.createElement("strong");
      sc.style.color = pColor(r.idx);
      sc.textContent = r.score + " pont";
      li.appendChild(left); li.appendChild(sc);
      ol.appendChild(li);
    });

    const ul = $("recap-list");
    ul.innerHTML = "";
    g.history.forEach((h, i) => {
      const li = document.createElement("li");
      li.className = "recap-row";
      const qSpan = document.createElement("span");
      qSpan.className = "recap-q";
      qSpan.textContent = (i + 1) + ". " + h.q;
      const tag = document.createElement("span");
      tag.className = "recap-tag";
      tag.style.background = pColor(h.winnerIdx) + "28";
      tag.style.color = pColor(h.winnerIdx);
      tag.textContent = g.players[h.winnerIdx] || "?";
      li.appendChild(qSpan); li.appendChild(tag);
      ul.appendChild(li);
    });

    tone(523, 0.14, "triangle", 0.1, 0);
    tone(659, 0.14, "triangle", 0.1, 0.09);
    tone(784, 0.24, "triangle", 0.12, 0.18);
    haptic("win");
    showScreen("result");
  }

  function startSuddenDeath() {
    const g = state.game;
    if (!g) return;
    const { leaders } = getLeaders(g);
    g.suddenDeath = true;
    g.activeIndices = leaders;
    g.revealed = false;
    g.awarded = false;
    g.lastResults = null;
    g.lastVerdict = "";
    draftGuesses = {};
    g.current = drawQuestion(g.current.id);
    showScreen("game");
    renderGame();
  }

  function spawnConfetti() {
    const layer = $("confetti");
    layer.innerHTML = "";
    for (let i = 0; i < 36; i++) {
      const d = document.createElement("div");
      d.className = "confetti-piece";
      d.style.left = Math.random() * 100 + "%";
      d.style.background = COLORS[i % COLORS.length];
      d.style.animationDuration = (1.8 + Math.random() * 1.4) + "s";
      d.style.animationDelay = (Math.random() * 0.45) + "s";
      layer.appendChild(d);
    }
  }

  // Events
  $("btn-add-player").addEventListener("click", () => {
    if (state.players.length >= MAX_PLAYERS) return;
    state.players.push((state.players.length + 1) + ". játékos");
    saveState();
    renderHome();
  });

  document.querySelectorAll(".preset-btn").forEach((b) => {
    b.addEventListener("click", () => applyPreset(Number(b.dataset.preset)));
  });

  document.querySelectorAll("#rounds-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => { state.totalRounds = Number(b.dataset.rounds); saveState(); renderHome(); });
  });
  document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => { state.nsfwMode = b.dataset.nsfw; saveState(); renderHome(); });
  });

  $("btn-reset-used").addEventListener("click", () => {
    state.usedIds = [];
    saveState();
    renderHome();
    showToast("Összes kérdés újra elérhető!");
  });

  $("btn-start").addEventListener("click", startGame);
  $("btn-reveal").addEventListener("click", reveal);
  $("btn-next").addEventListener("click", advanceRound);
  $("btn-skip").addEventListener("click", skipQuestion);
  $("btn-undo").addEventListener("click", undo);
  $("btn-sudden").addEventListener("click", startSuddenDeath);
  $("btn-again").addEventListener("click", startGame);
  $("btn-result-menu").addEventListener("click", () => { showScreen("home"); renderHome(); });
  $("btn-game-menu").addEventListener("click", () => { showScreen("home"); renderHome(); });

  $("btn-sound").addEventListener("click", () => {
    state.muted = !state.muted;
    saveState();
    $("icon-snd-on").classList.toggle("hidden", state.muted);
    $("icon-snd-off").classList.toggle("hidden", !state.muted);
  });

  $("btn-open-rules").addEventListener("click", () => $("modal-rules").classList.remove("hidden"));
  $("modal-rules").querySelector(".sheet-close").addEventListener("click", () => $("modal-rules").classList.add("hidden"));
  $("modal-rules").addEventListener("click", (e) => { if (e.target === $("modal-rules")) $("modal-rules").classList.add("hidden"); });

  window.__handleBack = function () {
    if (!$("modal-rules").classList.contains("hidden")) { $("modal-rules").classList.add("hidden"); return true; }
    if (!$("screen-home").classList.contains("active")) { showScreen("home"); renderHome(); return true; }
    window.location.href = "../../index.html";
    return true;
  };

  renderHome();
})();
