import { useEffect, useState } from 'react';
import type { Template, Asset } from '../../shared/model';
import { imagePlacement } from '../../shared/geometry';
export function FrameThumbnail({ template: t }: { template: Template }) {
  const [assets, setAssets] = useState<Record<string, Asset>>({});
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    let cancelled = false;
    setMissing(false);
    const ids = [
      ...new Set(
        t.layers.filter((l) => l.type === 'image' && l.visible && l.assetId).map((l) => l.assetId!),
      ),
    ];
    void Promise.all(ids.map((id) => window.studio?.getAsset(id)))
      .then((results) => {
        if (!cancelled)
          setAssets(
            Object.fromEntries(results.filter((a): a is Asset => !!a).map((a) => [a.id, a])),
          );
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [t]);
  return (
    <div
      className="mini-paper"
      style={{ background: t.background, aspectRatio: `${t.width}/${t.height}` }}
    >
      <svg viewBox={`0 0 ${t.width} ${t.height}`} width="100%" height="100%" aria-hidden="true">
        <rect width={t.width} height={t.height} fill={t.background} />
        {t.layers
          .filter((l) => l.visible)
          .map((l) => {
            const asset = l.assetId ? assets[l.assetId] : undefined;
            const placement = asset ? imagePlacement(asset.width, asset.height, l) : undefined;
            const clip = `thumbnail-${t.id}-${l.id}`;
            return (
              <g key={l.id} transform={`translate(${l.x} ${l.y}) rotate(${l.rotation})`}>
                <defs>
                  <clipPath id={clip}>
                    <rect
                      width={l.width}
                      height={l.height}
                      rx={Math.min(l.radius, l.width / 2, l.height / 2)}
                    />
                  </clipPath>
                </defs>
                <g clipPath={`url(#${clip})`}>
                  {l.type === 'photo' ? (
                    <>
                      <rect width={l.width} height={l.height} fill="#bdccbf" />
                      <text
                        x={l.width / 2}
                        y={l.height / 2}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fontSize={Math.min(l.width, l.height) / 6}
                        fill="#55765e"
                      >
                        {l.capture}
                      </text>
                    </>
                  ) : l.type === 'text' ? (
                    <text
                      y={l.fontSize * 0.9}
                      fontSize={l.fontSize}
                      fontFamily="Arial"
                      fill={l.color}
                    >
                      {l.text}
                    </text>
                  ) : asset && placement ? (
                    <image href={asset.dataUrl} {...placement} preserveAspectRatio="none" />
                  ) : null}
                </g>
                {l.border > 0 && (
                  <rect
                    x={l.border / 2}
                    y={l.border / 2}
                    width={Math.max(0, l.width - l.border)}
                    height={Math.max(0, l.height - l.border)}
                    rx={Math.min(l.radius, l.width / 2, l.height / 2)}
                    fill="none"
                    stroke={l.color}
                    strokeWidth={l.border}
                  />
                )}
              </g>
            );
          })}
      </svg>
      {missing && <span className="hint">Frame preview image unavailable</span>}
    </div>
  );
}
