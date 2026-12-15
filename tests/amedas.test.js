import test from "node:test";
import assert from "node:assert/strict";
import {
  amedasEffectiveTimeMs, amedasKeyToMs, amedasPointBlockUrl, amedasStopColor,
  amedasTimeKey, amedasTimeLabel, buildAmedasFrames, fetchAmedasFrame,
  fetchAmedasSeries, formatAmedasValue, hourTicks, niceTicks,
  normalizeAmedasEntry, parseAmedasLatestTime,
} from "../src/data/amedas.js";
import { AMEDAS_ELEMENT_DEFS } from "../src/data/jma.js";

// JST 2026-12-16 00:20
const LATEST = Date.parse("2026-12-16T00:20:00+09:00");

test("時刻キー・ラベルはJSTで往復する", () => {
  assert.equal(amedasTimeKey(LATEST), "20261216002000");
  assert.equal(amedasTimeLabel(LATEST), "00:20");
  assert.equal(amedasKeyToMs("20261216002000"), LATEST);
  assert.equal(amedasKeyToMs("bad"), null);
  assert.equal(parseAmedasLatestTime("2026-12-16T00:23:45+09:00"), LATEST);
  assert.equal(parseAmedasLatestTime(""), null);
});

test("巻き戻しコマは過去3時間・10分刻みで最後が最新", () => {
  const frames = buildAmedasFrames(LATEST);
  assert.equal(frames.length, 19);
  assert.equal(frames[frames.length - 1], LATEST);
  assert.equal(frames[0], LATEST - 3 * 3600000);
  assert.deepEqual(buildAmedasFrames(null), []);
});

test("積雪は正時に切り下げ、それ以外はそのまま", () => {
  assert.equal(amedasEffectiveTimeMs("snow", LATEST), Date.parse("2026-12-16T00:00:00+09:00"));
  assert.equal(amedasEffectiveTimeMs("temp", LATEST), LATEST);
});

test("normalizeAmedasEntry は品質の悪い値を欠測にし観測要素を残す", () => {
  const entry = normalizeAmedasEntry({
    temp: [12.3, 0], wind: [5.0, 2], humidity: [60, 1], maxTempTime: { hour: 1 },
  });
  assert.equal(entry.temp, 12.3);
  assert.equal(entry.wind, null);
  assert.equal(entry.humidity, 60);
  assert.equal(entry.snow, null);
  assert.deepEqual(entry.observed.sort(), ["humidity", "temp", "wind"]);
  assert.equal(normalizeAmedasEntry(null), null);
});

test("色補間は既存要素定義の stops と一致する", () => {
  const stops = AMEDAS_ELEMENT_DEFS.temp.stops;
  assert.equal(amedasStopColor(stops, -20), stops[0][1]);
  assert.equal(amedasStopColor(stops, 45), stops[stops.length - 1][1]);
  assert.equal(amedasStopColor(stops, 0), "#4fc3f7");
  assert.match(amedasStopColor(stops, 5), /^#[0-9a-f]{6}$/);
  assert.equal(amedasStopColor(stops, null), null);
});

test("niceTicks / hourTicks / formatAmedasValue", () => {
  const axis = niceTicks(3.2, 8.7, 3);
  assert.ok(axis.min <= 3.2 && axis.max >= 8.7);
  assert.ok(axis.ticks.length >= 2 && axis.ticks.length <= 5);
  assert.equal(niceTicks(0, 0).max, 1);
  const ticks = hourTicks(LATEST - 3 * 3600000, LATEST);
  assert.deepEqual(ticks.map(amedasTimeLabel), ["22:00", "23:00", "00:00"]);
  assert.equal(formatAmedasValue(-0.04, 1), "0.0");
  assert.equal(formatAmedasValue(null), "--");
});

test("時系列ブロックURLは3時間ブロック開始時刻", () => {
  assert.equal(
    amedasPointBlockUrl("11001", Date.parse("2026-12-15T21:00:00+09:00")),
    "https://www.jma.go.jp/bosai/amedas/data/point/11001/20261215_21.json",
  );
});

test("全国コマ取得は同じ時刻をキャッシュし失敗は残さない", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return { ok: true, json: async () => ({ "11001": { temp: [1, 0] } }) };
  };
  try {
    const a = await fetchAmedasFrame(LATEST);
    const b = await fetchAmedasFrame(LATEST);
    assert.equal(calls, 1);
    assert.equal(a, b);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("推移取得はブロックをまたいで範囲内だけを古い順に返す", async () => {
  const originalFetch = globalThis.fetch;
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    if (url.endsWith("_21.json")) {
      return {
        ok: true,
        json: async () => ({
          "20261215213000": { temp: [2, 0], precipitation10m: [0, 0], wind: [3, 0], humidity: [50, 0] },
          "20261215235000": { temp: [9, 0] }, // 10分刻みでないキーはそのまま時刻として扱われる
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        "20261216000000": { temp: [1, 0], precipitation10m: [0.5, 0], wind: [4, 0] },
        "20261216002000": { temp: [1.5, 0], precipitation10m: [0, 0], wind: [5, 0] },
        "20261216003000": { temp: [9, 0] }, // 最新より先は除く
      }),
    };
  };
  try {
    const rows = await fetchAmedasSeries("11001", LATEST, 3);
    assert.equal(urls.length, 2);
    assert.deepEqual(rows.map((r) => amedasTimeLabel(r.timeMs)), ["21:30", "23:50", "00:00", "00:20"]);
    assert.equal(rows[2].precip10m, 0.5);
    assert.equal(rows[3].humidity, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("推移取得は全ブロック失敗で例外になる（未確認表示用）", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404 });
  try {
    await assert.rejects(() => fetchAmedasSeries("99999", LATEST, 3));
  } finally {
    globalThis.fetch = originalFetch;
  }
});
