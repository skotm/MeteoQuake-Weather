// 生活翻訳系の端末内計算。外部送信なし・AI不使用。

// 乾燥指数: 気温・湿度・風・日射の代わりに天気コードから 0〜100 で見積もる独自目安。
export function dryingIndex({ temperature, humidity, windSpeed, weatherCode, isDay }) {
  if (temperature == null || humidity == null) return null;
  let score = 50;
  score += (temperature - 15) * 1.6;
  score += (60 - humidity) * 0.7;
  score += Math.min(windSpeed ?? 0, 8) * 2.2;
  if (weatherCode != null && weatherCode >= 51) score -= 45;
  else if (weatherCode === 3) score -= 8;
  else if (weatherCode != null && weatherCode <= 1) score += 10;
  if (!isDay) score -= 18;
  return Math.max(0, Math.min(100, Math.round(score)));
}

export function dryingLabel(score, locale) {
  if (score == null) return "—";
  const ja = score >= 75 ? "よく乾く" : score >= 55 ? "乾く" : score >= 35 ? "やや乾きにくい" : "乾きにくい";
  const en = score >= 75 ? "Dries well" : score >= 55 ? "Dries" : score >= 35 ? "Slow to dry" : "Hard to dry";
  return locale === "ja" ? ja : en;
}

// 月相: 既知の新月（2000-01-06 18:14 UTC）からの経過日数を朔望月で割る簡易計算。
const SYNODIC = 29.530588853;
const KNOWN_NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
const MOON_NAMES_JA = [
  "新月", "二日月", "三日月", "夕月", "五日月", "六日月", "七日月", "上弦の月",
  "九日月", "十日夜の月", "十一日月", "十二日月", "十三夜月", "小望月", "満月",
  "十六夜", "立待月", "居待月", "寝待月", "更待月", "二十一日月", "下弦の月",
  "二十三夜月", "二十四日月", "有明月", "二十六夜", "二十七日月", "二十八日月", "晦日月",
];

export function moonPhase(date = new Date()) {
  const age = (((date.getTime() - KNOWN_NEW_MOON) / 86400000) % SYNODIC + SYNODIC) % SYNODIC;
  const illumination = (1 - Math.cos((2 * Math.PI * age) / SYNODIC)) / 2;
  const nameJa = MOON_NAMES_JA[Math.min(28, Math.floor(age))];
  return { age, illumination, nameJa };
}

// 雨カウントダウン: 時間別予報から「降り始め／止む」までの目安を出す。
export function rainCountdown(hourly, currentPrecipitation) {
  const rainingNow = (currentPrecipitation ?? 0) > 0;
  const isRainHour = (hour) =>
    (hour.precipitation ?? 0) >= 0.1 || (hour.precipitationProbability ?? 0) >= 60;
  for (let i = 0; i < hourly.length; i += 1) {
    if (rainingNow && !isRainHour(hourly[i])) {
      return { kind: "stops", hours: i, time: hourly[i].time };
    }
    if (!rainingNow && isRainHour(hourly[i])) {
      return { kind: "starts", hours: i, time: hourly[i].time };
    }
  }
  return { kind: rainingNow ? "continues" : "none", hours: null, time: null };
}

// 服装・持ち物サジェスト（ルールベース）。
export function clothingAdvice({ apparentTemperature, weatherCode, precipitationProbability, windSpeed, uvIndex }, locale) {
  const ja = locale === "ja";
  const items = [];
  const temp = apparentTemperature;
  if (temp != null) {
    if (temp < 0) items.push(ja ? "厚手のコート・マフラー・手袋" : "Heavy coat, scarf and gloves");
    else if (temp < 7) items.push(ja ? "冬物コート" : "Winter coat");
    else if (temp < 13) items.push(ja ? "ジャケットや厚手の上着" : "Jacket or warm layer");
    else if (temp < 19) items.push(ja ? "長袖＋薄手の羽織り" : "Long sleeves with a light layer");
    else if (temp < 26) items.push(ja ? "半袖で快適" : "Short sleeves");
    else items.push(ja ? "涼しい服装と水分補給" : "Light clothing and hydration");
  }
  const rainy = (weatherCode != null && weatherCode >= 51) || (precipitationProbability ?? 0) >= 50;
  if (rainy) items.push(ja ? "傘を忘れずに" : "Take an umbrella");
  else if ((precipitationProbability ?? 0) >= 30) items.push(ja ? "折りたたみ傘があると安心" : "A folding umbrella, just in case");
  if ((windSpeed ?? 0) >= 8) items.push(ja ? "風が強いので帽子に注意" : "Windy — mind your hat");
  if ((uvIndex ?? 0) >= 6) items.push(ja ? "日焼け止めを" : "Use sunscreen");
  return items;
}
