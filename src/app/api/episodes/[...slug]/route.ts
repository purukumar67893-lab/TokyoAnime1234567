import providerWorker from "@/lib/providers/index.js";
import { CORS_PNA_HEADERS } from "@/lib/hls-proxy";
import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ slug: string[] }> },
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const { slug } = await context.params;
    const currentUrl = new URL(req.url);
    const targetUrl = new URL(
      `/episodes/${slug.join("/")}${currentUrl.search}`,
      req.url,
    );

    const res = await Promise.race([
      providerWorker.fetch(
        new Request(targetUrl.toString(), { headers: req.headers }),
        {},
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Episodes provider timed out")),
          20_000,
        );
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });

    if (!res.ok) {
      return res;
    }

    const data = await res.json().catch(() => null);
    if (!data || typeof data !== "object") {
      return NextResponse.json(
        { page: 1, type: "all", providers: {} },
        { status: 200, headers: CORS_PNA_HEADERS },
      );
    }

    // Count total episode rows so large shows (e.g. One Piece) stay safely under Vercel's 4.5MB payload limit
    let totalEpisodeEntries = 0;
    if (data.providers && typeof data.providers === "object") {
      for (const value of Object.values(data.providers as Record<string, any>)) {
        totalEpisodeEntries += value?.episodes?.sub?.length || 0;
        totalEpisodeEntries += value?.episodes?.dub?.length || 0;
      }
    }
    const trimHeavyFields = totalEpisodeEntries > 150;
    const compactEpList = (list: any[]) =>
      trimHeavyFields
        ? list.map((ep) => ({
            id: ep.id,
            number: ep.number,
            title: ep.title,
            ...(ep.filler ? { filler: true } : {}),
          }))
        : list;

    // Deduplicate top-level provider mirrors when `providers` already holds them
    // and strip bulky stack traces / large synopses from large catalogs.
    const cleanProviders: Record<string, any> = {};
    if (data.providers && typeof data.providers === "object") {
      for (const [name, value] of Object.entries(data.providers as Record<string, any>)) {
        if (value && typeof value === "object" && "error" in value) {
          cleanProviders[name] = { error: value.error };
        } else if (value?.episodes) {
          cleanProviders[name] = {
            ...value,
            episodes: {
              sub: Array.isArray(value.episodes.sub)
                ? compactEpList(value.episodes.sub)
                : [],
              dub: Array.isArray(value.episodes.dub)
                ? compactEpList(value.episodes.dub)
                : [],
            },
          };
        } else {
          cleanProviders[name] = value;
        }
      }
    }

    const compact: Record<string, any> = {
      page: data.page ?? 1,
      type: data.type ?? "all",
      mappings: data.mappings,
      providers: cleanProviders,
    };

    return NextResponse.json(compact, {
      status: 200,
      headers: {
        ...CORS_PNA_HEADERS,
        "Cache-Control": "public, max-age=60, s-maxage=300",
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        page: 1,
        type: "all",
        providers: {},
        error: error?.message || "Failed to load episodes",
      },
      { status: 200, headers: CORS_PNA_HEADERS },
    );
  }
}
