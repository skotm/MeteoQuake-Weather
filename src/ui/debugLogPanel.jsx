import { useEffect, useState } from "react";
import {
  clearDebugLog,
  formatDebugLogForCopy,
  formatDebugLogTime,
  getDebugLogEntries,
  subscribeDebugLog,
} from "../state/debugLog.js";

const FILTERS = [
  { id: "all", labelKey: "debugFilterAll" },
  { id: "log", label: "LOG" },
  { id: "warn", label: "WARN" },
  { id: "error", label: "ERROR" },
];

function matchesFilter(entry, filter) {
  if (filter === "all") return true;
  if (filter === "log") return entry.level === "log" || entry.level === "info";
  return entry.level === filter;
}

// デバッグログの閲覧・コピー・クリア。設定の隠し導線からのみ開く。
export function DebugLogPanel({ t, tokens }) {
  const [, setRevision] = useState(0);
  const [filter, setFilter] = useState("all");
  const [copyState, setCopyState] = useState("idle");

  useEffect(
    () => subscribeDebugLog(() => setRevision((value) => value + 1)),
    [],
  );

  const entries = getDebugLogEntries().filter((entry) => matchesFilter(entry, filter));
  const displayed = entries.slice().reverse();

  async function handleCopy() {
    const text = formatDebugLogForCopy(entries);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = text;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
    setTimeout(() => setCopyState("idle"), 2000);
  }

  return (
    <div className="debug-log">
      <p className="debug-log-note" style={{ color: tokens.textSecondary }}>
        {t.settings.debugNote}
      </p>
      <div className="debug-log-filters">
        {FILTERS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={filter === item.id ? "debug-log-chip is-active" : "debug-log-chip"}
            style={{
              color: filter === item.id ? tokens.text : tokens.textSecondary,
              background: tokens.cardBg,
              borderColor: tokens.cardBorder,
            }}
            onClick={() => setFilter(item.id)}
          >
            {item.labelKey ? t.settings[item.labelKey] : item.label}
          </button>
        ))}
      </div>
      <div className="debug-log-actions">
        <button
          type="button"
          className="primary-button"
          onClick={handleCopy}
          disabled={entries.length === 0}
        >
          {copyState === "copied"
            ? t.settings.debugCopied
            : copyState === "failed"
              ? t.settings.debugCopyFailed
              : t.settings.debugCopy}
        </button>
        <button
          type="button"
          className="settings-reset"
          style={{ color: tokens.text, background: tokens.cardBg, borderColor: tokens.cardBorder }}
          onClick={clearDebugLog}
          disabled={entries.length === 0}
        >
          {t.settings.debugClear}
        </button>
      </div>
      {displayed.length === 0 ? (
        <p className="debug-log-empty" style={{ color: tokens.textSecondary }}>
          {t.settings.debugEmpty}
        </p>
      ) : (
        <ol className="debug-log-list">
          {displayed.map((entry) => (
            <li key={entry.id} className="debug-log-entry">
              <div className="debug-log-meta">
                <span style={{ color: tokens.textSecondary }}>
                  {formatDebugLogTime(entry.time)}
                </span>
                <span className={`debug-log-level is-${entry.level}`}>
                  {entry.level.toUpperCase()}
                </span>
              </div>
              <div className="debug-log-text">{entry.text}</div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
