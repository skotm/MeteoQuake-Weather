// 気象庁 bosai の気象解説情報（r8）。
// 一覧 information.json（府県・地方の気象解説情報、潮位の解説情報、
// 竜巻注意情報）と、本文 denbun/{jsonName}.json。
// 旧 information/data/information.json は更新が止まっているため使わない。
// bosai の JSON は画面表示用データで公式APIではない（DATA_SOURCES.md）。
// 取得失敗時は呼び出し側で「未確認」と表示し、正常に見せない。
import { OFFICES, officeForLocation } from "./jma.js";

export const INFORMATION_TTL_MS = 10 * 60 * 1000;

const LIST_URL = "https://www.jma.go.jp/bosai/information/data/r8/information.json";
const BODY_BASE = "https://www.jma.go.jp/bosai/information/data/r8/denbun/";

// 地方予報区（centers）→ 配下の気象台コード（area.json の centers.children）。
// 地点の気象台が含まれる地方の解説情報を「該当」として拾うために使う。
export const CENTER_OFFICES = {
  "010100": ["011000", "012000", "013000", "014030", "014100", "015000", "016000", "017000"],
  "010200": ["020000", "030000", "040000", "050000", "060000", "070000"],
  "010300": ["080000", "090000", "100000", "110000", "120000", "130000", "140000", "190000", "200000"],
  "010400": ["210000", "220000", "230000", "240000"],
  "010500": ["150000", "160000", "170000", "180000"],
  "010600": ["250000", "260000", "270000", "280000", "290000", "300000"],
  "010700": ["310000", "320000", "330000", "340000"],
  "010800": ["360000", "370000", "380000", "390000"],
  "010900": ["350000", "400000", "410000", "420000", "430000", "440000"],
  "011000": ["450000", "460040", "460100"],
  "011100": ["471000", "472000", "473000", "474000"],
};

// 種別: tornado=竜巻注意情報 tide=潮位の解説情報 center=地方 office=府県
export function informationKind(entry) {
  if (entry?.header === "VPHW51" || (entry?.controlTitle ?? "").includes("竜巻")) return "tornado";
  if (entry?.header === "VMCJ55" || (entry?.controlTitle ?? "").includes("潮位")) return "tide";
  if (entry?.areaType === "centers") return "center";
  return "office";
}

