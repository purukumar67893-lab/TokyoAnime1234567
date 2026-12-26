import providerWorker from "@/lib/providers/index.js";
import { CORS_PNA_HEADERS, decryptFlixManifest } from "@/lib/hls-proxy";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DEAD_STATUSES = new Set([401, 403, 404, 410, 451, 502, 503]);

function buildProbeHeaders(
  customHeaders: Record<string, string>,
  referer: string,
  includeReferer: boolean,
): Record<string, string> {
  const headers: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    Accept: "*/*",
    Range: "bytes=0-2047",
    ...customHeaders,
  };
  if (includeReferer && referer) {
    headers.Referer = referer;
    try {
      headers.Origin =
        customHeaders.Origin || customHeaders.origin || new URL(referer).origin;
    } catch {
      // Ignore malformed referer
    }
  } else {
    delete headers.Referer;
    delete headers.Origin;
  }
  return headers;
}

async function fetchWithFallback(
  url: string,
  customHeaders: Record<string, string>,
  referer: string,
  timeoutMs: number,
  range: boolean = true,
): Promise<Response> {
  const headers = buildProbeHeaders(customHeaders, referer, Boolean(referer));
  if (!range) delete headers.Range;
  let res = await fetch(url, {
    headers,
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 403 || res.status === 404) {
    const noRefHeaders = buildProbeHeaders(customHeaders, referer, false);
    if (!range) delete noRefHeaders.Range;
    res = await fetch(url, {
      headers: noRefHeaders,
      redirect: "follow",
      signal: AbortSignal.timeout(Math.min(timeoutMs, 2500)),
    });
  }
  return res;
}

function resolvePlaylistLine(
  line: string,
  effectiveUrl: string,
): string | null {
  const trimmed = line.trim();
  if (!trimmed || trimmed.startsWith("#")) return null;
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    return trimmed;
  }
  try {
    return new URL(trimmed, effectiveUrl).toString();
  } catch {
    return null;
  }
}

async function isStreamReachable(
  stream: any,
  defaultHeaders?: Record<string, string>,
): Promise<boolean> {
  if (!stream?.url || typeof stream.url !== "string") return false;
  const type = String(stream.type || "").toLowerCase();
  if (type === "embed" || type === "iframe") return false;

  const customHeaders: Record<string, string> = {
    ...(defaultHeaders || {}),
    ...(stream.headers || {}),
  };
  const referer =
    stream.referer || customHeaders.Referer || customHeaders.referer || "";
  const playlistKey = stream.playlist_key || stream.key || "";

  try {
    // 1. Fetch master/media playlist without truncating if it's an HLS stream
    const isMp4 = type === "mp4" || stream.url.split("?")[0].endsWith(".mp4");
    const masterRes = await fetchWithFallback(
      stream.url,
      customHeaders,
      referer,
      2500,
      isMp4,
    );
    if (DEAD_STATUSES.has(masterRes.status)) return false;
    if (isMp4) {
      void masterRes.body?.cancel().catch(() => {});
      return true;
    }

    const ct = (masterRes.headers.get("content-type") || "").toLowerCase();
    const rawBuf = Buffer.from(await masterRes.arrayBuffer());
    const text = decryptFlixManifest(rawBuf, playlistKey || undefined);
    const lowerHead = text.slice(0, 200).trimStart().toLowerCase();
    if (
      !text.startsWith("#EXTM3U") &&
      (ct.includes("text/html") ||
        lowerHead.startsWith("<!doctype html") ||
        lowerHead.startsWith("<html"))
    ) {
      return false;
    }

    if (!text.startsWith("#EXTM3U")) return true;

    const masterEffectiveUrl = masterRes.url || stream.url;
    const lines = text.split(/\r?\n/);

    // 2. If master playlist, follow first variant playlist
    let mediaLines = lines;
    let mediaEffectiveUrl = masterEffectiveUrl;
    if (text.includes("#EXT-X-STREAM-INF")) {
      const firstVariant = lines
        .map((l) => resolvePlaylistLine(l, masterEffectiveUrl))
        .find((u): u is string => Boolean(u));
      if (!firstVariant) return false;

      const childRes = await fetchWithFallback(
        firstVariant,
        customHeaders,
        referer,
        2500,
        false,
      );
      if (DEAD_STATUSES.has(childRes.status)) return false;
      const childBuf = Buffer.from(await childRes.arrayBuffer());
      const childText = decryptFlixManifest(childBuf, playlistKey || undefined);
      if (!childText.startsWith("#EXTM3U")) return false;
      mediaEffectiveUrl = childRes.url || firstVariant;
      mediaLines = childText.split(/\r?\n/);
    }

    // 3. Probe the first media segment to catch CDNs whose playlists return 200 but segments 404/403
    const firstSegment = mediaLines
      .map((l) => resolvePlaylistLine(l, mediaEffectiveUrl))
      .find((u): u is string => Boolean(u));
    if (!firstSegment) return true;

    const segRes = await fetchWithFallback(
      firstSegment,
      customHeaders,
      referer,
      2000,
      true,
    );
    if (DEAD_STATUSES.has(segRes.status)) return false;
    // Cancel body quickly after verifying headers/status
    void segRes.body?.cancel().catch(() => {});
    return true;
  } catch {
    // Do not drop merely slow/timed-out hosts during probe
    return true;
  }
}

