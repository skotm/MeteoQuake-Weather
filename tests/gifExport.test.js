import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GIF_MAX_WIDTH,
  GIF_MIN_DELAY_MS,
  gifFrameDelayMs,
  gifOutputSize,
} from "../src/ui/gifExport.js";

test("最大幅を超える地図は縦横比を保って縮小する", () => {
  const size = gifOutputSize(1440, 2400, 2);
  assert.equal(size.width, GIF_MAX_WIDTH);
  assert.equal(size.mapHeight, 1200);
  assert.equal(size.footerHeight, 74);
  assert.equal(size.height, 1274);
  assert.equal(size.scale, 0.5);
});

test("最大幅以下の地図は拡大しない", () => {
  const size = gifOutputSize(390, 700, 1);
  assert.equal(size.width, 390);
  assert.equal(size.mapHeight, 700);
  assert.equal(size.footerHeight, 54);
  assert.equal(size.height, 754);
  assert.equal(size.scale, 1);
});

test("凡例行数でフッター高さが変わる", () => {
  assert.equal(gifOutputSize(720, 720, 0).footerHeight, 34);
  assert.equal(gifOutputSize(720, 720, 3).footerHeight, 94);
  assert.equal(gifOutputSize(720, 720, -2).footerHeight, 34);
});

test("壊れた入力でも最低限のサイズになる", () => {
  const size = gifOutputSize(0, Number.NaN, Number.NaN);
  assert.equal(size.width, 1);
  assert.equal(size.mapHeight, 1);
  assert.equal(size.height, 35);
});

test("コマ遅延は再生間隔を使い下限を設ける", () => {
  assert.equal(gifFrameDelayMs(1400), 1400);
  assert.equal(gifFrameDelayMs(700), 700);
  assert.equal(gifFrameDelayMs(350), 350);
  assert.equal(gifFrameDelayMs(10), GIF_MIN_DELAY_MS);
  assert.equal(gifFrameDelayMs(0), 700);
  assert.equal(gifFrameDelayMs(Number.NaN), 700);
});
