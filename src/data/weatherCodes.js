// WMO weather code → 表示文言。Open-Meteo の weather_code に対応。
const CODES = {
  0: ["快晴", "Clear"],
  1: ["晴れ", "Mainly clear"],
  2: ["一部曇り", "Partly cloudy"],
  3: ["曇り", "Overcast"],
  45: ["霧", "Fog"],
  48: ["霧氷を伴う霧", "Rime fog"],
  51: ["弱い霧雨", "Light drizzle"],
  53: ["霧雨", "Drizzle"],
  55: ["強い霧雨", "Dense drizzle"],
  56: ["着氷性の霧雨", "Freezing drizzle"],
  57: ["強い着氷性の霧雨", "Dense freezing drizzle"],
  61: ["弱い雨", "Light rain"],
  63: ["雨", "Rain"],
  65: ["強い雨", "Heavy rain"],
  66: ["着氷性の雨", "Freezing rain"],
  67: ["強い着氷性の雨", "Heavy freezing rain"],
  71: ["弱い雪", "Light snow"],
  73: ["雪", "Snow"],
  75: ["強い雪", "Heavy snow"],
  77: ["雪あられ", "Snow grains"],
  80: ["弱いにわか雨", "Light showers"],
  81: ["にわか雨", "Showers"],
  82: ["激しいにわか雨", "Violent showers"],
  85: ["にわか雪", "Snow showers"],
  86: ["強いにわか雪", "Heavy snow showers"],
  95: ["雷雨", "Thunderstorm"],
  96: ["雹を伴う雷雨", "Thunderstorm with hail"],
  99: ["強い雹を伴う雷雨", "Thunderstorm with heavy hail"],
};

export function weatherCodeLabel(code, locale) {
  const entry = CODES[code];
  if (!entry) return locale === "ja" ? "不明" : "Unknown";
  return locale === "ja" ? entry[0] : entry[1];
}
