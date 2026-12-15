// アプリ内デバッグログ。
// 実機では開発者ツールに繋げないことがあるため、console 出力・未捕捉エラー・
// 取得（fetch）失敗をメモリ上のリングバッファに保持し、設定の隠し導線から
// 閲覧・コピーできるようにする。
// - バッファはメモリのみ。再読み込みで消え、外部へ送信しない。
// - 個人情報を残さないため、記録前に URL のクエリ・座標らしき値・
//   認証情報らしき値を伏せる（redactLogText）。
// - バッファは React state ではなくモジュールスコープで持ち、表示側は
//   購読コールバックで更新を知る（ログ発生のたびに再描画しないため）。

export const DEBUG_LOG_MAX = 500;
const DEBUG_LOG_MAX_TEXT = 600;
const FETCH_FAILURE_DEDUPE_MS = 15_000;

let buffer = [];
let seq = 0;
const subscribers = new Set();
const recentFetchFailures = new Map();

function notify() {
  for (const listener of subscribers) {
    try {
      listener();
    } catch {
      // 購読側の失敗でログ機構を止めない
    }
  }
}

const SENSITIVE_KEY =
  "(?:lat|lon|lng|latitude|longitude|name|address|token|api[_-]?key|password|secret|authorization|cookie)";

export function redactLogText(text) {
  return String(text)
    // URL はオリジン＋パスだけ残し、クエリ・フラグメント・認証情報を落とす
    // （座標や検索語はクエリに入るため）。
    .replace(/https?:\/\/[^\s"'<>]+/gi, (url) => {
      try {
        const parsed = new URL(url);
        return `${parsed.origin}${parsed.pathname}`;
      } catch {
        return "[url]";
      }
    })
    .replace(/[^\s"'<>]+@[^\s"'<>]+\.[^\s"'<>]+/g, "[email]")
    .replace(
      new RegExp(`("?${SENSITIVE_KEY}"?\\s*[:=]\\s*)("[^"]*"|'[^']*'|[^\\s,}\\]]+)`, "gi"),
      "$1[redacted]",
    )
    // 小数点以下5桁以上の数値は座標の可能性が高いので伏せる。
    .replace(/\b-?\d{1,3}\.\d{5,}\b/g, "[coord]");
}

export function formatLogArg(arg) {
  if (typeof arg === "string") return arg;
  if (arg instanceof Error) return `${arg.name}: ${arg.message}`;
  if (arg === undefined) return "undefined";
  if (arg === null || typeof arg !== "object") return String(arg);
  try {
    return JSON.stringify(arg, (_key, value) =>
      typeof value === "bigint" ? value.toString() : value,
    );
  } catch {
    return String(arg);
  }
}

export function pushDebugLog(level, args, now = Date.now()) {
  const text = redactLogText(args.map(formatLogArg).join(" ")).slice(0, DEBUG_LOG_MAX_TEXT);
  seq += 1;
  buffer.push({ id: seq, level, time: now, text });
  if (buffer.length > DEBUG_LOG_MAX) buffer.splice(0, buffer.length - DEBUG_LOG_MAX);
  notify();
}

export function getDebugLogEntries() {
  return buffer.slice();
}

export function clearDebugLog() {
  buffer = [];
  recentFetchFailures.clear();
  notify();
}

export function subscribeDebugLog(listener) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

function formatTime(time) {
  const date = new Date(time);
  const pad = (value) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatDebugLogTime(time) {
  return formatTime(time);
}

export function formatDebugLogForCopy(entries) {
  return entries
    .map((entry) => `[${formatTime(entry.time)}] ${entry.level.toUpperCase()}: ${entry.text}`)
    .join("\n");
}

function fetchUrlOf(input) {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  if (input && typeof input.url === "string") return input.url;
  return "";
}

function logFetchFailure(input, detail, now = Date.now()) {
  const url = redactLogText(fetchUrlOf(input));
  const text = `fetch failed: ${detail} ${url}`.trim();
  // タイル取得の連続失敗などでバッファが埋まらないよう、同じ失敗は間引く。
  const last = recentFetchFailures.get(text);
  if (last != null && now - last < FETCH_FAILURE_DEDUPE_MS) return;
  recentFetchFailures.set(text, now);
  if (recentFetchFailures.size > 200) {
    for (const [key, time] of recentFetchFailures) {
      if (now - time >= FETCH_FAILURE_DEDUPE_MS) recentFetchFailures.delete(key);
    }
  }
  pushDebugLog("warn", [text], now);
}

// console・未捕捉エラー・fetch 失敗の横取りを一度だけ仕掛ける。
// 元の console 出力と fetch の戻り値はそのまま維持する。
export function installDebugLogCapture(win = globalThis) {
  if (!win || win.__mqwDebugLogInstalled) return false;
  win.__mqwDebugLogInstalled = true;

  const targetConsole = win.console;
  if (targetConsole) {
    for (const method of ["log", "info", "warn", "error"]) {
      const original = targetConsole[method]?.bind(targetConsole);
      if (!original) continue;
      targetConsole[method] = (...args) => {
        original(...args);
        try {
          pushDebugLog(method, args);
        } catch {
          // ログ機構自体の失敗は握りつぶす
        }
      };
    }
  }

  if (typeof win.addEventListener === "function") {
    win.addEventListener("error", (event) => {
      try {
        pushDebugLog("error", [`window.onerror: ${event.message ?? ""}`]);
      } catch {
        // 同上
      }
    });
    win.addEventListener("unhandledrejection", (event) => {
      try {
        pushDebugLog("error", ["unhandledrejection:", event.reason]);
      } catch {
        // 同上
      }
    });
  }

  if (typeof win.fetch === "function") {
    const originalFetch = win.fetch.bind(win);
    win.fetch = (...args) => {
      const promise = originalFetch(...args);
      try {
        promise.then(
          (response) => {
            if (response && !response.ok) logFetchFailure(args[0], `HTTP ${response.status}`);
          },
          (error) => {
            // 中断はタブ切替などの通常操作でも起きるため記録しない。
            if (error?.name !== "AbortError") {
              logFetchFailure(args[0], error?.name ?? "network error");
            }
          },
        );
      } catch {
        // 観測に失敗しても取得自体は妨げない
      }
      return promise;
    };
  }

  return true;
}
