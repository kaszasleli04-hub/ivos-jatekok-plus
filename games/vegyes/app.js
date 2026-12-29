(function () {
  "use strict";

  const STORAGE_KEY = "ivos_vegyes_plus_state_v1";
  const MAX_PLAYERS = 16;
  const RING_CIRC = 326.72;
  const DEFAULT_POINTS = { top5: 2, fivemp: 1, szamtipp: 1 };

  const TOP5_BANK = Array.isArray(window.TOP5_QUESTIONS) ? window.TOP5_QUESTIONS : [];
  const MP_BANK = Array.isArray(window.FIVE_SEC_PROMPTS) ? window.FIVE_SEC_PROMPTS : [];
  const SZ_BANK = Array.isArray(window.SZAMTIPP_QUESTIONS) ? window.SZAMTIPP_QUESTIONS : [];

  const TOP5_CAT_MAP = {};
  (window.TOP5_CATEGORIES || []).forEach((c) => { TOP5_CAT_MAP[c.id] = c.name; });

  const MODE_META = {
    top5: { label: "TOP 5", full: "Top 5 Ivós", cls: "mode-top5", color: "#FCD34D" },
    fivemp: { label: "5 MP", full: "5 másodperc", cls: "mode-5mp", color: "#6EE7B7" },
    szamtipp: { label: "SZÁMTIPP", full: "Tippeld a számot", cls: "mode-szamtipp", color: "#C4B5FD" }
  };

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
  let timerRaf = null;
  let timerRunning = false;
  let timerEnd = 0;
  let timerLastSec = 5;

  const $ = (id) => document.getElementById(id);

  function defaultState() {
    return {
      players: ["A csapat", "B csapat"],
      totalRounds: 9,
      orderMode: "shuffled",
      nsfwMode: "off",
      points: { ...DEFAULT_POINTS },
      muted: false,
      used: { top5: [], fivemp: [], szamtipp: [] },
      game: null
    };
  }

  function clampPt(v, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(5, Math.round(n)));
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const p = JSON.parse(raw);
      return {
        players: Array.isArray(p.players) && p.players.length >= 2 ? p.players.slice(0, MAX_PLAYERS) : ["A csapat", "B csapat"],
        totalRounds: [6, 9, 12, 15].includes(p.totalRounds) ? p.totalRounds : 9,
        orderMode: p.orderMode === "cycle" ? "cycle" : "shuffled",
        nsfwMode: ["off", "mixed", "only"].includes(p.nsfwMode) ? p.nsfwMode : "off",
        points: {
          top5: clampPt(p.points && p.points.top5, 2),
          fivemp: clampPt(p.points && p.points.fivemp, 1),
          szamtipp: clampPt(p.points && p.points.szamtipp, 1)
        },
        muted: Boolean(p.muted),
        used: {
          top5: Array.isArray(p.used && p.used.top5) ? p.used.top5 : [],
          fivemp: Array.isArray(p.used && p.used.fivemp) ? p.used.fivemp : [],
          szamtipp: Array.isArray(p.used && p.used.szamtipp) ? p.used.szamtipp : []
        },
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
        totalRounds: state.totalRounds,
        orderMode: state.orderMode,
        nsfwMode: state.nsfwMode,
        points: state.points,
        muted: state.muted,
        used: state.used
      }));
    } catch (_) {}
  }

  function pColor(idx) { return COLORS[idx % COLORS.length]; }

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
    } catch (_) { return null; }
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

  function buzzer() {
    tone(190, 0.32, "sawtooth", 0.11, 0);
    tone(145, 0.36, "sawtooth", 0.11, 0.14);
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2100);
  }

  function showScreen(name) {
    stopTimer();
    ["screen-home", "screen-game", "screen-result"].forEach((id) => {
      $(id).classList.toggle("active", id === "screen-" + name);
    });
  }

  function getBank(type) {
    const raw = type === "top5" ? TOP5_BANK : (type === "fivemp" ? MP_BANK : SZ_BANK);
    return raw.filter((item) => {
      if (state.nsfwMode === "off") return !item.nsfw;
      if (state.nsfwMode === "only") return Boolean(item.nsfw);
      return true;
    });
  }

  function drawItem(type, excludeId) {
    const pool = getBank(type);
    const usedArr = state.used[type] || [];
    const usedSet = new Set(usedArr);
    let avail = pool.filter((q) => !usedSet.has(q.id) && q.id !== excludeId);
    if (!avail.length) {
      const poolIds = new Set(pool.map((q) => q.id));
      state.used[type] = usedArr.filter((id) => !poolIds.has(id));
      avail = pool.filter((q) => q.id !== excludeId);
      if (pool.length > 1) showToast(MODE_META[type].full + ": újraindítottuk a kártyákat!");
    }
    return avail[Math.floor(Math.random() * avail.length)] || pool[0];
  }

  function markUsed(type, id) {
    if (!state.used[type].includes(id)) state.used[type].push(id);
  }

  function buildQueue(total, orderMode) {
    const types = ["top5", "fivemp", "szamtipp"];
    if (orderMode === "cycle") {
      return Array.from({ length: total }, (_, i) => types[i % 3]);
    }
    // Balanced queue in shuffled chunks of 3 (never 3 identical in a row)
    const out = [];
    while (out.length < total) {
      const chunk = [...types];
      for (let i = chunk.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [chunk[i], chunk[j]] = [chunk[j], chunk[i]];
      }
      if (out.length > 0 && chunk[0] === out[out.length - 1]) {
        [chunk[0], chunk[1]] = [chunk[1], chunk[0]];
      }
      for (const t of chunk) {
        if (out.length < total) out.push(t);
      }
    }
    return out;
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

  // ===== HOME =====
  function applyPreset(count) {
    state.players = count === 2
      ? ["A csapat", "B csapat"]
      : Array.from({ length: count }, (_, i) => (i + 1) + ". játékos");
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
      const inp = document.createElement("input");
      inp.type = "text";
      inp.maxLength = 16;
      inp.value = name;
      inp.placeholder = (idx + 1) + ". játékos";
      inp.addEventListener("input", () => {
        state.players[idx] = inp.value;
        saveState();
      });
      row.appendChild(dot);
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

    $("pt-val-top5").textContent = state.points.top5 + " p";
    $("pt-val-fivemp").textContent = state.points.fivemp + " p";
    $("pt-val-szamtipp").textContent = state.points.szamtipp + " p";

    document.querySelectorAll("#rounds-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", Number(b.dataset.rounds) === state.totalRounds);
    });
    document.querySelectorAll("#order-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.order === state.orderMode);
    });
    document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.nsfw === state.nsfwMode);
    });

    const totalPool = getBank("top5").length + getBank("fivemp").length + getBank("szamtipp").length;
    const hint = $("pool-hint");
    hint.classList.toggle("is-nsfw", state.nsfwMode !== "off");
    const label = state.nsfwMode === "off" ? " tiszta kérdés" : (state.nsfwMode === "only" ? " 18+ kérdés" : " kérdés összesen");
    hint.textContent = totalPool + label;

    $("btn-start").textContent =
      "Játék indítása (" + state.totalRounds + " kör · " +
      state.points.top5 + "/" + state.points.fivemp + "/" + state.points.szamtipp + " p)";
  }

  // ===== GAME ENGINE =====
  function snapshot() {
    const g = state.game;
    return {
      game: g ? JSON.parse(JSON.stringify(g)) : null,
      used: JSON.parse(JSON.stringify(state.used))
    };
  }

  function startGame() {
    const cleanPlayers = state.players.map((n, i) => (n && n.trim() ? n.trim().slice(0, 16) : (i + 1) + ". játékos"));
    state.players = cleanPlayers;
    saveState();

    const queue = buildQueue(state.totalRounds, state.orderMode);
    const firstType = queue[0];
    undoStack = [];
    draftGuesses = {};

    state.game = {
      players: [...cleanPlayers],
      scores: new Array(cleanPlayers.length).fill(0),
      points: { ...state.points },
      queue,
      roundIdx: 0,
      turnIdx: 0,
      currentType: firstType,
      current: drawItem(firstType, null),
      revealedSlots: [false, false, false, false, false],
      resolved: false,
      verdict: "",
      verdictFail: false,
      szResults: null,
      history: [],
      suddenDeath: false,
      activeIndices: null
    };

    showScreen("game");
    renderGame();
    haptic("medium");
  }

  function renderScoreboard(g) {
    const sb = $("scoreboard");
    sb.innerHTML = "";
    sb.classList.toggle("sb-two", g.players.length === 2);
    g.players.forEach((name, idx) => {
      const chip = document.createElement("div");
      const isTurn = g.currentType === "fivemp" && !g.resolved && idx === g.turnIdx;
      chip.className = "sb-chip" + (isTurn ? " active-turn" : "");
      chip.style.borderColor = isTurn ? pColor(idx) : "";
      const left = document.createElement("div");
      left.className = "sb-left";
      const dot = document.createElement("span");
      dot.className = "p-dot";
      dot.style.background = pColor(idx);
      const nm = document.createElement("span");
      nm.className = "sb-name";
      nm.textContent = name;
      left.appendChild(dot);
      left.appendChild(nm);
      const sc = document.createElement("strong");
      sc.className = "sb-score";
      sc.style.color = pColor(idx);
      sc.textContent = String(g.scores[idx]);
      chip.appendChild(left);
      chip.appendChild(sc);
      sb.appendChild(chip);
    });
  }

  function renderGame() {
    const g = state.game;
    if (!g) return;
    stopTimer();

    const meta = MODE_META[g.currentType];
    const pts = g.suddenDeath ? 1 : g.points[g.currentType];

    $("round-pill").textContent = g.suddenDeath
      ? "HIRTELEN HALÁL"
      : ("KÖR " + (g.roundIdx + 1) + " / " + g.queue.length);
    const mp = $("mode-pill");
    mp.className = "mode-pill " + meta.cls;
    mp.textContent = meta.label + " · +" + pts + " PONT";

    $("icon-snd-on").classList.toggle("hidden", state.muted);
    $("icon-snd-off").classList.toggle("hidden", !state.muted);
    $("btn-undo").disabled = undoStack.length === 0;

    renderScoreboard(g);

    $("panel-top5").classList.toggle("hidden", g.currentType !== "top5");
    $("panel-5mp").classList.toggle("hidden", g.currentType !== "fivemp");
    $("panel-szamtipp").classList.toggle("hidden", g.currentType !== "szamtipp");

    if (g.currentType === "top5") renderTop5(g, pts);
    else if (g.currentType === "fivemp") render5mp(g, pts);
    else renderSzamtipp(g, pts);

    $("btn-skip").classList.toggle("hidden", g.resolved);
    const skipNames = { top5: "Kihagyás · új Top 5", fivemp: "Kihagyás · új 5 mp", szamtipp: "Kihagyás · új Számtipp" };
    $("btn-skip-lbl").textContent = skipNames[g.currentType] || "Kihagyás · új kártya";
    $("btn-next").classList.toggle("hidden", !g.resolved);
    $("btn-next").textContent = g.suddenDeath
      ? "Eredmény →"
      : (g.roundIdx + 1 >= g.queue.length ? "Végeredmény →" : "Következő kör →");
  }

  // --- TOP 5 RENDER ---
  function renderTop5(g, pts) {
    const q = g.current;
    $("t5-cat").textContent = TOP5_CAT_MAP[q.cat] || (q.nsfw ? "18+" : "Toplista");
    $("t5-note").textContent = q.note || "";
    $("t5-q").textContent = q.q;

    const ol = $("t5-list");
    ol.innerHTML = "";
    (q.items || []).forEach((it, i) => {
      const rev = Boolean(g.revealedSlots[i]);
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "t5-slot" + (rev ? " revealed" : "");
      const num = document.createElement("span");
      num.className = "t5-num";
      num.textContent = String(i + 1);
      const body = document.createElement("div");
      body.className = "t5-body";
      if (rev) {
        const ans = document.createElement("span");
        ans.className = "t5-ans";
        ans.textContent = it.a;
        const det = document.createElement("span");
        det.className = "t5-detail";
        det.textContent = it.d || "";
        body.appendChild(ans);
        body.appendChild(det);
      } else {
        const hid = document.createElement("span");
        hid.className = "t5-hidden-lbl";
        hid.textContent = "Koppints a felfedéshez";
        body.appendChild(hid);
      }
      btn.appendChild(num);
      btn.appendChild(body);
      btn.addEventListener("click", () => {
        if (g.revealedSlots[i]) return;
        g.revealedSlots[i] = true;
        tone(440 + i * 55, 0.08, "triangle", 0.07, 0);
        haptic("light");
        renderTop5(g, pts);
      });
      li.appendChild(btn);
      ol.appendChild(li);
    });

    const allRev = g.revealedSlots.every(Boolean);
    $("t5-reveal-all").classList.toggle("hidden", allRev);

    $("t5-award-box").classList.toggle("hidden", g.resolved);
    $("t5-award-label").textContent = "Ki nyerte a kört? (+" + pts + " pont)";

    const grid = $("t5-award-grid");
    grid.innerHTML = "";
    g.players.forEach((name, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "award-btn";
      btn.style.borderColor = pColor(idx) + "66";
      const dot = document.createElement("span");
      dot.className = "p-dot";
      dot.style.background = pColor(idx);
      const sp = document.createElement("span");
      sp.textContent = name;
      btn.appendChild(dot);
      btn.appendChild(sp);
      btn.addEventListener("click", () => resolveTop5(idx));
      grid.appendChild(btn);
    });

    const vb = $("t5-verdict");
    vb.classList.toggle("hidden", !g.resolved);
    vb.classList.toggle("fail", g.verdictFail);
    vb.textContent = g.verdict;
  }

  function resolveTop5(winnerIdx) {
    const g = state.game;
    if (!g || g.resolved) return;
    undoStack.push(snapshot());
    const pts = g.points.top5;
    markUsed("top5", g.current.id);
    g.revealedSlots = [true, true, true, true, true];
    g.resolved = true;

    if (winnerIdx >= 0) {
      g.scores[winnerIdx] += pts;
      g.verdictFail = false;
      g.verdict = g.players[winnerIdx] + " kapta a +" + pts + " pontot! A többiek isznak!";
      g.history.push({ type: "top5", pts, q: g.current.q, winnerIdx });
      tone(523, 0.12, "triangle", 0.09, 0);
      tone(659, 0.18, "triangle", 0.1, 0.08);
      haptic("win");
    } else {
      g.verdictFail = true;
      g.verdict = "Senki nem találta el — 0 pont, mindenki iszik egy kortyot!";
      g.history.push({ type: "top5", pts: 0, q: g.current.q, winnerIdx: -1 });
      buzzer();
      haptic("medium");
    }
    saveState();
    renderGame();
  }

  // --- 5 MÁSODPERC RENDER & TIMER ---
  function render5mp(g, pts) {
    const q = g.current;
    $("mp-turn-dot").style.background = pColor(g.turnIdx);
    $("mp-turn-name").textContent = g.players[g.turnIdx] + " következik!";
    $("mp-cat").textContent = q.cat || (q.nsfw ? "18+" : "Gyors");
    $("mp-pts-note").textContent = "+" + pts + " pont";
    $("mp-prompt").textContent = q.t;
    $("mp-btn-win").textContent = "Sikerült! (+" + pts + " p)";

    $("mp-time").textContent = "5.0";
    $("mp-ring-fg").style.strokeDashoffset = "0";
    $("mp-ring").classList.remove("danger");
    $("mp-btn-timer").textContent = "Időzítő indítása";
    $("mp-btn-timer").classList.toggle("hidden", g.resolved);
    $("mp-judge-box").classList.toggle("hidden", g.resolved);

    const vb = $("mp-verdict");
    vb.classList.toggle("hidden", !g.resolved);
    vb.classList.toggle("fail", g.verdictFail);
    vb.textContent = g.verdict;
  }

  function stopTimer() {
    timerRunning = false;
    if (timerRaf) {
      cancelAnimationFrame(timerRaf);
      timerRaf = null;
    }
  }

  function startOrResetTimer() {
    if (state.game && state.game.resolved) return;
    if (timerRunning) {
      stopTimer();
      $("mp-time").textContent = "5.0";
      $("mp-ring-fg").style.strokeDashoffset = "0";
      $("mp-ring").classList.remove("danger");
      $("mp-btn-timer").textContent = "Időzítő indítása";
      return;
    }
    timerRunning = true;
    timerEnd = performance.now() + 5000;
    timerLastSec = 5;
    $("mp-btn-timer").textContent = "Visszaállítás";
    tone(660, 0.08, "sine", 0.08, 0);
    haptic("light");

    const tick = (now) => {
      if (!timerRunning) return;
      const rem = Math.max(0, timerEnd - now);
      const sec = rem / 1000;
      $("mp-time").textContent = sec.toFixed(1);
      $("mp-ring-fg").style.strokeDashoffset = String(RING_CIRC * (1 - rem / 5000));
      $("mp-ring").classList.toggle("danger", sec <= 1.8);

      const whole = Math.ceil(sec);
      if (whole < timerLastSec && whole >= 1) {
        timerLastSec = whole;
        tone(whole <= 2 ? 780 : 520, 0.06, "sine", 0.07, 0);
      }

      if (rem <= 0) {
        timerRunning = false;
        timerRaf = null;
        $("mp-time").textContent = "0.0";
        $("mp-ring-fg").style.strokeDashoffset = String(RING_CIRC);
        $("mp-btn-timer").textContent = "Újraindítás";
        buzzer();
        haptic("heavy");
        return;
      }
      timerRaf = requestAnimationFrame(tick);
    };
    timerRaf = requestAnimationFrame(tick);
  }

  function resolve5mp(won) {
    const g = state.game;
    if (!g || g.resolved) return;
    stopTimer();
    undoStack.push(snapshot());
    const pts = g.points.fivemp;
    const playerIdx = g.turnIdx;
    markUsed("fivemp", g.current.id);
    g.resolved = true;

    if (won) {
      g.scores[playerIdx] += pts;
      g.verdictFail = false;
      g.verdict = g.players[playerIdx] + " időben mondta — +" + pts + " pont!";
      g.history.push({ type: "fivemp", pts, q: "Mondj 3 " + g.current.t, winnerIdx: playerIdx });
      tone(523, 0.12, "triangle", 0.09, 0);
      tone(659, 0.18, "triangle", 0.1, 0.08);
      haptic("win");
    } else {
      g.verdictFail = true;
      g.verdict = g.players[playerIdx] + " nem sikerült — iszik egy kortyot!";
      g.history.push({ type: "fivemp", pts: 0, q: "Mondj 3 " + g.current.t, winnerIdx: -1 });
      buzzer();
      haptic("medium");
    }
    g.turnIdx = (g.turnIdx + 1) % g.players.length;
    saveState();
    renderGame();
  }

  // --- SZÁMTIPP RENDER & RESOLVE ---
  function renderSzamtipp(g, pts) {
    const q = g.current;
    const active = g.activeIndices || g.players.map((_, i) => i);
    $("sz-cat").textContent = q.cat || (q.nsfw ? "18+" : "Számtipp");
    $("sz-unit-pill").textContent = q.u || "db";
    $("sz-q").textContent = q.q;

    const grid = $("sz-inputs");
    grid.innerHTML = "";
    grid.classList.toggle("hidden", g.resolved);

    active.forEach((pIdx) => {
      const card = document.createElement("div");
      card.className = "sz-input-card";
      const lbl = document.createElement("div");
      lbl.className = "sz-input-lbl";
      const dot = document.createElement("span");
      dot.className = "p-dot";
      dot.style.background = pColor(pIdx);
      const nm = document.createElement("span");
      nm.textContent = g.players[pIdx];
      lbl.appendChild(dot);
      lbl.appendChild(nm);

      const wrap = document.createElement("div");
      wrap.className = "sz-inp-wrap";
      const inp = document.createElement("input");
      inp.type = "text";
      inp.inputMode = "decimal";
      inp.placeholder = "0";
      inp.value = draftGuesses[pIdx] || "";
      inp.addEventListener("input", () => { draftGuesses[pIdx] = inp.value; });
      wrap.appendChild(inp);
      if (q.u) {
        const suf = document.createElement("span");
        suf.className = "sz-unit-suffix";
        suf.textContent = q.u;
        wrap.appendChild(suf);
      }

      card.appendChild(lbl);
      card.appendChild(wrap);
      grid.appendChild(card);
    });

    const mult = getUnitMultiplier(q.u);
    const hint = $("sz-scale-hint");
    if (!g.resolved && mult > 1) {
      hint.classList.remove("hidden");
      hint.textContent = mult === 1e9
        ? "Írd röviden milliárdban (pl. 1,5), a teljes számot is érti!"
        : "Írd röviden millióban (pl. 500), a teljes számot is érti!";
    } else {
      hint.classList.add("hidden");
    }

    $("sz-btn-reveal").classList.toggle("hidden", g.resolved);
    $("sz-reveal-box").classList.toggle("hidden", !g.resolved);

    if (g.resolved) {
      $("sz-answer").textContent = formatNum(q.a) + (q.u ? " " + q.u : "");
      $("sz-note").textContent = q.note || "";
      const deltas = $("sz-deltas");
      deltas.innerHTML = "";
      (g.szResults || []).forEach((r) => {
        const pill = document.createElement("div");
        pill.className = "delta-pill" + (r.isWinner ? " winner" : "");
        pill.textContent = r.name + ": " + formatNum(r.val) + " (±" + formatNum(r.diff) + ")";
        deltas.appendChild(pill);
      });
      $("sz-verdict").textContent = g.verdict;
    }
  }

  function resolveSzamtipp() {
    const g = state.game;
    if (!g || g.resolved) return;
    const active = g.activeIndices || g.players.map((_, i) => i);
    const q = g.current;
    const parsed = [];

    for (const pIdx of active) {
      const val = parseGuess(draftGuesses[pIdx] || "", q.u);
      if (val === null) {
        showToast("Adj meg érvényes számot: " + g.players[pIdx]);
        return;
      }
      parsed.push({ pIdx, name: g.players[pIdx], val, diff: Math.abs(val - q.a) });
    }

    undoStack.push(snapshot());
    markUsed("szamtipp", q.id);

    const minDiff = Math.min(...parsed.map((r) => r.diff));
    const winners = parsed.filter((r) => Math.abs(r.diff - minDiff) < 1e-6);
    const winSet = new Set(winners.map((w) => w.pIdx));
    const pts = g.suddenDeath ? 1 : g.points.szamtipp;

    parsed.forEach((r) => { r.isWinner = winSet.has(r.pIdx); });
    parsed.sort((a, b) => a.diff - b.diff);
    winners.forEach((w) => { g.scores[w.pIdx] += pts; });

    g.resolved = true;
    g.szResults = parsed;
    if (winners.length === 1) {
      g.verdict = winners[0].name + " volt legközelebb (+" + pts + " p) · A többiek isznak!";
      g.history.push({ type: "szamtipp", pts, q: q.q, winnerIdx: winners[0].pIdx });
    } else {
      g.verdict = "Holtverseny a legközelebbi tippnél: " + winners.map((w) => w.name).join(", ") + " (+" + pts + " p)!";
      g.history.push({ type: "szamtipp", pts, q: q.q, winnerIdx: winners[0].pIdx });
    }
    saveState();
    tone(523, 0.12, "triangle", 0.09, 0);
    tone(659, 0.18, "triangle", 0.1, 0.08);
    haptic("win");
    renderGame();
  }

  // --- SHARED ACTIONS ---
  function skipQuestion() {
    const g = state.game;
    if (!g || g.resolved) return;
    stopTimer();
    undoStack.push(snapshot());
    markUsed(g.currentType, g.current.id);
    g.current = drawItem(g.currentType, g.current.id);
    g.revealedSlots = [false, false, false, false, false];
    draftGuesses = {};
    saveState();
    haptic("light");
    renderGame();
    showToast("Új " + MODE_META[g.currentType].full + " kérdés — nincs pontváltozás");
  }

  function advanceRound() {
    const g = state.game;
    if (!g) return;
    stopTimer();
    draftGuesses = {};

    if (g.suddenDeath) {
      showResult();
      return;
    }

    if (g.roundIdx + 1 >= g.queue.length) {
      showResult();
      return;
    }

    g.roundIdx += 1;
    g.currentType = g.queue[g.roundIdx];
    g.current = drawItem(g.currentType, null);
    g.revealedSlots = [false, false, false, false, false];
    g.resolved = false;
    g.verdict = "";
    g.verdictFail = false;
    g.szResults = null;
    renderGame();
  }

  function undo() {
    if (!undoStack.length) return;
    stopTimer();
    const snap = undoStack.pop();
    state.game = snap.game;
    state.used = snap.used;
    draftGuesses = {};
    saveState();
    renderGame();
    showToast("Előző lépés visszaállítva");
  }

  function getLeaders(g) {
    const maxScore = Math.max(...g.scores);
    const leaders = [];
    g.scores.forEach((s, i) => { if (s === maxScore) leaders.push(i); });
    return { maxScore, leaders };
  }

  function showResult() {
    const g = state.game;
    const { leaders } = getLeaders(g);
    const tie = leaders.length > 1;
    $("btn-sudden").classList.toggle("hidden", !tie);

    const title = $("winner-title");
    if (tie) {
      title.textContent = "Döntetlen! (" + leaders.length + " fő)";
      title.style.color = "#FCD34D";
      $("winner-sub").textContent = "Döntsétek el egy gyors Hirtelen halál Számtipp körrel!";
    } else {
      const wi = leaders[0];
      title.textContent = g.players[wi] + " nyert!";
      title.style.color = pColor(wi);
      $("winner-sub").textContent = "Vegyes meccs (" + g.points.top5 + "/" + g.points.fivemp + "/" + g.points.szamtipp + " pontrendszer)";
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
      left.appendChild(dot);
      left.appendChild(nm);
      const sc = document.createElement("strong");
      sc.style.color = pColor(r.idx);
      sc.textContent = r.score + " pont";
      li.appendChild(left);
      li.appendChild(sc);
      ol.appendChild(li);
    });

    const ul = $("recap-list");
    ul.innerHTML = "";
    g.history.forEach((h, i) => {
      const li = document.createElement("li");
      li.className = "recap-row";
      const left = document.createElement("div");
      left.className = "recap-left";
      const m = MODE_META[h.type];
      const meta = document.createElement("span");
      meta.className = "recap-meta";
      meta.style.color = m.color;
      meta.textContent = (i + 1) + ". " + m.label + (h.pts > 0 ? " (+" + h.pts + " p)" : " (0 p)");
      const qSpan = document.createElement("span");
      qSpan.className = "recap-q";
      qSpan.textContent = h.q;
      left.appendChild(meta);
      left.appendChild(qSpan);

      const tag = document.createElement("span");
      tag.className = "recap-tag";
      if (h.winnerIdx >= 0) {
        tag.style.background = pColor(h.winnerIdx) + "28";
        tag.style.color = pColor(h.winnerIdx);
        tag.textContent = g.players[h.winnerIdx] || "?";
      } else {
        tag.style.background = "rgba(255,255,255,0.08)";
        tag.style.color = "#94A3B8";
        tag.textContent = "—";
      }
      li.appendChild(left);
      li.appendChild(tag);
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
    g.currentType = "szamtipp";
    g.current = drawItem("szamtipp", g.current ? g.current.id : null);
    g.resolved = false;
    g.verdict = "";
    g.szResults = null;
    draftGuesses = {};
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

  // ===== EVENTS =====
  $("btn-add-player").addEventListener("click", () => {
    if (state.players.length >= MAX_PLAYERS) return;
    state.players.push((state.players.length + 1) + ". játékos");
    saveState();
    renderHome();
  });

  document.querySelectorAll(".preset-btn").forEach((b) => {
    b.addEventListener("click", () => applyPreset(Number(b.dataset.preset)));
  });

  document.querySelectorAll(".step-btn").forEach((b) => {
    b.addEventListener("click", () => {
      const key = b.dataset.pt;
      const delta = Number(b.dataset.delta);
      state.points[key] = clampPt(state.points[key] + delta, DEFAULT_POINTS[key]);
      saveState();
      renderHome();
      haptic("light");
    });
  });

  $("btn-reset-pts").addEventListener("click", () => {
    state.points = { ...DEFAULT_POINTS };
    saveState();
    renderHome();
    haptic("light");
  });

  document.querySelectorAll("#rounds-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => { state.totalRounds = Number(b.dataset.rounds); saveState(); renderHome(); });
  });
  document.querySelectorAll("#order-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => { state.orderMode = b.dataset.order; saveState(); renderHome(); });
  });
  document.querySelectorAll("#nsfw-picker .seg-btn").forEach((b) => {
    b.addEventListener("click", () => { state.nsfwMode = b.dataset.nsfw; saveState(); renderHome(); });
  });

  $("btn-reset-used").addEventListener("click", () => {
    state.used = { top5: [], fivemp: [], szamtipp: [] };
    saveState();
    showToast("Mindhárom játék kérdései újra elérhetők!");
  });

  $("btn-start").addEventListener("click", startGame);
  $("btn-skip").addEventListener("click", skipQuestion);
  $("btn-next").addEventListener("click", advanceRound);
  $("btn-undo").addEventListener("click", undo);
  $("btn-sudden").addEventListener("click", startSuddenDeath);
  $("btn-again").addEventListener("click", startGame);
  $("btn-result-menu").addEventListener("click", () => { showScreen("home"); renderHome(); });
  $("btn-game-menu").addEventListener("click", () => { showScreen("home"); renderHome(); });

  $("t5-reveal-all").addEventListener("click", () => {
    const g = state.game;
    if (!g) return;
    g.revealedSlots = [true, true, true, true, true];
    tone(520, 0.08, "triangle", 0.07, 0);
    renderTop5(g, g.points.top5);
  });
  $("t5-nobody").addEventListener("click", () => resolveTop5(-1));

  $("mp-btn-timer").addEventListener("click", startOrResetTimer);
  $("mp-btn-win").addEventListener("click", () => resolve5mp(true));
  $("mp-btn-fail").addEventListener("click", () => resolve5mp(false));

  $("sz-btn-reveal").addEventListener("click", resolveSzamtipp);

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
