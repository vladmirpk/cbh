import { spawn } from "node:child_process";
import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(import.meta.url);

export const VIDEO_INPUT_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/x-msvideo",
  "video/mpeg",
]);

export const MAX_VIDEO_BYTES = 80 * 1024 * 1024;
export const MAX_PROMO_SECONDS = 120;

async function exists(file: string) {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    try {
      await access(file, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }
}

export async function ffmpegBin() {
  try {
    const bundled = require("ffmpeg-static") as string | null;
    if (bundled && (await exists(bundled))) return bundled;
  } catch {
    /* PATH fallback */
  }
  return "ffmpeg";
}

function run(bin: string, args: string[]) {
  return new Promise<{ code: number; stderr: string }>((resolve, reject) => {
    const child = spawn(bin, args, { windowsHide: true });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
      if (stderr.length > 20_000) stderr = stderr.slice(-12_000);
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, stderr }));
  });
}

export function durationSeconds(stderr: string) {
  const match = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/** Compress to H.264/AAC MP4 with the index at the front so playback can start immediately. */
export async function compressPromoVideo(inputPath: string, outputPath: string) {
  const bin = await ffmpegBin();
  const probe = await run(bin, ["-hide_banner", "-i", inputPath]);
  const seconds = durationSeconds(probe.stderr);
  if (seconds != null && seconds > MAX_PROMO_SECONDS) {
    throw new Error(`Videos must be ${MAX_PROMO_SECONDS} seconds or shorter.`);
  }

  const result = await run(bin, [
    "-y",
    "-i",
    inputPath,
    "-vf",
    "scale='min(1280,iw)':-2,fps=30",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "23",
    "-profile:v",
    "main",
    "-level",
    "3.1",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-b:a",
    "96k",
    "-ac",
    "2",
    "-ar",
    "44100",
    "-movflags",
    "+faststart",
    "-max_muxing_queue_size",
    "1024",
    outputPath,
  ]);
  if (result.code !== 0) {
    throw new Error("The video could not be compressed. Try an MP4, WebM, or MOV file.");
  }
  return { seconds };
}

export async function extractPoster(inputPath: string, posterPath: string) {
  const bin = await ffmpegBin();
  const result = await run(bin, [
    "-y",
    "-ss",
    "00:00:01",
    "-i",
    inputPath,
    "-frames:v",
    "1",
    "-q:v",
    "3",
    posterPath,
  ]);
  return result.code === 0;
}

export function tempName(ext: string) {
  return path.join(process.cwd(), ".next", "tmp", `promo-${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`);
}
