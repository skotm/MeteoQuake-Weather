// アメダスの時刻巻き戻し（過去3時間・10分刻み）と観測点の推移グラフ用データ。
// 気象庁 bosai の画面表示用データで公式APIではない（DATA_SOURCES.md）。
// 全国コマ（data/map/{時刻}.json）は1件が大きいため、取得はスライダーで
// 選んだ時刻だけに絞り、直近数件をキャッシュして往復で取り直さない。
// 観測点の推移は data/point/{コード}/{日付}_{時}.json（3時間ブロック）で、
// 終わったブロックは変わらないため保持し、最新を含むものだけ短期で使い回す。
import { amedasPick } from "./jma.js";

export const AMEDAS_BASE = "https://www.jma.go.jp/bosai/amedas";
export const AMEDAS_STEP_MIN = 10;
export const AMEDAS_RANGE_MIN = 180; // さかのぼれる範囲（3時間）
export const AMEDAS_SERIES_HOURS = [3, 6, 12, 24]; // 推移グラフで選べる範囲
const STEP_MS = AMEDAS_STEP_MIN * 60 * 1000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const p2 = (n) => String(n).padStart(2, "0");

// ---- 時刻ユーティリティ（すべてJST）----
function jstParts(ms) {
  const d = new Date(ms + JST_OFFSET_MS);
  return {
    y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(),
    h: d.getUTCHours(), mi: d.getUTCMinutes(),
  };
}

// ms → "YYYYMMDDHHmm00"（JST、全国コマのファイル名）
export function amedasTimeKey(ms) {
  const t = jstParts(ms);
  return `${t.y}${p2(t.mo)}${p2(t.d)}${p2(t.h)}${p2(t.mi)}00`;
}

export function amedasTimeLabel(ms) {
  const t = jstParts(ms);
  return `${p2(t.h)}:${p2(t.mi)}`;
}

export function amedasDateTimeLabel(ms) {
  const t = jstParts(ms);
  return `${t.mo}/${t.d} ${p2(t.h)}:${p2(t.mi)}`;
}

// "YYYYMMDDHHmmss"（JST）→ ms
export function amedasKeyToMs(key) {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(String(key));
  if (!m) return null;
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - JST_OFFSET_MS;
}

// latest_time.txt の中身 → 10分に切り下げたms。解釈できなければ null。
export function parseAmedasLatestTime(text) {
  const ms = Date.parse(String(text ?? "").trim());
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / STEP_MS) * STEP_MS;
}

// 最新から3時間前までのコマ（古い→新しい、最後が最新）。
export function buildAmedasFrames(latestMs) {
  if (latestMs == null) return [];
  const steps = AMEDAS_RANGE_MIN / AMEDAS_STEP_MIN;
  const frames = [];
  for (let i = steps; i >= 0; i--) frames.push(latestMs - i * STEP_MS);
  return frames;
}

// 積雪は毎正時のコマにしか値が無いため、正時に切り下げて読む。
export function amedasEffectiveTimeMs(element, timeMs) {
  return element === "snow" ? Math.floor(timeMs / 3600000) * 3600000 : timeMs;
}

// ---- 値の取り出し ----
// 全国コマ・時系列の生エントリ（要素: [値, 品質]）を表示用の数値に整える。
// observed は観測している要素キー（観測していない項目を詳細に出さないため）。
export const AMEDAS_VALUE_KEYS = [
  "temp", "precipitation10m", "precipitation1h", "precipitation3h", "precipitation24h",
  "wind", "windDirection", "gust", "gustDirection", "humidity", "pressure",
  "sun1h", "snow", "maxTemp", "minTemp",
];

export function normalizeAmedasEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const values = {};
  const observed = [];
  for (const key of AMEDAS_VALUE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(entry, key)) observed.push(key);
    values[key] = amedasPick(entry, key);
  }
  return { ...values, observed };
}

export function formatAmedasValue(v, decimals = 1) {
  if (v == null || !Number.isFinite(v)) return "--";
  const s = v.toFixed(decimals);
  return s === "-0.0" ? "0.0" : s === "-0" ? "0" : s;
}

