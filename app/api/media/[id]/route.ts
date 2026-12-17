import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type MediaMeta = { size: number; mimeType: string };

function parseRange(header: string | null, size: number) {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return "invalid" as const;
  const startRaw = match[1];
  const endRaw = match[2];
  if (!startRaw && !endRaw) return "invalid" as const;

  if (!startRaw) {
    const suffix = Number(endRaw);
    if (!Number.isFinite(suffix) || suffix <= 0) return "invalid" as const;
    const start = Math.max(size - suffix, 0);
    return { start, end: size - 1 };
  }

  const start = Number(startRaw);
  const end = endRaw ? Number(endRaw) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= size) {
    return "invalid" as const;
  }
  return { start, end: Math.min(end, size - 1) };
}

async function meta(id: string) {
  const rows = await prisma.$queryRaw<MediaMeta[]>`
    SELECT octet_length(bytes)::int AS size, "mimeType"
    FROM "MediaFile"
    WHERE id = ${id}
  `;
  return rows[0] ?? null;
}

async function slice(id: string, start: number, length: number) {
  const from = start + 1;
  const rows = await prisma.$queryRaw<{ chunk: Buffer }[]>`
    SELECT substring(bytes FROM CAST(${from} AS INTEGER) FOR CAST(${length} AS INTEGER)) AS chunk
    FROM "MediaFile"
    WHERE id = ${id}
  `;
  return rows[0]?.chunk ?? null;
}

function headers(mimeType: string, extra: Record<string, string>) {
  return {
    "Content-Type": mimeType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=31536000, immutable",
    ...extra,
  };
}

export async function HEAD(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const media = await meta(id);
  if (!media) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(null, {
    headers: headers(media.mimeType, { "Content-Length": String(media.size) }),
  });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const media = await meta(id);
  if (!media) return new NextResponse("Not found", { status: 404 });

  const range = parseRange(request.headers.get("range"), media.size);
  if (range === "invalid") {
    return new NextResponse("Range not satisfiable", {
      status: 416,
      headers: headers(media.mimeType, { "Content-Range": `bytes */${media.size}` }),
    });
  }

  if (range) {
    const length = range.end - range.start + 1;
    const chunk = await slice(id, range.start, length);
    if (!chunk) return new NextResponse("Not found", { status: 404 });
    return new NextResponse(new Uint8Array(chunk), {
      status: 206,
      headers: headers(media.mimeType, {
        "Content-Length": String(chunk.length),
        "Content-Range": `bytes ${range.start}-${range.end}/${media.size}`,
      }),
    });
  }

  const full = await slice(id, 0, media.size);
  if (!full) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(full), {
    headers: headers(media.mimeType, { "Content-Length": String(full.length) }),
  });
}
