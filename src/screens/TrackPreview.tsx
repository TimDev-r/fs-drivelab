import type { Track, Vec2 } from '../tracks/types';

const COLORS = { blue: '#2b6cf0', yellow: '#f2c400', orange: '#ff7a1a', bigOrange: '#ff5a00' } as const;

/** Top-down SVG of a track (cones) or of raw control points (design attempts). y is flipped so left = up. */
export function TrackPreview({ track, points, size = 260 }: { track?: Track | null; points?: Vec2[]; size?: number }) {
  const pts: Vec2[] = track ? track.cones : (points ?? []);
  if (!pts.length) return <div className="preview empty" style={{ width: size, height: size * 0.7 }} />;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const pad = 6;
  const w = maxX - minX || 1;
  const h = maxY - minY || 1;
  const vb = `${minX - pad} ${-maxY - pad} ${w + 2 * pad} ${h + 2 * pad}`;
  const r = Math.max(w, h) / 160;
  return (
    <svg className="preview" viewBox={vb} style={{ width: size, height: size * 0.7 }} preserveAspectRatio="xMidYMid meet">
      {track ? (
        <>
          <polyline points={track.centerline.map((p) => `${p.x},${-p.y}`).join(' ')} fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth={r * 4} />
          {track.cones.map((c) => (
            <circle key={c.id} cx={c.x} cy={-c.y} r={c.color === 'bigOrange' ? r * 1.6 : r} fill={COLORS[c.color]} />
          ))}
          <circle cx={track.startPose.x} cy={-track.startPose.y} r={r * 2} fill="#e33" />
        </>
      ) : (
        <polygon points={pts.map((p) => `${p.x},${-p.y}`).join(' ')} fill="none" stroke="#9ab" strokeWidth={r} strokeDasharray={`${r * 3} ${r * 2}`} />
      )}
    </svg>
  );
}
