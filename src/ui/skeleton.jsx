// 読み込みスケルトン。最終形の高さ・列位置を先に確保して、データ到着時の
// レイアウトシフトをなくすための部品。光が走るシマーではなく、薄い面の
// 明滅だけにする（空の背景の上で主張しすぎないため）。
export function SkeletonBar({ className = "", style }) {
  return <span className={`skel-bar ${className}`} style={style} aria-hidden="true" />;
}

// スケルトン全体を1つの読み込み状態として読み上げる。バー自体は
// aria-hidden で、ラベルだけが支援技術に伝わる。
export function SkeletonStatus({ label, className = "", children }) {
  return (
    <div className={className} role="status" aria-busy="true">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}
