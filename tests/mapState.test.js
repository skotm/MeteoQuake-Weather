import { test } from "node:test";
import assert from "node:assert/strict";
import { MAP_STATE_DEFAULTS, normalizeMapState } from "../src/ui/mapState.js";

test("壊れた保存値は既定値に戻る", () => {
  assert.deepEqual(normalizeMapState(null), MAP_STATE_DEFAULTS);
  assert.deepEqual(normalizeMapState("x"), MAP_STATE_DEFAULTS);
  const state = normalizeMapState({
    layers: { radar: "yes", warning: true },
    elements: { riskElement: "flood", amedasElement: "wind" },
    playSpeed: 3,
    sheetHeight: 10,
    view: { longitude: 999, latitude: 35, zoom: 8 },
  });
  assert.equal(state.layers.radar, true); // 既定
  assert.equal(state.layers.warning, true);
  assert.equal(state.elements.riskElement, "land");
  assert.equal(state.elements.amedasElement, "wind");
  assert.equal(state.playSpeed, 1);
  assert.equal(state.sheetHeight, null);
  assert.equal(state.view, null);
});

test("全球と国内レーダーが両方オンなら全球を優先する", () => {
  const state = normalizeMapState({ layers: { radar: true, global: true } });
  assert.equal(state.layers.global, true);
  assert.equal(state.layers.radar, false);
});

test("正しい保存値はそのまま残る", () => {
  const state = normalizeMapState({
    layers: { radar: false, amedas: true },
    elements: { precipMode: "precip24h" },
    playSpeed: 0.5,
    sheetHeight: 300,
    view: { longitude: 139.7, latitude: 35.7, zoom: 9.5 },
  });
  assert.equal(state.layers.radar, false);
  assert.equal(state.layers.amedas, true);
  assert.equal(state.elements.precipMode, "precip24h");
  assert.equal(state.playSpeed, 0.5);
  assert.equal(state.sheetHeight, 300);
  assert.deepEqual(state.view, { longitude: 139.7, latitude: 35.7, zoom: 9.5 });
});

test("モデル場の新変数と粒子密度を保存・復元する", () => {
  const state = normalizeMapState({
    elements: { modelVar: "cape", particleDensity: "dense" },
  });
  assert.equal(state.elements.modelVar, "cape");
  assert.equal(state.elements.particleDensity, "dense");
  const broken = normalizeMapState({ elements: { particleDensity: "huge" } });
  assert.equal(broken.elements.particleDensity, "medium");
});

test("面塗りの補間選択を保存・復元し既定はオフ", () => {
  assert.equal(MAP_STATE_DEFAULTS.elements.modelInterp, "off");
  const state = normalizeMapState({ elements: { modelInterp: "on" } });
  assert.equal(state.elements.modelInterp, "on");
  const broken = normalizeMapState({ elements: { modelInterp: "yes" } });
  assert.equal(broken.elements.modelInterp, "off");
});

test("ECMWF公式図は選択だけ保存し、オン状態は復元しない", () => {
  const state = normalizeMapState({
    layers: { ecmwf: true },
    elements: { ecmwfVar: "genesis", ecmwfKind: "spread", ecmwfGenesisModel: "aifs" },
  });
  assert.equal(state.layers.ecmwf, false);
  assert.equal(state.elements.ecmwfVar, "genesis");
  assert.equal(state.elements.ecmwfKind, "spread");
  assert.equal(state.elements.ecmwfGenesisModel, "aifs");
  const broken = normalizeMapState({
    elements: { ecmwfVar: "rain", ecmwfKind: "median", ecmwfGenesisModel: "gfs" },
  });
  assert.equal(broken.elements.ecmwfVar, "msl");
  assert.equal(broken.elements.ecmwfKind, "hres");
  assert.equal(broken.elements.ecmwfGenesisModel, "ifs");
});