// 有効期限。竜巻注意情報は validDatetime（約1時間）が実効期限で、
// valid は一覧保持用の先の日付のため、validDatetime を優先する。
function expiryMs(entry) {
  const raw = entry?.validDatetime ?? entry?.valid;
  const ms = raw ? Date.parse(raw) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

// 一覧を現在の発表だけに整形する。
// 同じ事象（eventId、無ければ区域＋種別）は最新の号だけ残し、
// 有効期限切れは出さない。並びは竜巻を先頭に、以降は発表時刻の新しい順。
export function normalizeInformation(data, nowMs = Date.now()) {
  const entries = Array.isArray(data) ? data : [];
  const latest = new Map();
  for (const entry of entries) {
    if (!entry?.headTitle || !entry?.jsonName || !entry?.reportDatetime) continue;
    const expiry = expiryMs(entry);
    if (expiry != null && expiry <= nowMs) continue;
    const key = entry.eventId
      ? `event:${entry.eventId}`
      : `area:${entry.areaCode ?? ""}:${entry.header ?? ""}`;
    const prev = latest.get(key);
    if (!prev || entry.reportDatetime > prev.reportDatetime) latest.set(key, entry);
  }
  return [...latest.values()]
    .map((entry) => ({
      kind: informationKind(entry),
      controlTitle: entry.controlTitle ?? "",
      headTitle: entry.headTitle,
      serial: entry.serial != null ? String(entry.serial) : "",
      reportDatetime: entry.reportDatetime,
      validDatetime: entry.validDatetime ?? null,
      publishingOffice: entry.publishingOffice ?? entry.editorialOffice ?? "",
      areaType: entry.areaType ?? "",
      areaCode: entry.areaCode ?? "",
      areaCodes: Array.isArray(entry.areaCodes) ? entry.areaCodes : [entry.areaCode].filter(Boolean),
      jsonName: entry.jsonName,
    }))
    .sort((a, b) => {
      const rank = (item) => (item.kind === "tornado" ? 0 : 1);
      return rank(a) - rank(b) || b.reportDatetime.localeCompare(a.reportDatetime);
    });
}

// 地点に該当する解説情報。府県・潮位・竜巻は気象台コード一致、
// 地方は配下に地点の気象台を含むもの。竜巻→府県→地方→潮位の順。
export function informationForLocation(items, location) {
  const office = location ? officeForLocation(location) : null;
  if (!office) return { office: null, local: [] };
  const local = (items ?? []).filter((item) => {
    if (item.kind === "center") {
      return (CENTER_OFFICES[item.areaCode] ?? []).includes(office.code);
    }
    return item.areaCodes.includes(office.code) || item.areaCode === office.code;
  });
  const rank = { tornado: 0, office: 1, center: 2, tide: 3 };
  local.sort((a, b) => rank[a.kind] - rank[b.kind] || b.reportDatetime.localeCompare(a.reportDatetime));
  return { office, local };
}

// 本文JSONから見出し文と本文テキストを取り出す。
// commentText は <br> 区切りのプレーンテキスト（［気象概況］等の見出し込み）。
// HTMLとして描画せず、タグを改行に置き換えた文字列だけを返す。
export function normalizeInformationBody(data) {
  if (!data || typeof data !== "object") return null;
  const toText = (raw) => (raw ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, "　")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return {
    headTitle: data.headTitle ?? "",
    serial: data.serial != null ? String(data.serial) : "",
    reportDatetime: data.reportDatetime ?? "",
    publishingOffice: data.publishingOffice ?? data.editorialOffice ?? "",
    validDatetime: data.validDatetime ?? null,
    headlineText: toText(data.headlineText),
    commentText: toText(data.commentText),
  };
}

let listCache = null;
const bodyCache = new Map();

// 一覧取得（10分キャッシュ）。失敗時は古いキャッシュがあれば stale で返し、
// 無ければ投げる（呼び出し側で「未確認」）。
export async function fetchInformationList({ signal } = {}) {
  if (listCache && Date.now() - listCache.fetchedAt < INFORMATION_TTL_MS) {
    return { items: listCache.items, fetchedAt: listCache.fetchedAt, stale: false };
  }
  try {
    const response = await fetch(LIST_URL, { signal });
    if (!response.ok) throw new Error(`information ${response.status}`);
    const items = normalizeInformation(await response.json());
    listCache = { items, fetchedAt: Date.now() };
    return { items, fetchedAt: listCache.fetchedAt, stale: false };
  } catch (error) {
    if (listCache) return { items: listCache.items, fetchedAt: listCache.fetchedAt, stale: true };
    throw error;
  }
}

// 本文取得。展開したときだけ呼び、10分キャッシュする。
export async function fetchInformationBody(jsonName, { signal } = {}) {
  const cached = bodyCache.get(jsonName);
  if (cached && Date.now() - cached.fetchedAt < INFORMATION_TTL_MS) {
    return { ...cached.value, stale: false };
  }
  try {
    const response = await fetch(`${BODY_BASE}${encodeURIComponent(jsonName)}.json`, { signal });
    if (!response.ok) throw new Error(`information body ${response.status}`);
    const value = normalizeInformationBody(await response.json());
    if (!value) throw new Error("information body empty");
    bodyCache.set(jsonName, { value, fetchedAt: Date.now() });
    return { ...value, stale: false };
  } catch (error) {
    if (cached) return { ...cached.value, stale: true };
    throw error;
  }
}

// ---- 英語表示用の見出し ----
// 公式タイトルは日本語文のため、英語表示では区域名（官署表の英名・
// 地方名）と現象名から組み立てる。本文が日本語公式文である旨は
// 画面側の注記で明示する。
const CENTER_NAMES_EN = {
  "010100": "Hokkaido",
  "010200": "Tohoku",
  "010300": "Kanto-Koshin",
  "010400": "Tokai",
  "010500": "Hokuriku",
  "010600": "Kinki",
  "010700": "Chugoku",
  "010800": "Shikoku",
  "010900": "Northern Kyushu",
  "011000": "Southern Kyushu",
  "011100": "Okinawa",
};

const PHENOMENON_EN = [
  ["暴風雪", "blizzard"], ["大雪", "heavy snow"], ["大雨", "heavy rain"],
  ["暴風", "storm"], ["強風", "strong wind"], ["波浪", "high waves"],
  ["高潮", "storm surge"], ["土砂災害", "landslide"], ["洪水", "flood"],
  ["濃霧", "dense fog"], ["雷", "thunderstorm"], ["乾燥", "dry air"],
  ["なだれ", "avalanche"], ["融雪", "snowmelt"], ["低温", "low temperature"],
  ["霜", "frost"], ["着氷", "icing"], ["着雪", "snow accretion"],
  ["副振動", "meteotsunami"], ["潮位", "tide"], ["竜巻", "tornado"],
  ["雪", "snow"], ["雨", "rain"], ["霧", "fog"],
];

function phenomenonEn(headTitle) {
  const match = /[（(]([^）)]+)[）)]/.exec(String(headTitle ?? ""));
  const text = match ? match[1] : String(headTitle ?? "");
  for (const [ja, en] of PHENOMENON_EN) {
    if (text.includes(ja)) return en;
  }
  return "";
}

function officeNameEn(areaCode) {
  const office = OFFICES.find(([, , code]) => code === areaCode);
  return office ? office[1] : "";
}

export function informationTitle(item, locale) {
  if (!item) return "";
  if (locale === "ja") return item.headTitle ?? "";
  const area = item.kind === "center"
    ? CENTER_NAMES_EN[item.areaCode] ?? ""
    : officeNameEn(item.areaCode)
      || officeNameEn((item.areaCodes ?? [])[0] ?? "");
  const phenomenon = phenomenonEn(item.headTitle);
  const suffix = item.kind === "tornado"
    ? "tornado advisory"
    : item.kind === "tide"
      ? "tide commentary"
      : "weather commentary";
  const base = [area, suffix].filter(Boolean).join(" ");
  return phenomenon && item.kind !== "tornado" && item.kind !== "tide"
    ? `${base} (${phenomenon})`
    : base || "JMA weather commentary";
}
