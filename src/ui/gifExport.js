// 雨雲レーダーのGIF書き出し用ヘルパー。
// gifenc 本体は書き出し時だけ動的importする（初期バンドルを増やさない）。
// サイズ・遅延の計算は純粋関数にしてテスト可能にする。

export const GIF_MAX_WIDTH = 720;
// GIFの遅延は1/100秒単位で、短すぎるとブラウザ側で丸められる。
// 再生速度が速くてもこの下限より短くしない。
export const GIF_MIN_DELAY_MS = 100;
const GIF_DEFAULT_DELAY_MS = 700;

// 出力サイズ。地図部分は最大幅まで縮小し（拡大はしない）、
// フッター（凡例・時刻・出典）は出力解像度で読める高さを固定で足す。
export function gifOutputSize(sourceWidth, sourceHeight, legendLineCount = 0, maxWidth = GIF_MAX_WIDTH) {
  const width0 = Math.max(1, Math.round(sourceWidth) || 1);
  const height0 = Math.max(1, Math.round(sourceHeight) || 1);
  const cap = Math.max(1, Math.round(maxWidth) || GIF_MAX_WIDTH);
  const scale = Math.min(1, cap / width0);
  const width = Math.max(1, Math.round(width0 * scale));
  const mapHeight = Math.max(1, Math.round(height0 * scale));
  const lines = Math.max(0, Math.round(legendLineCount) || 0);
  const footerHeight = 34 + lines * 20;
  return { width, mapHeight, footerHeight, height: mapHeight + footerHeight, scale };
}

// 1コマの表示時間。再生間隔をそのまま使い、下限だけ設ける。
export function gifFrameDelayMs(intervalMs) {
  const value = Number(intervalMs);
  if (!Number.isFinite(value) || value <= 0) return GIF_DEFAULT_DELAY_MS;
  return Math.max(GIF_MIN_DELAY_MS, Math.round(value));
}

// gifenc を遅延読み込みして、コマを1枚ずつ流し込めるエンコーダを返す。
// 全コマのRGBAを保持するとメモリを食うため、取得と符号化を交互に行う。
export async function createGifEncoder() {
  const mod = await import("gifenc");
  // ESM/CJSどちらの解決でも名前付きで取れるようにする。
  const { GIFEncoder, quantize, applyPalette } = mod.GIFEncoder ? mod : mod.default;
  const gif = GIFEncoder();
  let first = true;
  return {
    // imageData: { data: Uint8ClampedArray, width, height }
    addFrame(imageData, delayMs) {
      const palette = quantize(imageData.data, 256);
      const index = applyPalette(imageData.data, palette);
      gif.writeFrame(index, imageData.width, imageData.height, {
        palette,
        delay: gifFrameDelayMs(delayMs),
        // 先頭コマで無限ループを指定する。
        ...(first ? { repeat: 0 } : {}),
      });
      first = false;
    },
    finish() {
      gif.finish();
      return gif.bytes();
    },
  };
}
