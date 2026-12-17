"use client";

import { Cover } from "./Cover";
import { StlViewer } from "./StlViewer";

export function PromoPlayer({
  video,
  model,
  poster,
  alt = "",
  controls = false,
  className = "",
}: {
  video?: string | null;
  model?: string | null;
  poster?: string | null;
  alt?: string;
  controls?: boolean;
  className?: string;
}) {
  if (controls && model) {
    return <StlViewer src={model} label={alt || "3D product"} className={className} />;
  }

  if (controls && video) {
    return (
      <video
        className={`h-full w-full bg-[#071a4a] object-cover ${className}`}
        src={video}
        poster={poster || undefined}
        playsInline
        preload="auto"
        controls
        controlsList="nodownload"
      />
    );
  }

  if (!video && !model) {
    return <Cover src={poster} alt={alt} className={className} />;
  }

  return (
    <div className={`relative h-full w-full ${className}`}>
      <Cover src={poster} alt={alt} />
      <span className="pointer-events-none absolute inset-0 grid place-items-center">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-[#071a4a]/75 text-white shadow-lg">
          {model ? (
            <span className="text-[10px] font-extrabold tracking-wide">3D</span>
          ) : (
            <svg viewBox="0 0 24 24" className="ml-0.5 h-5 w-5" fill="currentColor" aria-hidden>
              <path d="M8 5.5v13l11-6.5-11-6.5Z" />
            </svg>
          )}
        </span>
      </span>
    </div>
  );
}
