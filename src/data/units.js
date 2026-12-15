// 単位換算（表示のみ。内部値は ℃ / m/s のまま）。
export function convertTemp(celsius, unit) {
  if (celsius == null || !Number.isFinite(celsius)) return null;
  return unit === "f" ? celsius * 9 / 5 + 32 : celsius;
}
export function tempUnitLabel(unit) { return unit === "f" ? "°F" : "°C"; }
export function convertWind(ms, unit) {
  if (ms == null || !Number.isFinite(ms)) return null;
  if (unit === "kmh") return ms * 3.6;
  if (unit === "mph") return ms * 2.236936;
  return ms;
}
export function windUnitLabel(unit) {
  return unit === "kmh" ? "km/h" : unit === "mph" ? "mph" : "m/s";
}
