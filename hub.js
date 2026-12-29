(function () {
  "use strict";

  // 1. Register offline Service Worker (HTTPS / localhost only)
  if (
    "serviceWorker" in navigator &&
    (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")
  ) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    });
  }

  // 2. Keep screen awake on iOS 16.4+ / modern browsers
  let wakeLock = null;
  async function requestWakeLock() {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible") return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch (_) {}
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") requestWakeLock();
  });
  window.addEventListener("pointerdown", () => { if (!wakeLock) requestWakeLock(); }, { passive: true });

  // 3. Light haptic feedback on Android card taps
  document.querySelectorAll(".game-card").forEach((card) => {
    card.addEventListener("click", () => {
      try {
        if (window.AndroidBridge && typeof window.AndroidBridge.vibrate === "function") {
          window.AndroidBridge.vibrate("light");
        }
      } catch (_) {}
    });
  });

  // 4. Show iOS install hint only in browser mode (hidden in Android WebView & standalone PWA)
  const isAndroidApp = Boolean(window.AndroidBridge);
  const isStandalone =
    window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);

  const btnIos = document.getElementById("btn-hub-ios");
  const modalIos = document.getElementById("modal-ios");
  const btnClose = document.getElementById("btn-close-ios");

  if (!isAndroidApp && !isStandalone && btnIos) {
    btnIos.classList.remove("hidden");
  }

  function closeModal() {
    if (modalIos) modalIos.classList.add("hidden");
  }

  if (btnIos && modalIos) {
    btnIos.addEventListener("click", () => modalIos.classList.remove("hidden"));
    if (btnClose) btnClose.addEventListener("click", closeModal);
    modalIos.addEventListener("click", (e) => { if (e.target === modalIos) closeModal(); });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !modalIos.classList.contains("hidden")) closeModal();
    });
  }

  window.__handleBack = function () {
    if (modalIos && !modalIos.classList.contains("hidden")) {
      closeModal();
      return true;
    }
    return false;
  };
})();
