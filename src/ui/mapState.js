// 地図タブの状態保存（レイヤー・要素・シート高さ・地図位置）。
// 保存値は壊れていても既定値に戻せるよう、読み書きの両方で正規化する。

export const MAP_LAYER_IDS = [
  "radar", "risk", "typhoon", "amedas", "himawari",
  "warning", "precip", "wdist", "global",
  "lightning", "snow", "model", "ecmwf", "suikei",
];

const ELEMENT_VALUES = {
  riskElement: ["land", "rain_mesh"],
  himawariType: ["infrared", "truecolor", "visible", "vapor", "cloudtop"],
  amedasElement: ["temp", "precipitation1h", "wind", "humidity", "snow", "sun1h"],
  precipMode: ["precip1h", "precip3h", "precip24h"],
  wdistMode: ["weather", "temperature"],
  snowMode: ["depth", "snow3h", "snow6h", "snow12h", "snow24h", "snow48h", "snow72h"],
  modelVar: ["isobar", "height500", "wind", "precip", "temp2m", "temp850",
    "cloud", "humidity", "cape"],
  modelId: ["ecmwf_ifs025", "ecmwf_aifs025_single", "gfs_seamless", "ncep_aigfs025",
    "jma_gsm", "jma_msm", "icon_seamless", "ukmo_seamless"],
  particleMode: ["off", "on"],
  particleDensity: ["standard", "medium", "dense", "max"],
  modelInterp: ["off", "on"],
  ecmwfVar: ["msl", "z500", "t850", "ws850", "genesis", "pm25"],
  ecmwfKind: ["hres", "mean", "spread"],
  ecmwfGenesisModel: ["ifs", "aifs"],
  suikeiMode: ["tempSst", "weather", "sunshine", "sstAnom"],
};

export const MAP_STATE_DEFAULTS = {
  layers: {
    radar: true, risk: false, typhoon: false, amedas: false, himawari: false,
    warning: false, precip: false, wdist: false, global: false,
    lightning: false, snow: false, model: false, ecmwf: false, suikei: false,
  },
  elements: {
    riskElement: "land",
    himawariType: "infrared",
    amedasElement: "temp",
    precipMode: "precip1h",
    wdistMode: "weather",
    snowMode: "depth",
    modelVar: "isobar",
    modelId: "ecmwf_ifs025",
    particleMode: "off",
    particleDensity: "medium",
    modelInterp: "off", // 面塗りの補間。既定は格子セル（補間なし）
    ecmwfVar: "msl",
    ecmwfKind: "hres",
    ecmwfGenesisModel: "ifs",
    suikeiMode: "tempSst",
  },
  playSpeed: 1,
  sheetHeight: null,
  view: null, // { longitude, latitude, zoom }
};

function finiteIn(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max
    ? value
    : null;
}

export function normalizeMapState(value) {
  const source = value && typeof value === "object" ? value : {};
  const layers = {};
  for (const id of MAP_LAYER_IDS) {
    layers[id] = typeof source.layers?.[id] === "boolean"
      ? source.layers[id]
      : MAP_STATE_DEFAULTS.layers[id];
  }
  // 全球レーダーを付けると国内レーダーは消す仕様なので、両方オンの
  // 保存値は全球側を優先して片方に寄せる。
  if (layers.global) layers.radar = false;
  // モデル場は開くたび約270回分の取得を伴うため、オン状態は復元せず
  // 明示タップを同意とみなす（モデル・要素の選択だけ保存する）。
  layers.model = false;
  // ECMWF公式図も時刻一覧の取得（約465KB）と遅いタイル生成を伴うため、
  // オン状態は復元しない（変数・種別の選択だけ保存する）。
  layers.ecmwf = false;

  const elements = {};
  for (const [key, allowed] of Object.entries(ELEMENT_VALUES)) {
    elements[key] = allowed.includes(source.elements?.[key])
      ? source.elements[key]
      : MAP_STATE_DEFAULTS.elements[key];
  }

  const playSpeed = [0.5, 1, 2].includes(source.playSpeed) ? source.playSpeed : 1;
  const sheetHeight = finiteIn(source.sheetHeight, 120, 4000);

  let view = null;
  const longitude = finiteIn(source.view?.longitude, -180, 180);
  const latitude = finiteIn(source.view?.latitude, -85, 85);
  const zoom = finiteIn(source.view?.zoom, 0, 22);
  if (longitude != null && latitude != null && zoom != null) {
    view = { longitude, latitude, zoom };
  }

  return { layers, elements, playSpeed, sheetHeight, view };
}
