"use client";

import { useState } from "react";

export function VideoField({
  initial,
  onChange,
  onPoster,
}: {
  initial: string;
  onChange?: (url: string) => void;
  onPoster?: (url: string) => void;
}) {
  const [url, setUrl] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");

  async function addFile(file: File) {
    setBusy(true);
    setError("");
    setNote("Compressing for fast playback…");
    try {
      const body = new FormData();
      body.set("file", file);
      const response = await fetch("/api/admin/promo-video", { method: "POST", body });
      const result = (await response.json()) as {
        url?: string;
        posterUrl?: string;
        size?: number;
        originalSize?: number;
        error?: string;
      };
      if (!response.ok || result.error || !result.url) {
        setError(result.error || "The video could not be saved.");
        setNote("");
        return;
      }
      setUrl(result.url);
      onChange?.(result.url);
      if (result.posterUrl) onPoster?.(result.posterUrl);
      if (result.size && result.originalSize) {
        const saved = Math.max(0, Math.round((1 - result.size / result.originalSize) * 100));
        setNote(`Ready · ${(result.size / (1024 * 1024)).toFixed(1)} MB after compression${saved ? ` (−${saved}%)` : ""}.`);
      } else {
        setNote("Ready for the storefront.");
      }
    } catch {
      setError("Upload failed. Use an MP4, WebM, or MOV under 80 MB and under 2 minutes.");
      setNote("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <input type="hidden" name="video" value={url} />
      {url ? (
        <div className="overflow-hidden rounded-2xl border border-line bg-[#071a4a]">
          <video className="aspect-[16/9] w-full object-cover" src={url} controls playsInline preload="metadata" />
          <div className="flex items-center justify-between bg-white px-3 py-2 text-xs font-semibold">
            <span className="text-stone">Campaign video</span>
            <button
              type="button"
              className="text-[#b42318]"
              onClick={() => {
                setUrl("");
                onChange?.("");
                setNote("");
              }}
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="grid aspect-[16/9] place-items-center rounded-2xl border border-dashed border-line bg-plaster px-4 text-center text-sm text-stone">
          Optional promo video. We compress it to a web MP4 that starts quickly.
        </div>
      )}
      <label className="btn btn-ink w-fit cursor-pointer">
        {busy ? "Compressing…" : url ? "Replace video" : "Upload video"}
        <input
          type="file"
          accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
          className="sr-only"
          disabled={busy}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void addFile(file);
            event.target.value = "";
          }}
        />
      </label>
      <p className="text-xs text-stone">
        MP4, WebM, or MOV up to 80 MB and 2 minutes. Files are re-encoded to H.264 with a fast-start index so shoppers can press play without waiting for the full download.
      </p>
      {note ? <p className="text-xs font-semibold text-ink">{note}</p> : null}
      {error ? <p className="text-sm font-medium text-[#b42318]">{error}</p> : null}
    </div>
  );
}
