import { useEffect, useRef } from "react";

// ホーム背景の天気アニメーション。canvas 1枚だけを使い、粒子数は控えめに、
// 描画は20〜30fpsに間引く。タブ非表示中は止め、prefers-reduced-motion
// では静止した1枚だけを描く。他タブ表示中はホーム自体が外れるので止まる。
// 濃さは白文字の可読性を落とさない範囲に抑える。

const MAX_PIXELS = 2_600_000;

function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function seedOf(text) {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash;
}

// 柔らかい雲のスプライトを1枚だけ作って使い回す（ぼかしフィルタは使わない）。
function makeCloudSprite(color) {
  const canvas = document.createElement("canvas");
  canvas.width = 360;
  canvas.height = 180;
  const ctx = canvas.getContext("2d");
  const puffs = [
    [110, 112, 78], [170, 88, 92], [238, 104, 80], [292, 122, 58], [66, 126, 52],
  ];
  for (const [x, y, radius] of puffs) {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }
  return canvas;
}

function makeFogSprite() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d");
  ctx.save();
  ctx.translate(256, 64);
  ctx.scale(1, 0.25);
  const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 256);
  gradient.addColorStop(0, "rgba(255,255,255,0.85)");
  gradient.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(-256, -256, 512, 512);
  ctx.restore();
  return canvas;
}

function buildParticles(scene, width) {
  const rand = rng(seedOf(`${scene.kind}:${scene.night}:${scene.clouds}`));
  const areaScale = Math.min(1.5, Math.max(0.75, width / 420));
  const parts = { drops: [], flakes: [], stars: [], clouds: [], fog: [] };
  if (scene.kind === "rain" || scene.kind === "thunder") {
    const count = Math.min(130, Math.round((45 + scene.intensity * 70) * areaScale));
    for (let i = 0; i < count; i += 1) {
      parts.drops.push({
        x: rand(), y: rand(), speed: 0.75 + rand() * 0.55,
        length: 11 + rand() * 11, alpha: 0.16 + rand() * 0.26,
      });
    }
  }
  if (scene.kind === "snow") {
    const count = Math.min(100, Math.round((40 + scene.intensity * 50) * areaScale));
    for (let i = 0; i < count; i += 1) {
      parts.flakes.push({
        x: rand(), y: rand(), speed: 0.03 + rand() * 0.045,
        radius: 1 + rand() * 1.7, alpha: 0.4 + rand() * 0.45, phase: rand() * Math.PI * 2,
      });
    }
  }
  if (scene.stars) {
    const count = Math.min(90, Math.round(70 * areaScale));
    for (let i = 0; i < count; i += 1) {
      parts.stars.push({
        x: rand(), y: rand() * 0.55, radius: 0.6 + rand() * 1.1,
        alpha: 0.35 + rand() * 0.55, phase: rand() * Math.PI * 2,
      });
    }
  }
  if (scene.clouds || scene.kind === "clouds") {
    const count = scene.kind === "clouds" ? 6 : scene.kind === "sun" || scene.kind === "moon" ? 3 : 4;
    for (let i = 0; i < count; i += 1) {
      parts.clouds.push({
        x: rand(), y: 0.1 + rand() * 0.34, width: 240 + rand() * 220,
        speed: 4 + rand() * 5, alpha: 0.5 + rand() * 0.5,
      });
    }
  }
  if (scene.kind === "fog") {
    for (let i = 0; i < 4; i += 1) {
      parts.fog.push({
        x: rand(), y: 0.22 + i * 0.19 + rand() * 0.06,
        width: 1.1 + rand() * 0.7, speed: 3 + rand() * 4, alpha: 0.24 + rand() * 0.12,
      });
    }
  }
  return parts;
}

