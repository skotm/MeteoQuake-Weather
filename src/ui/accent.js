// シード色からアクセント配色を作る簡易ハーモナイザー。
// OkLCH で明度・彩度を固定し、色相だけシードから取ることで
// どの色を選んでも破綻しない組み合わせにする。
export const ACCENT_PRESETS = [
  "#3b82f6", "#0ea5e9", "#14b8a6", "#22c55e",
  "#eab308", "#f97316", "#ef4444", "#ec4899", "#8b5cf6",
];

function hexToHue(hex) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? "");
  if (!m) return 250;
  const [r, g, b] = m.slice(1).map((v) => parseInt(v, 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max === min) return 250;
  const d = max - min;
  let h;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return Math.round(((h * 60) + 360) % 360);
}

export function accentPalette(seedHex, mode) {
  const hue = hexToHue(seedHex);
  const dark = mode !== "light";
  return {
    accent: `oklch(${dark ? 0.72 : 0.55} 0.14 ${hue})`,
    accentSoft: `oklch(${dark ? 0.72 : 0.55} 0.14 ${hue} / 0.16)`,
    accentText: `oklch(${dark ? 0.82 : 0.45} 0.12 ${hue})`,
  };
}
