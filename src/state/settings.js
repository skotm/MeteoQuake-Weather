import { MAP_MAX_ZOOM_DEFAULT, isMapColor, normalizeMapMaxZoom } from "../ui/mapDisplay.js";
import { normalizeMapState } from "../ui/mapState.js";

// 設定保存の共通パターン。キーごとに読み書き関数を持ち、壊れた値は既定値に戻す。
function read(key, fallback, validate) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const value = JSON.parse(raw);
    return validate(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // 保存できなくてもアプリは動かす
  }
}

export const settings = {
  locale: {
    load: () => read("mqw.locale", null, (v) => v === "ja" || v === "en"),
    save: (v) => write("mqw.locale", v),
  },
  accent: {
    load: () => read("mqw.accent", "#3b82f6", (v) => typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)),
    save: (v) => write("mqw.accent", v),
  },
  glassBlur: {
    load: () => read("mqw.glassBlur", true, (v) => typeof v === "boolean"),
    save: (v) => write("mqw.glassBlur", v),
  },
  seaColor: {
    load: () => read("mqw.seaColor", null, (v) => v === null || isMapColor(v)),
    save: (v) => write("mqw.seaColor", v),
  },
  landColor: {
    load: () => read("mqw.landColor", null, (v) => v === null || isMapColor(v)),
    save: (v) => write("mqw.landColor", v),
  },
  boundaryColor: {
    load: () => read("mqw.boundaryColor", null, (v) => v === null || isMapColor(v)),
    save: (v) => write("mqw.boundaryColor", v),
  },
  mapMaxZoom: {
    load: () => normalizeMapMaxZoom(read("mqw.mapMaxZoom", MAP_MAX_ZOOM_DEFAULT, (v) => typeof v === "number")),
    save: (v) => write("mqw.mapMaxZoom", normalizeMapMaxZoom(v)),
  },
  tempUnit: {
    load: () => read("mqw.tempUnit", "c", (v) => v === "c" || v === "f"),
    save: (v) => write("mqw.tempUnit", v),
  },
  windUnit: {
    load: () => read("mqw.windUnit", "ms", (v) => ["ms", "kmh", "mph"].includes(v)),
    save: (v) => write("mqw.windUnit", v),
  },
  tabOrder: {
    load: () => read("mqw.tabOrder", null, (v) =>
      Array.isArray(v) && v.length === 4 &&
      ["home", "models", "map", "settings"].every((id) => v.includes(id))),
    save: (v) => write("mqw.tabOrder", v),
  },
  rainColorScheme: {
    load: () => read("mqw.rainColorScheme", "standard", (v) => v === "standard" || v === "vivid"),
    save: (v) => write("mqw.rainColorScheme", v),
  },
  skyAnimation: {
    load: () => read("mqw.skyAnimation", true, (v) => typeof v === "boolean"),
    save: (v) => write("mqw.skyAnimation", v),
  },
  mapLabels: {
    load: () => read("mqw.mapLabels", true, (v) => typeof v === "boolean"),
    save: (v) => write("mqw.mapLabels", v),
  },
  // 潮位・全国の記録はホームから外し、設定でオンにしたときだけ出す（既定オフ）。
  homeTide: {
    load: () => read("mqw.homeTide", false, (v) => typeof v === "boolean"),
    save: (v) => write("mqw.homeTide", v),
  },
  homeRecords: {
    load: () => read("mqw.homeRecords", false, (v) => typeof v === "boolean"),
    save: (v) => write("mqw.homeRecords", v),
  },
  mapState: {
    load: () => normalizeMapState(read("mqw.mapState", null, (v) => v != null && typeof v === "object")),
    save: (v) => write("mqw.mapState", normalizeMapState(v)),
  },
  panelOpacity: {
    load: () => read("mqw.panelOpacity", 0.82, (v) => typeof v === "number" && v >= 0.4 && v <= 1),
    save: (v) => write("mqw.panelOpacity", v),
  },
};
