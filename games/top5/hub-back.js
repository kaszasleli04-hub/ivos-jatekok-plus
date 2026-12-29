(function () {
  "use strict";

  const BACK_URL = "../../index.html";

  // Inject subtle floating "‹ Játékok" button on Top 5's home screen only
  // (keeps Top 5's own styles.css, app.js, and question banks 100% untouched!)
  const style = document.createElement("style");
  style.textContent = [
    ".hub-back-pill{position:fixed;top:calc(12px + env(safe-area-inset-top));left:calc(12px + env(safe-area-inset-left));",
    "z-index:90;display:inline-flex;align-items:center;gap:4px;height:34px;padding:0 12px 0 9px;border-radius:999px;",
    "background:rgba(20,26,38,0.88);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);",
    "border:1px solid rgba(255,255,255,0.14);color:#E2E8F0;font:700 12.5px/1 -apple-system,BlinkMacSystemFont,Roboto,sans-serif;",
    "text-decoration:none;box-shadow:0 8px 20px rgba(0,0,0,0.38);transition:opacity .15s ease,transform .12s ease;}",
    ".hub-back-pill:active{transform:scale(0.96);background:rgba(30,39,56,0.96);}",
    ".hub-back-pill.is-hidden{opacity:0;pointer-events:none;}"
  ].join("");
  document.head.appendChild(style);

  const pill = document.createElement("a");
  pill.href = BACK_URL;
  pill.className = "hub-back-pill";
  pill.setAttribute("aria-label", "Vissza a játékválasztóba");
  pill.innerHTML =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg><span>Játékok</span>';
  document.body.appendChild(pill);

  function syncVisibility() {
    const home = document.getElementById("screen-home");
    const onHome = Boolean(home && home.classList.contains("active"));
    pill.classList.toggle("is-hidden", !onHome);
  }

  syncVisibility();
  const obs = new MutationObserver(syncVisibility);
  ["screen-home", "screen-game", "screen-result"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) obs.observe(el, { attributes: true, attributeFilter: ["class"] });
  });

  // Chain Android hardware back button: on Top 5 home screen -> return to Hub
  const prevBack = window.__handleBack;
  window.__handleBack = function () {
    if (typeof prevBack === "function" && prevBack()) {
      return true;
    }
    window.location.href = BACK_URL;
    return true;
  };
})();
