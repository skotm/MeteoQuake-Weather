// 地図の視点移動で、対象が下部シート等の浮遊パネルに隠れないようにする
// 共通部品。パネルの実測位置から fitBounds / flyTo の padding を計算し、
// 対象が「見えている地図の領域」の中へ収まるようにする。
//
// 隠す側の要素には data-map-occluder="bottom" のように、寄っている辺を
// 属性値で付けておく（下のシートなら bottom、左のパネルなら left）。
// 属性値が無い要素は、形と位置から辺を推定する。

export const MAP_FOCUS_BASE_PADDING = { top: 60, right: 40, bottom: 40, left: 40 };
const OCCLUDER_SELECTOR = "[data-map-occluder]";
// padding を増やしすぎて収める領域が消えないよう最低限残す幅・高さ。
const MIN_VISIBLE_PX = 40;

function rectSize(rect) {
  return {
    width: rect.width ?? rect.right - rect.left,
    height: rect.height ?? rect.bottom - rect.top,
  };
}

// 純粋な計算部分。containerRect / occluderRects は
// { left, top, right, bottom } 形式（getBoundingClientRect 互換）。
export function computeFocusPadding(containerRect, occluderRects = [], options = {}) {
  const base = { ...MAP_FOCUS_BASE_PADDING, ...(options.base ?? {}) };
  const margin = options.margin ?? 16;
  const padding = { ...base };
  if (!containerRect) return padding;
  const { width, height } = rectSize(containerRect);
  if (!(width > 0) || !(height > 0)) return padding;

  for (const entry of occluderRects) {
    const rect = entry?.rect ?? entry;
    if (!rect) continue;
    // 地図と重なっていない要素は無視する。
    if (rect.right <= containerRect.left || rect.left >= containerRect.right
      || rect.bottom <= containerRect.top || rect.top >= containerRect.bottom) continue;
    let edge = ["top", "right", "bottom", "left"].includes(entry?.edge) ? entry.edge : null;
    if (!edge) {
      // 辺が指定されていない要素は、形と位置から寄っている辺を推定する。
      // 画面幅の大半を占める要素は上下、そうでなければ最も近い画面端
      // （右下のパネルなら右）を遮蔽辺とみなす。横画面の右パネルを
      // 下辺扱いすると縦の有効領域がほぼ消えて fitBounds が効かなくなる。
      const size = rectSize(rect);
      const centerY = (rect.top + rect.bottom) / 2;
      if (size.width / width >= 0.7) {
        edge = centerY >= containerRect.top + height / 2 ? "bottom" : "top";
      } else {
        const distances = {
          top: rect.top - containerRect.top,
          bottom: containerRect.bottom - rect.bottom,
          left: rect.left - containerRect.left,
          right: containerRect.right - rect.right,
        };
        edge = Object.entries(distances).sort((a, b) => a[1] - b[1])[0][0];
      }
    }
    const inset = {
      top: rect.bottom - containerRect.top + margin,
      bottom: containerRect.bottom - rect.top + margin,
      left: rect.right - containerRect.left + margin,
      right: containerRect.right - rect.left + margin,
    }[edge];
    padding[edge] = Math.max(padding[edge], Math.round(inset));
  }

  // 収める領域が最低限残るよう上限を付ける（シートが画面の大半を
  // 占める場合でも padding が地図の高さ以上にならないように）。
  padding.top = Math.min(padding.top, Math.max(base.top, height - padding.bottom - MIN_VISIBLE_PX));
  padding.bottom = Math.min(padding.bottom, Math.max(base.bottom, height - padding.top - MIN_VISIBLE_PX));
  padding.left = Math.min(padding.left, Math.max(base.left, width - padding.right - MIN_VISIBLE_PX));
  padding.right = Math.min(padding.right, Math.max(base.right, width - padding.left - MIN_VISIBLE_PX));
  return padding;
}

// 地図コンテナと data-map-occluder 要素を実測して padding を返す。
export function getMapFocusPadding(map, options = {}) {
  const container = map?.getContainer?.();
  if (!container) return { ...MAP_FOCUS_BASE_PADDING, ...(options.base ?? {}) };
  const doc = options.documentRef
    ?? container.ownerDocument
    ?? (typeof document !== "undefined" ? document : null);
  const occluders = doc
    ? [...doc.querySelectorAll(options.selector ?? OCCLUDER_SELECTOR)]
      .map((element) => ({
        rect: element.getBoundingClientRect(),
        edge: element.dataset?.mapOccluder,
      }))
    : [];
  return computeFocusPadding(container.getBoundingClientRect(), occluders, options);
}

function focusDuration(duration) {
  const reduced = typeof window !== "undefined"
    && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  return reduced ? 0 : (duration ?? 800);
}

function clampToMapMaxZoom(map, zoom) {
  const mapMax = typeof map.getMaxZoom === "function" ? map.getMaxZoom() : null;
  return mapMax != null && Number.isFinite(mapMax) ? Math.min(zoom, mapMax) : zoom;
}

// bounds（[[西, 南], [東, 北]]）が見えている領域へ収まるよう移動する。
export function focusMapBounds(map, bounds, options = {}) {
  if (!map || !bounds) return;
  map.fitBounds(bounds, {
    padding: getMapFocusPadding(map, options),
    maxZoom: clampToMapMaxZoom(map, options.maxZoom ?? 15),
    duration: focusDuration(options.duration),
  });
}

// 1点が見えている領域の中心へ来るよう移動する。
export function focusMapPoint(map, center, options = {}) {
  if (!map || !center) return;
  map.flyTo({
    center,
    zoom: clampToMapMaxZoom(map, options.zoom ?? map.getZoom()),
    padding: getMapFocusPadding(map, options),
    duration: focusDuration(options.duration),
  });
}