async function boundedProbe(
  stream: any,
  defaultHeaders?: Record<string, string>,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    isStreamReachable(stream, defaultHeaders),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(true), 4500);
    }),
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

const FALLBACK_PROVIDERS = [
  "anipm",
  "reanime",
  "anikoto",
  "mkissa",
  "animenosub",
  "animegg",
];

async function fetchProviderWatch(
  watchPath: string,
  req: NextRequest,
  timeoutMs: number,
  skipProbe: boolean,
): Promise<{ body: any | null; streams: any[]; error?: string }> {
  const targetUrl = new URL(watchPath, req.url);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      providerWorker.fetch(
        new Request(targetUrl.toString(), { headers: req.headers }),
        {},
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Watch provider timed out")),
          timeoutMs,
        );
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      return {
        body: null,
        streams: [],
        error: errBody?.error || `Provider returned ${res.status}`,
      };
    }

    const body = await res.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return { body: null, streams: [] };
    }

    const rawStreams: any[] = Array.isArray(body.streams)
      ? body.streams
      : Array.isArray(body.sources)
        ? body.sources
        : [];

    if (rawStreams.length === 0) {
      return { body, streams: [] };
    }

    if (skipProbe) {
      return { body, streams: rawStreams };
    }

    const hlsChecks = await Promise.all(
      rawStreams.map((s: any) => boundedProbe(s, body.headers)),
    );
    const filteredStreams = rawStreams.filter((_: any, i: number) => hlsChecks[i]);
    return { body, streams: filteredStreams };
  } catch (error: any) {
    if (timer) clearTimeout(timer);
    return { body: null, streams: [], error: error?.message };
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> },
) {
  try {
    const { slug } = await context.params;
    const currentUrl = new URL(req.url);
    const skipProbe = currentUrl.searchParams.get("raw") === "1";
    const strictMode = currentUrl.searchParams.get("strict") === "1";
    const startedAt = Date.now();

    const primary = await fetchProviderWatch(
      `/watch/${slug.join("/")}${currentUrl.search}`,
      req,
      10_000,
      skipProbe,
    );

    if (primary.streams.length > 0) {
      return NextResponse.json(
        {
          ...primary.body,
          streams: primary.streams,
          resolvedProvider: slug[0],
        },
        { status: 200, headers: CORS_PNA_HEADERS },
      );
    }

    const reqProvider = slug[0];
    const anilistId = slug[1];
    const audio = slug[2];
    const epSlug = slug[3];
    const epNumMatch = epSlug?.match(/(\d+)$/);
    const epNum = epNumMatch?.[1];

    if (
      !strictMode &&
      reqProvider &&
      anilistId &&
      (audio === "sub" || audio === "dub") &&
      epNum
    ) {
      for (const altProvider of FALLBACK_PROVIDERS) {
        if (altProvider === reqProvider) continue;
        if (Date.now() - startedAt > 25_000) break;

        const altResult = await fetchProviderWatch(
          `/watch/${altProvider}/${anilistId}/${audio}/${altProvider}-${epNum}`,
          req,
          9_000,
          skipProbe,
        );
        if (altResult.streams.length > 0) {
          return NextResponse.json(
            {
              ...altResult.body,
              streams: altResult.streams,
              resolvedProvider: altProvider,
            },
            { status: 200, headers: CORS_PNA_HEADERS },
          );
        }
      }
    }

    return NextResponse.json(
      {
        ...(primary.body || {
          subtitles: [],
          intro: { start: 0, end: 0 },
          outro: { start: 0, end: 0 },
        }),
        streams: [],
        error: primary.error || "No reachable streams available",
      },
      { status: 200, headers: CORS_PNA_HEADERS },
    );
  } catch (error: any) {
    return NextResponse.json(
      {
        streams: [],
        subtitles: [],
        intro: { start: 0, end: 0 },
        outro: { start: 0, end: 0 },
        error: error?.message,
      },
      { status: 200, headers: CORS_PNA_HEADERS },
    );
  }
}
