// 文言は言語ファイルに分離し、言語ごとに遅延読み込みする。
// 直書きに戻さないこと（要件書§2、計画フェーズ1）。
const loaders = {
  ja: () => import("./ja.js"),
  en: () => import("./en.js"),
};

export const SUPPORTED_LOCALES = Object.keys(loaders);

export async function loadMessages(locale) {
  const load = loaders[locale] ?? loaders.ja;
  const mod = await load();
  return mod.default;
}

export function detectLocale() {
  const saved = localStorage.getItem("mqw.locale");
  if (saved && loaders[saved]) return saved;
  return navigator.language?.startsWith("ja") ? "ja" : "en";
}
