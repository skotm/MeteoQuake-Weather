import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAP_FOCUS_BASE_PADDING,
  computeFocusPadding,
  focusMapBounds,
  focusMapPoint,
} from "../src/ui/mapFocus.js";

const container = { left: 0, top: 0, right: 400, bottom: 800, width: 400, height: 800 };

test("隠す要素が無ければ基本の余白だけになる", () => {
  assert.deepEqual(computeFocusPadding(container, []), MAP_FOCUS_BASE_PADDING);
  assert.deepEqual(computeFocusPadding(container), MAP_FOCUS_BASE_PADDING);
});

test("下部シートの高さぶん bottom が増える", () => {
  // シート上端が y=480（高さ320相当）なら bottom = 800-480+16
  const sheet = { left: 12, top: 480, right: 388, bottom: 724 };
  const padding = computeFocusPadding(container, [sheet]);
  assert.equal(padding.bottom, 336);
  assert.equal(padding.top, MAP_FOCUS_BASE_PADDING.top);
  assert.equal(padding.left, MAP_FOCUS_BASE_PADDING.left);
  assert.equal(padding.right, MAP_FOCUS_BASE_PADDING.right);
});

test("シートが低い時は基本の余白を下回らない", () => {
  const sheet = { left: 12, top: 790, right: 388, bottom: 800 };
  assert.equal(computeFocusPadding(container, [sheet]).bottom, MAP_FOCUS_BASE_PADDING.bottom);
});

test("左に寄ったパネルは left が増える", () => {
  const panel = { left: 0, top: 100, right: 200, bottom: 700 };
  const padding = computeFocusPadding(container, [panel]);
  assert.equal(padding.left, 216);
  assert.equal(padding.bottom, MAP_FOCUS_BASE_PADDING.bottom);
});

test("地図と重ならない要素は無視する", () => {
  const outside = { left: 0, top: 900, right: 400, bottom: 1000 };
  assert.deepEqual(computeFocusPadding(container, [outside]), MAP_FOCUS_BASE_PADDING);
});

test("シートが画面の大半でも収める領域が残る", () => {
  const sheet = { left: 12, top: 40, right: 388, bottom: 724 };
  const padding = computeFocusPadding(container, [{ rect: sheet, edge: "bottom" }]);
  assert.ok(padding.top + padding.bottom <= container.height - 40);
  assert.ok(padding.bottom > container.height / 2);
});

function fakeMap({ maxZoom = 13 } = {}) {
  const calls = [];
  return {
    calls,
    getContainer: () => ({
      getBoundingClientRect: () => container,
      ownerDocument: {
        querySelectorAll: () => [{
          dataset: { mapOccluder: "bottom" },
          getBoundingClientRect: () => ({ left: 12, top: 480, right: 388, bottom: 724 }),
        }],
      },
    }),
    getMaxZoom: () => maxZoom,
    getZoom: () => 5,
    fitBounds: (bounds, options) => calls.push(["fitBounds", bounds, options]),
    flyTo: (options) => calls.push(["flyTo", options]),
  };
}

test("focusMapBounds は実測 padding と上限で fitBounds する", () => {
  const map = fakeMap();
  focusMapBounds(map, [[130, 30], [140, 40]], { maxZoom: 10.5, duration: 800 });
  const [kind, bounds, options] = map.calls[0];
  assert.equal(kind, "fitBounds");
  assert.deepEqual(bounds, [[130, 30], [140, 40]]);
  assert.equal(options.padding.bottom, 336);
  assert.equal(options.maxZoom, 10.5);
});

test("最大ズーム設定より深くは寄らない", () => {
  const map = fakeMap({ maxZoom: 9 });
  focusMapBounds(map, [[130, 30], [140, 40]], { maxZoom: 10.5 });
  assert.equal(map.calls[0][2].maxZoom, 9);
  focusMapPoint(map, [135, 35], { zoom: 12 });
  assert.equal(map.calls[1][1].zoom, 9);
  assert.equal(map.calls[1][1].padding.bottom, 336);
});

test("横画面の右下パネルは right 扱いで縦の領域を潰さない", () => {
  const landscape = { left: 0, top: 0, right: 844, bottom: 390, width: 844, height: 390 };
  const chip = { rect: { left: 10, top: 8, right: 834, bottom: 51 }, edge: "top" };
  // 辺未指定の右下パネル（幅300・高さ171）と時刻バー（下辺指定）
  const panel = { left: 534, top: 120, right: 834, bottom: 291 };
  const timeBar = { rect: { left: 450, top: 292, right: 834, bottom: 341 }, edge: "bottom" };
  const padding = computeFocusPadding(landscape, [chip, panel, timeBar]);
  assert.equal(padding.right, 844 - 534 + 16);
  assert.equal(padding.bottom, 390 - 292 + 16);
  assert.ok(landscape.height - padding.top - padding.bottom > 150);
});

test("縦画面の全幅パネルは bottom 扱いのまま", () => {
  const panel = { left: 12, top: 480, right: 388, bottom: 786 };
  const padding = computeFocusPadding(container, [panel]);
  assert.equal(padding.bottom, 800 - 480 + 16);
  assert.equal(padding.right, MAP_FOCUS_BASE_PADDING.right);
});
