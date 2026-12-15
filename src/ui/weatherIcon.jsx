// 天気アイコン: 基本部品（晴・曇・雨・雪・霧・雷雨など）と「のち」矢印の
// 部品SVG（public/weather-icons/、CC0）を、天気コードごとの指定
// （b=ベース、m=修飾子 tr=のち/st=時々/te=一時、t=対象）に従って
// CSS絶対配置で重ねて合成する。260x145キャンバス基準の配置を%化。
const LAYOUT = {
  single: { left: (57 / 260) * 100, top: 0, width: (145 / 260) * 100, height: 100 },
  trTarget: { left: (115 / 260) * 100, top: 0, width: (145 / 260) * 100, height: 100 },
  trBase: { left: 0, top: 0, width: (145 / 260) * 100, height: 100 },
  trArrow: { left: (57 / 260) * 100, top: 0, width: (145 / 260) * 100, height: 100 },
  cornerTarget: { left: (124 / 260) * 100, top: (18 / 145) * 100, width: (109 / 260) * 100, height: (109 / 145) * 100 },
  cornerBase: { left: (27 / 260) * 100, top: 0, width: (145 / 260) * 100, height: 100 },
};

// WMO天気コード（Open-Meteo weather_code）→ 部品指定。夜は晴れ系を夜アイコンに。
export function weatherIconSpec(code, isDay = true) {
  const sun = isDay ? "sun" : "fair_night";
  switch (code) {
    case 0: return { b: sun };
    case 1: return { b: sun, m: "st", t: "cloud" };
    case 2: return { b: "cloud", m: "st", t: sun };
    case 3: return { b: "cloud" };
    case 45: case 48: return { b: "mist" };
    case 51: case 53: case 55: case 56: case 57: return { b: "cloud", m: "te", t: "rain" };
    case 61: case 80: return { b: "rain" };
    case 63: case 81: return { b: "rain" };
    case 65: case 82: return { b: "rain_heavy" };
    case 66: case 67: return { b: "rain_and_snow" };
    case 71: case 73: case 85: return { b: "snow" };
    case 75: case 86: return { b: "snow_heavy" };
    case 77: return { b: "snow" };
    case 95: return { b: "rain_thunder" };
    case 96: case 99: return { b: "rain_thunder" };
    default: return { b: "cloud" };
  }
}

function Layer({ name, layout }) {
  if (!name) return null;
  return (
    <img
      src={`${import.meta.env.BASE_URL}weather-icons/${name}.svg`}
      alt=""
      style={{
        position: "absolute",
        left: `${layout.left}%`, top: `${layout.top}%`,
        width: `${layout.width}%`, height: `${layout.height}%`,
        objectFit: "contain",
      }}
    />
  );
}

export function WeatherIcon({ code, isDay = true, size = 34, alt = "" }) {
  const spec = weatherIconSpec(code, isDay);
  const width = Math.round(size * (260 / 145));
  let content;
  if (spec.t) {
    const isTr = spec.m === "tr";
    content = (
      <>
        <Layer name={spec.t} layout={isTr ? LAYOUT.trTarget : LAYOUT.cornerTarget} />
        <Layer name={spec.b} layout={isTr ? LAYOUT.trBase : LAYOUT.cornerBase} />
        {isTr && <Layer name="tr" layout={LAYOUT.trArrow} />}
      </>
    );
  } else {
    content = <Layer name={spec.b} layout={LAYOUT.single} />;
  }
  return (
    <span role="img" aria-label={alt} style={{ position: "relative", display: "inline-block", width, height: size, flexShrink: 0 }}>
      {content}
    </span>
  );
}
