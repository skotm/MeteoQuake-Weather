// 利用条件への同意管理。
// - 初回起動時と、文面版が上がったときだけ同意ゲートを表示する。
// - 同意した版と日時をブラウザ内に保存し、同じ版では再表示しない。
// - 誤字修正など実質的な変更でない更新では版を上げない運用を想定する。
//   文面（i18n の consent.sections）を実質的に変えたら、ここも上げること。
export const CONSENT_VERSION = "2026-12-21";

const CONSENT_STORAGE_KEY = "mqw.consent";

function defaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadStoredConsent(storage = defaultStorage()) {
  try {
    const raw = storage?.getItem(CONSENT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.version === "string" &&
      parsed.version !== ""
    ) {
      return {
        version: parsed.version,
        agreedAt: typeof parsed.agreedAt === "string" ? parsed.agreedAt : null,
      };
    }
  } catch {
    // 壊れた保存値は未同意として扱う
  }
  return null;
}

export function saveConsent(consent, storage = defaultStorage()) {
  try {
    storage?.setItem(CONSENT_STORAGE_KEY, JSON.stringify(consent));
    return true;
  } catch {
    return false;
  }
}

export function buildConsent(now = new Date()) {
  return { version: CONSENT_VERSION, agreedAt: now.toISOString() };
}

// 保存済みの同意が現行版に対して有効かどうか。
// 未同意・旧版のいずれでも false になり、同意ゲートが表示される。
export function isConsentUpToDate(consent, version = CONSENT_VERSION) {
  return Boolean(consent) && consent.version === version;
}

// 旧版への同意記録がある場合だけ「更新」として案内文を出し分ける。
export function isConsentUpdate(consent, version = CONSENT_VERSION) {
  return Boolean(consent) && consent.version !== version;
}
