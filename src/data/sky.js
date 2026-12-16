// 天気連動の空グラデーション。文字は白系で読める濃さに揃える。
// 朝焼け・夕焼けは日の出・日の入りの前後45分、晴れ・一部曇りのときだけ。

export const SUN_PHASE_WINDOW_MIN = 45;

// "YYYY-MM-DDTHH:MM" 形式の地点ローカル時刻を分換算する。
// タイムゾーン変換を挟まず、同じ形式同士の差だけを見る。
function toMinutes(time) {
  if (typeof time !== "string") return null;
  const match = time.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  if (!match) return null;
  const [, year, month, day, hour, minute] = match.map(Number);
  return Date.UTC(year, month - 1, day, hour, minute) / 60000;
}

// 現在時刻が日の出・日の入りの前後45分以内なら "sunrise" / "sunset" を返す。
export function sunPhase(currentTime, daily) {
  const now = toMinutes(currentTime);
  if (now == null || !Array.isArray(daily)) return null;
  let best = null;
  for (const day of daily) {
    for (const [phase, time] of [["sunrise", day?.sunrise], ["sunset", day?.sunset]]) {
      const at = toMinutes(time);
      if (at == null) continue;
      const diff = Math.abs(now - at);
      if (diff <= SUN_PHASE_WINDOW_MIN && (best == null || diff < best.diff)) {
        best = { phase, diff };
      }
    }
  }
  return best?.phase ?? null;
}

// 一日の帯の時刻ごとの空の色（単色）。白文字で4.5:1以上になる濃さに揃える。
export function bandSkyColor(code, isDay, phase = null) {
  if (phase && code != null && code <= 2) return phase === "sunrise" ? "#8a5a72" : "#6e3a5c";
  if (isDay === 0 || isDay === false) return "#142344";
  if (code == null || code <= 1) return "#2b66ad";
  if (code === 2) return "#3d6d9e";
  if (code === 3 || code === 45 || code === 48) return "#525f6a";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "#56748d";
  if (code >= 95) return "#343b49";
  return "#3d4f5c";
}

// 背景アニメーションの場面。降水・霧・雷を昼夜より優先し、
// 晴れ・一部曇りだけ太陽／月／朝夕を出し分ける。
// intensity は降水の強さ 0〜1（粒子数の目安）。
export function skyScene(code, isDay, phase = null) {
  const night = isDay === 0 || isDay === false;
  if (code == null) return { kind: "none", night, clouds: false, stars: false, intensity: 0 };
  if (phase && code <= 2) {
    return { kind: phase === "sunrise" ? "dawn" : "dusk", night, clouds: code === 2, stars: false, intensity: 0 };
  }
  if (code >= 95) return { kind: "thunder", night, clouds: true, stars: false, intensity: 0.85 };
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) {
    const intensity = code === 75 || code === 86 ? 1 : code === 73 ? 0.65 : 0.4;
    return { kind: "snow", night, clouds: true, stars: false, intensity };
  }
  if (code === 45 || code === 48) return { kind: "fog", night, clouds: false, stars: false, intensity: 0.6 };
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) {
    const intensity =
      code === 65 || code === 67 || code === 82 ? 1
      : code === 63 || code === 81 ? 0.7
      : code >= 51 && code <= 57 ? 0.35
      : 0.5;
    return { kind: "rain", night, clouds: true, stars: false, intensity };
  }
  if (code === 3) return { kind: "clouds", night, clouds: true, stars: false, intensity: 0 };
  if (night) return { kind: "moon", night, clouds: code === 2, stars: true, intensity: 0 };
  return { kind: "sun", night, clouds: code === 2, stars: false, intensity: 0 };
}

export function skyGradient(code, isDay, phase = null) {
  // 朝焼け・夕焼けは夜判定より優先する（日の出前・日の入り後は isDay=0 のため）。
  // 雨・雪・雷・曇りでは従来の空を優先し、晴れ・一部曇り（code 0〜2）だけ適用。
  if (phase && code != null && code <= 2) {
    if (phase === "sunrise") {
      return "linear-gradient(180deg, #33406e 0%, #8a5a72 55%, #a85a3c 100%)";
    }
    return "linear-gradient(180deg, #2e2a52 0%, #6e3a5c 55%, #9c4a34 100%)";
  }
  if (isDay === 0 || isDay === false) return "linear-gradient(180deg, #0a0f24 0%, #142344 55%, #22345a 100%)";
  if (code == null) return "linear-gradient(180deg, #214f82 0%, #386fa8 60%, #43739e 100%)";
  if (code <= 1) return "linear-gradient(180deg, #1a4a8a 0%, #2b66ad 55%, #3d74ab 100%)";
  if (code === 2) return "linear-gradient(180deg, #274f7d 0%, #3d6d9e 60%, #4c789e 100%)";
  if (code === 3 || code === 45 || code === 48) return "linear-gradient(180deg, #3d4a55 0%, #525f6a 60%, #5f6d78 100%)";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "linear-gradient(180deg, #405c73 0%, #56748d 60%, #58738a 100%)";
  if (code >= 95) return "linear-gradient(180deg, #1e222c 0%, #343b49 60%, #454e5e 100%)";
  return "linear-gradient(180deg, #26343f 0%, #3d4f5c 60%, #4c606c 100%)";
}
