import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { audit } from "@/lib/notify";
import { canManageContent } from "@/lib/roles";
import {
  MAX_VIDEO_BYTES,
  VIDEO_INPUT_TYPES,
  compressPromoVideo,
  extractPoster,
} from "@/lib/video";

export const runtime = "nodejs";
export const maxDuration = 120;
export const dynamic = "force-dynamic";

function extOf(file: File) {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  if (fromName && ["mp4", "webm", "mov", "m4v", "avi"].includes(fromName)) return fromName;
  if (file.type === "video/webm") return "webm";
  if (file.type === "video/quicktime") return "mov";
  return "mp4";
}

async function cleanup(files: string[]) {
  await Promise.all(files.map((file) => unlink(file).catch(() => undefined)));
}

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) return NextResponse.json({ error: "Sign in to upload a campaign video." }, { status: 401 });
    const user = await prisma.user.findUnique({ where: { id: session.sub } });
    if (!user || !user.active) return NextResponse.json({ error: "Sign in to upload a campaign video." }, { status: 401 });
    if (!canManageContent(user.role)) {
      return NextResponse.json({ error: "Your role cannot add campaign videos." }, { status: 403 });
    }

    const form = await request.formData();
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Choose a video file." }, { status: 400 });
    }
    if (file.size > MAX_VIDEO_BYTES) {
      return NextResponse.json({ error: "Videos must be under 80 MB before compression." }, { status: 400 });
    }
    if (file.type && !VIDEO_INPUT_TYPES.has(file.type) && !file.type.startsWith("video/")) {
      return NextResponse.json({ error: "Use an MP4, WebM, or MOV video." }, { status: 400 });
    }

    const tmpDir = path.join(process.cwd(), ".next", "tmp");
    await mkdir(tmpDir, { recursive: true });
    const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const inputPath = path.join(tmpDir, `in-${stamp}.${extOf(file)}`);
    const outputPath = path.join(tmpDir, `out-${stamp}.mp4`);
    const posterPath = path.join(tmpDir, `poster-${stamp}.jpg`);

    await writeFile(inputPath, Buffer.from(await file.arrayBuffer()));

    try {
      const { seconds } = await compressPromoVideo(inputPath, outputPath);
      const videoBytes = await readFile(outputPath);
      const video = await prisma.mediaFile.create({
        data: {
          filename: `${(file.name || "campaign").replace(/\.[^.]+$/, "")}.mp4`,
          mimeType: "video/mp4",
          bytes: videoBytes,
          size: videoBytes.length,
        },
      });

      let posterUrl: string | undefined;
      if (await extractPoster(outputPath, posterPath)) {
        const posterBytes = await readFile(posterPath);
        const poster = await prisma.mediaFile.create({
          data: {
            filename: `${video.id}-poster.jpg`,
            mimeType: "image/jpeg",
            bytes: posterBytes,
            size: posterBytes.length,
          },
        });
        posterUrl = `/api/media/${poster.id}`;
      }

      await audit("upload", "media", video.id, `video ${video.filename} ${Math.round(videoBytes.length / 1024)}KB`, user.email);
      return NextResponse.json({
        url: `/api/media/${video.id}`,
        posterUrl,
        size: videoBytes.length,
        originalSize: file.size,
        seconds,
      });
    } finally {
      await cleanup([inputPath, outputPath, posterPath]);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "The video could not be saved.";
    const auth = /sign in|unauth/i.test(message);
    return NextResponse.json({ error: message }, { status: auth ? 401 : 400 });
  }
}
