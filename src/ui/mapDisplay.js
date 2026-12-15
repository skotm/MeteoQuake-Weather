// 白地図の基本配色と拡大上限。色の上書きはテーマ共通で1つだけ持ち、
// 未設定（null）の項目は表示中のテーマの既定色を使う。
export const MAP_COLOR_DEFAULTS = {
  light: {
    sea: "#e8edf1",
    land: "#ffffff",
    boundary: "#93a5b3",
    worldBoundary: "#a7b4bf",
  },
  dark: {
    sea: "#10141a",
    land: "#1d232a",
    boundary: "#ffffff",
    worldBoundary: "#ffffff",
  },
};

export function isMapColor(value) {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);
}

// overrides: { seaColor, landColor, boundaryColor }（各 null 可）。
// 境界線の上書きは都道府県境と国境の両方に適用する。未設定時は
// 両者で濃さの違う既定色をそのまま使う。
export function resolveMapColors(mode, overrides = {}) {
  const defaults = MAP_COLOR_DEFAULTS[mode] ?? MAP_COLOR_DEFAULTS.light;
  const boundary = isMapColor(overrides.boundaryColor) ? overrides.boundaryColor : null;
  return {
    sea: isMapColor(overrides.seaColor) ? overrides.seaColor : defaults.sea,
    land: isMapColor(overrides.landColor) ? overrides.landColor : defaults.land,
    boundary: boundary ?? defaults.boundary,
    worldBoundary: boundary ?? defaults.worldBoundary,
  };
}

// 拡大上限の選択肢。白地図には道路・地名が無いため、寄りすぎても
// 情報は増えない。既定は警報区域への移動（最大10.5）を妨げない値。
export const MAP_MAX_ZOOM_OPTIONS = [9, 11, 13, 15, 18];
export const MAP_MAX_ZOOM_DEFAULT = 15;

export function normalizeMapMaxZoom(value) {
  return MAP_MAX_ZOOM_OPTIONS.includes(value) ? value : MAP_MAX_ZOOM_DEFAULT;
}
