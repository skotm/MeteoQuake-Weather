// 天気アイコン: Yr weather symbols（public/weather-icons/、出典は
// DATA_SOURCES.md と設定の利用規約・免責）。WMO天気コードを記号名へ対応付ける。
// 夜アイコンの月は暗背景で沈むため、グラデーション色のみ明るく調整済み。
export function weatherIconName(code, isDay = true) {
  const dn = (base) => `${base}_${isDay ? "day" : "night"}`;
  switch (code) {
    case 0: return dn("clearsky");
    case 1: return dn("fair");
    case 2: return dn("partlycloudy");
    case 3: return "cloudy";
    case 45: case 48: return "fog";
    case 51: case 53: return "lightrain";
    case 55: return "rain";
    case 56: case 57: return "lightsleet";
    case 61: return "lightrain";
    case 63: return "rain";
    case 65: return "heavyrain";
    case 66: return "lightsleet";
    case 67: return "heavysleet";
    case 71: case 77: return "lightsnow";
    case 73: return "snow";
    case 75: return "heavysnow";
    case 80: return dn("lightrainshowers");
    case 81: return dn("rainshowers");
    case 82: return dn("heavyrainshowers");
    case 85: return dn("lightsnowshowers");
    case 86: return dn("heavysnowshowers");
    case 95: return "rainandthunder";
    case 96: return "heavyrainandthunder";
    case 99: return "heavysleetandthunder";
    default: return "cloudy";
  }
}

