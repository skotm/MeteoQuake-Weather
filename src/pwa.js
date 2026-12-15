// PWA: Service Worker登録・更新検知・インストールプロンプト。
// vite-plugin-pwa の仮想モジュールはビルド時のみ解決される。
import { registerSW } from "virtual:pwa-register";

let updateSW = null;
let needRefresh = false;
const refreshListeners = new Set();

export function initPwa() {
  if (updateSW) return;
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      needRefresh = true;
      for (const listener of refreshListeners) listener(true);
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      // 開きっぱなしでも更新に気づけるよう、1時間ごとに確認する。
      setInterval(() => registration.update().catch(() => {}), 60 * 60 * 1000);
    },
  });
}

export function subscribeNeedRefresh(listener) {
  refreshListeners.add(listener);
  if (needRefresh) listener(true);
  return () => refreshListeners.delete(listener);
}

export function applyUpdate() {
  if (updateSW) updateSW(true);
  else window.location.reload();
}

// ---- インストール（beforeinstallprompt は Chrome系のみ）----
let installPromptEvent = null;
const installListeners = new Set();

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPromptEvent = event;
    for (const listener of installListeners) listener(true);
  });
  window.addEventListener("appinstalled", () => {
    installPromptEvent = null;
    for (const listener of installListeners) listener(false);
  });
}

export function subscribeInstallPrompt(listener) {
  installListeners.add(listener);
  listener(Boolean(installPromptEvent));
  return () => installListeners.delete(listener);
}

export async function promptInstall() {
  if (!installPromptEvent) return false;
  const event = installPromptEvent;
  installPromptEvent = null;
  for (const listener of installListeners) listener(false);
  await event.prompt();
  const choice = await event.userChoice.catch(() => null);
  return choice?.outcome === "accepted";
}

export function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}
