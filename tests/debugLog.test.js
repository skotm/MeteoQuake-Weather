import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEBUG_LOG_MAX,
  clearDebugLog,
  formatDebugLogForCopy,
  formatLogArg,
  getDebugLogEntries,
  installDebugLogCapture,
  pushDebugLog,
  redactLogText,
  subscribeDebugLog,
} from "../src/state/debugLog.js";

test("リングバッファは上限件数で古いものから捨てる", () => {
  clearDebugLog();
  for (let i = 0; i < DEBUG_LOG_MAX + 5; i += 1) pushDebugLog("log", [`entry ${i}`], i);
  const entries = getDebugLogEntries();
  assert.equal(entries.length, DEBUG_LOG_MAX);
  assert.equal(entries[0].text, "entry 5");
  assert.equal(entries.at(-1).text, `entry ${DEBUG_LOG_MAX + 4}`);
  clearDebugLog();
  assert.equal(getDebugLogEntries().length, 0);
});

test("購読者に更新が通知される", () => {
  clearDebugLog();
  let notified = 0;
  const unsubscribe = subscribeDebugLog(() => {
    notified += 1;
  });
  pushDebugLog("warn", ["hello"]);
  clearDebugLog();
  unsubscribe();
  pushDebugLog("warn", ["after unsubscribe"]);
  assert.equal(notified, 2);
  clearDebugLog();
});

test("URLのクエリ・座標・認証情報らしき値を伏せる", () => {
  const redacted = redactLogText(
    "GET https://api.example.com/v1/forecast?latitude=35.123456&longitude=139.123456 failed",
  );
  assert.equal(redacted, "GET https://api.example.com/v1/forecast failed");
  assert.ok(!redactLogText('{"latitude":35.123456,"name":"somewhere"}').includes("35.123456"));
  assert.ok(!redactLogText('{"latitude":35.123456,"name":"somewhere"}').includes("somewhere"));
  assert.ok(!redactLogText("token=abc123secret").includes("abc123secret"));
  assert.ok(!redactLogText("mail me at user@example.com").includes("user@example.com"));
  assert.ok(!redactLogText("at 35.123456, 139.654321").includes("35.123456"));
});

test("引数の整形（Error・循環参照・長い文字列）", () => {
  assert.equal(formatLogArg(new Error("boom")), "Error: boom");
  const circular = {};
  circular.self = circular;
  assert.equal(typeof formatLogArg(circular), "string");
  clearDebugLog();
  pushDebugLog("error", ["x".repeat(5000)]);
  assert.ok(getDebugLogEntries()[0].text.length <= 600);
  clearDebugLog();
});

test("コピー用整形", () => {
  clearDebugLog();
  pushDebugLog("warn", ["careful"], new Date(2026, 11, 16, 1, 2, 3).getTime());
  assert.equal(formatDebugLogForCopy(getDebugLogEntries()), "[01:02:03] WARN: careful");
  clearDebugLog();
});

test("console・未捕捉エラー・fetch失敗を横取りし、二重に仕掛けない", async () => {
  clearDebugLog();
  const listeners = {};
  const printed = [];
  const fakeWindow = {
    console: {
      log: (...args) => printed.push(args),
      info: () => {},
      warn: () => {},
      error: () => {},
    },
    addEventListener: (type, handler) => {
      listeners[type] = handler;
    },
    fetch: async (url) => {
      if (String(url).includes("missing")) return { ok: false, status: 404 };
      if (String(url).includes("abort")) {
        const error = new Error("aborted");
        error.name = "AbortError";
        throw error;
      }
      throw new TypeError("network down");
    },
  };

  assert.equal(installDebugLogCapture(fakeWindow), true);
  assert.equal(installDebugLogCapture(fakeWindow), false);

  fakeWindow.console.log("hello", { latitude: 35.123456 });
  assert.equal(printed.length, 1);
  listeners.error({ message: "kaboom" });
  listeners.unhandledrejection({ reason: new Error("rejected") });

  const response = await fakeWindow.fetch("https://api.example.com/missing?latitude=35.123456");
  assert.equal(response.status, 404);
  // 同じ失敗の連続は間引かれる
  await fakeWindow.fetch("https://api.example.com/missing?latitude=35.123456");
  await assert.rejects(fakeWindow.fetch("https://api.example.com/down"));
  await assert.rejects(fakeWindow.fetch("https://api.example.com/abort"));
  await new Promise((resolve) => setTimeout(resolve, 0));

  const texts = getDebugLogEntries().map((entry) => entry.text);
  assert.ok(texts.some((text) => text.startsWith("hello")));
  assert.ok(texts.some((text) => text.includes("window.onerror: kaboom")));
  assert.ok(texts.some((text) => text.includes("unhandledrejection: Error: rejected")));
  assert.equal(texts.filter((text) => text.includes("HTTP 404")).length, 1);
  assert.ok(texts.some((text) => text.includes("TypeError")));
  assert.ok(!texts.some((text) => text.includes("AbortError")));
  assert.ok(!texts.join("\n").includes("35.123456"));
  clearDebugLog();
});
