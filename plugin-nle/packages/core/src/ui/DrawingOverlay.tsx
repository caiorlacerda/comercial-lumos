import { useEffect, useState } from "react";
import type { Annotation } from "../api/types";
import { buildThumbnailUrl } from "../api/thumbnail";
import { layoutAnnotations } from "../annotations";

interface DrawingOverlayProps {
  thumbnailBaseUrl: string | null;
  timecodeMs: number;
  timecodeLabel: string;
  annotations: Annotation[];
}

export function DrawingOverlay(props: DrawingOverlayProps) {
  const url = buildThumbnailUrl(props.thumbnailBaseUrl, props.timecodeMs);
  const [box, setBox] = useState({ w: 1600, h: 900 });
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(!url);
  const shapes = layoutAnnotations(props.annotations, box.w, box.h);
  const stroke = Math.max(box.w, box.h) * 0.008;

  useEffect(() => {
    setReady(false);
    setFailed(!url);
    setBox({ w: 1600, h: 900 });
  }, [url]);

  return (
    <div className="lulu-frame">
      <div className="lulu-frame-fallback" />
      {url && !failed ? (
        <img
          alt=""
          src={url}
          className={ready ? "is-ready" : ""}
          onLoad={(event) => {
            const image = event.currentTarget;
            if (image.naturalWidth > 0 && image.naturalHeight > 0) {
              setBox({ w: image.naturalWidth, h: image.naturalHeight });
            }
            setReady(true);
          }}
          onError={() => setFailed(true)}
        />
      ) : null}
      <svg viewBox={`0 0 ${box.w} ${box.h}`} preserveAspectRatio="none" role="img" aria-label={`Desenho em ${props.timecodeLabel}`}>
        {shapes.map((shape, index) => {
          if (shape.kind === "rect") {
            return (
              <rect
                key={`rect-${index}`}
                x={shape.x}
                y={shape.y}
                width={shape.width}
                height={shape.height}
                fill="none"
                stroke={shape.color}
                strokeWidth={stroke}
              />
            );
          }
          if (shape.kind === "path") {
            return (
              <path
                key={`path-${index}`}
                d={shape.d}
                fill="none"
                stroke={shape.color}
                strokeWidth={stroke}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            );
          }
          return (
            <g key={`arrow-${index}`}>
              <line
                x1={shape.x1}
                y1={shape.y1}
                x2={shape.x2}
                y2={shape.y2}
                stroke={shape.color}
                strokeWidth={stroke}
                strokeLinecap="round"
              />
              <polygon points={shape.head} fill={shape.color} />
            </g>
          );
        })}
      </svg>
      <p className="lulu-frame-note">
        {shapes.length === 0
          ? "Não há traço para desenhar. Anexos de imagem são ignorados."
          : failed || !url
            ? "Miniatura indisponível. O desenho continua no quadro."
            : "Quadro do Cloudflare Stream"}
      </p>
    </div>
  );
}
