import { weatherIconName } from "./weatherIconName.js";

export { weatherIconName };

export function WeatherIcon({ code, isDay = true, size = 34, alt = "" }) {
  const name = weatherIconName(code, isDay);
  return (
    <img
      src={`${import.meta.env.BASE_URL}weather-icons/${name}.svg`}
      alt={alt}
      width={size}
      height={size}
      style={{ display: "inline-block", flexShrink: 0, transform: "scale(1.12)" }}
    />
  );
}