function drawGlow(ctx, x, y, radius, color, alpha) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color.replace("A", String(alpha)));
  gradient.addColorStop(1, color.replace("A", "0"));
  ctx.fillStyle = gradient;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function drawScene(ctx, width, height, scene, parts, sprites, time, dt, flash) {
  ctx.clearRect(0, 0, width, height);
  const cloudAlpha = scene.night ? 0.2 : 0.32;

  if (scene.kind === "sun" || scene.kind === "dawn" || scene.kind === "dusk") {
    const low = scene.kind !== "sun";
    const x = width * 0.8;
    const y = height * (low ? 0.3 : 0.24);
    const pulse = 1 + Math.sin(time / 6) * 0.04;
    const glowRadius = Math.min(280, Math.min(width, height) * 0.62) * pulse;
    const warm = low ? "rgba(255,176,102,A)" : "rgba(255,226,160,A)";
    drawGlow(ctx, x, y, glowRadius, warm, low ? 0.5 : 0.42);
    const discRadius = low ? 36 : 32;
    const disc = ctx.createRadialGradient(x, y, 0, x, y, discRadius);
    const discColor = low ? "255,196,130" : "255,240,200";
    disc.addColorStop(0, `rgba(${discColor},0.95)`);
    disc.addColorStop(0.62, `rgba(${discColor},0.75)`);
    disc.addColorStop(1, `rgba(${discColor},0)`);
    ctx.fillStyle = disc;
    ctx.fillRect(x - discRadius, y - discRadius, discRadius * 2, discRadius * 2);
  }

  if (scene.kind === "moon") {
    const x = width * 0.8;
    const y = height * 0.22;
    drawGlow(ctx, x, y, 120, "rgba(210,224,255,A)", 0.28);
    ctx.beginPath();
    ctx.arc(x, y, 21, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(240,244,255,0.92)";
    ctx.fill();
    // 夜空色の影を重ねて三日月に（消すと光も切れて黒い円に見える）。
    ctx.beginPath();
    ctx.arc(x + 9, y - 5, 18, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(16,28,58,0.94)";
    ctx.fill();
  }

  for (const star of parts.stars) {
    const twinkle = 0.65 + Math.sin(time * 0.9 + star.phase) * 0.35;
    ctx.beginPath();
    ctx.arc(star.x * width, star.y * height, star.radius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${(star.alpha * twinkle).toFixed(3)})`;
    ctx.fill();
  }

  for (const cloud of parts.clouds) {
    cloud.x += (cloud.speed * dt) / width;
    if (cloud.x - cloud.width / width > 1) cloud.x = -cloud.width / width;
    const w = cloud.width;
    ctx.globalAlpha = cloudAlpha * cloud.alpha;
    ctx.drawImage(sprites.cloud, cloud.x * width - w / 2, cloud.y * height - w / 4, w, w / 2);
  }
  ctx.globalAlpha = 1;

  for (const band of parts.fog) {
    band.x += (band.speed * dt) / width;
    if (band.x - band.width / 2 > 1) band.x = -band.width / 2;
    const w = band.width * width;
    ctx.globalAlpha = band.alpha;
    ctx.drawImage(sprites.fog, band.x * width - w / 2, band.y * height - 48, w, 96);
  }
  ctx.globalAlpha = 1;

  if (parts.drops.length) {
    ctx.lineWidth = 1;
    ctx.lineCap = "round";
    for (const drop of parts.drops) {
      drop.y += drop.speed * dt;
      drop.x -= drop.speed * dt * 0.12;
      if (drop.y > 1.02) { drop.y = -0.02; drop.x = Math.random(); }
      if (drop.x < -0.02) drop.x += 1.04;
      const x = drop.x * width;
      const y = drop.y * height;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - drop.length * 0.12, y + drop.length);
      ctx.strokeStyle = `rgba(220,235,255,${drop.alpha.toFixed(3)})`;
      ctx.stroke();
    }
  }

  for (const flake of parts.flakes) {
    flake.y += flake.speed * dt;
    if (flake.y > 1.02) { flake.y = -0.02; flake.x = Math.random(); }
    const x = flake.x * width + Math.sin(time * 0.7 + flake.phase) * 9;
    ctx.beginPath();
    ctx.arc(x, flake.y * height, flake.radius, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(255,255,255,${flake.alpha.toFixed(3)})`;
    ctx.fill();
  }

  if (flash > 0) {
    ctx.fillStyle = `rgba(235,240,255,${flash.toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }
}

export function SkyCanvas({ scene }) {
  const canvasRef = useRef(null);
  const sceneKey = `${scene.kind}:${scene.night}:${scene.clouds}:${scene.intensity}`;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || scene.kind === "none") return undefined;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;

    const cloudColor = scene.night
      ? "rgba(190,205,230,0.8)"
      : scene.kind === "dawn" || scene.kind === "dusk"
        ? "rgba(255,214,190,0.8)"
        : "rgba(255,255,255,0.85)";
    const sprites = { cloud: makeCloudSprite(cloudColor), fog: makeFogSprite() };
    let parts = buildParticles(scene, canvas.clientWidth || 390);
    let width = 0;
    let height = 0;

    const resize = () => {
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      if (!width || !height) return;
      const dpr = Math.max(0.75, Math.min(1.5, window.devicePixelRatio || 1,
        Math.sqrt(MAX_PIXELS / (width * height))));
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      parts = buildParticles(scene, width);
    };
    resize();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0;
    let lastDraw = 0;
    let activeTime = 0;
    let nextFlash = 3.5 + Math.random() * 4;
    let flashStart = -1;
    const frameMs = scene.kind === "rain" || scene.kind === "thunder" || scene.kind === "snow"
      ? 1000 / 30
      : 1000 / 20;

    const flashAlpha = () => {
      if (scene.kind !== "thunder" || flashStart < 0) return 0;
      const elapsed = activeTime - flashStart;
      if (elapsed > 0.45) return 0;
      // 二段の閃光。最大でも0.16までで、間隔は4秒以上空ける。
      const first = Math.exp(-elapsed * 18);
      const second = elapsed > 0.14 ? Math.exp(-(elapsed - 0.14) * 14) * 0.7 : 0;
      return Math.min(0.16, (first + second) * 0.16);
    };

    const draw = (dt) => {
      if (!width || !height) return;
      drawScene(ctx, width, height, scene, parts, sprites, activeTime, dt, flashAlpha());
    };

    const loop = (now) => {
      raf = requestAnimationFrame(loop);
      if (document.visibilityState === "hidden") { lastDraw = now; return; }
      if (now - lastDraw < frameMs) return;
      const dt = Math.min(0.1, (now - lastDraw) / 1000 || frameMs / 1000);
      lastDraw = now;
      activeTime += dt;
      if (scene.kind === "thunder" && activeTime >= nextFlash) {
        flashStart = activeTime;
        nextFlash = activeTime + 4 + Math.random() * 5;
      }
      draw(dt);
    };

    const start = () => {
      cancelAnimationFrame(raf);
      if (reduced.matches) {
        activeTime = 12;
        draw(0);
        return;
      }
      lastDraw = performance.now();
      raf = requestAnimationFrame(loop);
    };
    const onVisibility = () => {
      if (document.visibilityState === "hidden") cancelAnimationFrame(raf);
      else start();
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    reduced.addEventListener?.("change", start);
    return () => {
      cancelAnimationFrame(raf);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      reduced.removeEventListener?.("change", start);
    };
    // sceneKey が場面の同一性を表す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneKey]);

  if (scene.kind === "none") return null;
  return <canvas ref={canvasRef} className="home-sky-canvas" aria-hidden="true" />;
}
