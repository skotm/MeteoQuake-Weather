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
    load: () => read("mqw.seaColor", null, (v) => v === null || (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v))),
    save: (v) => write("mqw.seaColor", v),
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
  panelOpacity: {
    load: () => read("mqw.panelOpacity", 0.82, (v) => typeof v === "number" && v >= 0.4 && v <= 1),
    save: (v) => write("mqw.panelOpacity", v),
  },
};