// stops（[値, 色] 昇順）から色を補間する。地図の色分けと同じスケール。
function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function amedasStopColor(stops, v) {
  if (v == null || !stops?.length) return null;
  if (v <= stops[0][0]) return stops[0][1];
  const last = stops[stops.length - 1];
  if (v >= last[0]) return last[1];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [v0, c0] = stops[i - 1];
      const [v1, c1] = stops[i];
      const t = (v - v0) / (v1 - v0);
      const a = hexToRgb(c0);
      const b = hexToRgb(c1);
      return `#${a.map((x, k) => Math.round(x + (b[k] - x) * t).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return last[1];
}

// ---- 全国コマの取得（キャッシュ付き）----
// 1コマが大きいので保持は直近6件まで。取得中の同じ時刻は1回にまとめる。
// 失敗した取得はキャッシュに残さず、次に選んだとき再試行できるようにする。
const FRAME_CACHE_MAX = 6;
const frameCache = new Map(); // timeKey -> Promise<object>

export function fetchAmedasFrame(timeMs, { signal } = {}) {
  const key = amedasTimeKey(timeMs);
  const hit = frameCache.get(key);
  if (hit) {
    frameCache.delete(key);
    frameCache.set(key, hit); // LRU更新
    return hit;
  }
  const promise = (async () => {
    const response = await fetch(`${AMEDAS_BASE}/data/map/${key}.json`, { signal });
    if (!response.ok) throw new Error(`amedas map ${response.status}`);
    return response.json();
  })();
  frameCache.set(key, promise);
  promise.catch(() => {
    if (frameCache.get(key) === promise) frameCache.delete(key);
  });
  while (frameCache.size > FRAME_CACHE_MAX) frameCache.delete(frameCache.keys().next().value);
  return promise;
}

export async function fetchAmedasLatestMs({ signal } = {}) {
  const response = await fetch(`${AMEDAS_BASE}/data/latest_time.txt`, { signal });
  if (!response.ok) throw new Error(`amedas time ${response.status}`);
  const ms = parseAmedasLatestTime(await response.text());
  if (ms == null) throw new Error("amedas time parse failed");
  return ms;
}

// ---- 1観測点の推移（3時間ブロック）----
function blockStartMs(ms) {
  const t = jstParts(ms);
  const hh = Math.floor(t.h / 3) * 3;
  return Date.UTC(t.y, t.mo - 1, t.d, hh, 0, 0) - JST_OFFSET_MS;
}

export function amedasPointBlockUrl(code, blockMs) {
  const t = jstParts(blockMs);
  return `${AMEDAS_BASE}/data/point/${code}/${t.y}${p2(t.mo)}${p2(t.d)}_${p2(t.h)}.json`;
}

const BLOCK_CACHE_MAX = 48;
const blockCache = new Map(); // url -> { at, final, promise }

function loadPointBlock(code, blockMs, latestMs) {
  const url = amedasPointBlockUrl(code, blockMs);
  const hit = blockCache.get(url);
  // 終わったブロックは変わらない。最新を含むブロックは60秒だけ使い回す。
  if (hit && (hit.final || Date.now() - hit.at < 60 * 1000)) return hit.promise;
  const promise = (async () => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`amedas point ${response.status}`);
    return response.json();
  })();
  const entry = { at: Date.now(), final: blockMs + 3 * 3600000 <= latestMs, promise };
  blockCache.set(url, entry);
  promise.catch(() => {
    if (blockCache.get(url) === entry) blockCache.delete(url);
  });
  while (blockCache.size > BLOCK_CACHE_MAX) blockCache.delete(blockCache.keys().next().value);
  return promise;
}

// 推移の行（古い順、欠測は null）。一部ブロックの失敗は残りで描き、
// 全滅したら例外にして呼び出し側で「未確認」と表示する。
export async function fetchAmedasSeries(code, latestMs, hours = 6) {
  const from = latestMs - hours * 3600000;
  const blocks = [];
  for (let b = blockStartMs(from); b <= latestMs; b += 3 * 3600000) blocks.push(b);
  const results = await Promise.allSettled(blocks.map((b) => loadPointBlock(code, b, latestMs)));
  const rows = new Map();
  let okBlocks = 0;
  for (const result of results) {
    if (result.status !== "fulfilled" || !result.value || typeof result.value !== "object") continue;
    okBlocks += 1;
    for (const [key, entry] of Object.entries(result.value)) {
      const timeMs = amedasKeyToMs(key);
      if (timeMs == null || timeMs < from || timeMs > latestMs) continue;
      rows.set(timeMs, {
        timeMs,
        temp: amedasPick(entry, "temp"),
        precip10m: amedasPick(entry, "precipitation10m"),
        wind: amedasPick(entry, "wind"),
        humidity: amedasPick(entry, "humidity"),
      });
    }
  }
  if (okBlocks === 0) throw new Error("amedas series unavailable");
  return [...rows.values()].sort((a, b) => a.timeMs - b.timeMs);
}

// ---- グラフの目盛り ----
// 「きりのよい」刻み（1,2,5×10^n）を選ぶ。
function niceStep(rough) {
  const pow = 10 ** Math.floor(Math.log10(rough));
  const f = rough / pow;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nice * pow;
}

// 値の範囲 [min, max] を覆う縦軸の目盛り（2〜5本程度）。
export function niceTicks(min, max, target = 3) {
  if (!(max > min)) max = min + 1;
  const step = niceStep((max - min) / Math.max(1, target - 1));
  const lo = Math.floor(min / step + 1e-9) * step;
  const hi = Math.ceil(max / step - 1e-9) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step * 1e-6; v += step) ticks.push(Math.round(v / step) * step);
  const decimals = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step) - 1e-9));
  return { ticks, min: ticks[0], max: ticks[ticks.length - 1], decimals };
}

// 横軸の目盛り: [t0, t1] に含まれる正時（JST）のms。長い範囲では間引く。
export function hourTicks(t0, t1, maxCount = 5) {
  for (const stepH of [1, 2, 3, 6, 12]) {
    const step = stepH * 3600000;
    const ticks = [];
    for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push(t);
    if (ticks.length <= maxCount) return ticks;
  }
  return [];
}
