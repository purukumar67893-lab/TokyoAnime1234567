"use client";

import React, { useEffect, useState } from "react";
import { useAnimeStore } from "@/store/anime-store";
import dynamic from "next/dynamic";

const KitsunePlayer = dynamic(() => import("@/components/kitsune-player"), {
  ssr: false,
});
import { useGetEpisodeData } from "@/query/get-episode-data";
import { Captions, Mic, AlertCircle, RotateCcw } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

import { useGetAllEpisodes } from "@/query/get-all-episodes";

const VideoPlayerSection = () => {
  const searchParams = useSearchParams();
  const animeIdParam = searchParams.get("anime") || "";
  const epParam = searchParams.get("ep");
  const episodeIdParam = searchParams.get("episode") || "";
  const { selectedEpisode, setSelectedEpisode, anime } = useAnimeStore();

  const { data: allEpisodesData, isLoading: isLoadingEpisodes } =
    useGetAllEpisodes(animeIdParam);

  const [failedEpisodeIds, setFailedEpisodeIds] = useState<Set<string>>(
    new Set(),
  );
  const [noStreamsAvailable, setNoStreamsAvailable] = useState<boolean>(false);

  // Match episode number from ?ep= parameter if present
  const targetEpByNumber =
    epParam && allEpisodesData?.episodes
      ? allEpisodesData.episodes.find((e) => e.number === Number(epParam))
      : null;

  // Resolve active episode ID prioritizing selectedEpisode or ?ep= parameter
  const rawActiveEpisodeId =
    selectedEpisode ||
    targetEpByNumber?.episodeId ||
    episodeIdParam ||
    allEpisodesData?.episodes?.[0]?.episodeId ||
    "";

  const [autoSkip, setAutoSkip] = useState<boolean>(true);
  const [preferredCategory, setPreferredCategory] = useState<"sub" | "dub">(
    "sub",
  );

  const fallbackEpNumFromRaw =
    Number(rawActiveEpisodeId) ||
    targetEpByNumber?.number ||
    Number(epParam) ||
    1;
  const activeEpisodeId = rawActiveEpisodeId.includes("watch/")
    ? rawActiveEpisodeId
    : animeIdParam && !isLoadingEpisodes
      ? `watch/anipm/${animeIdParam}/${preferredCategory}/anipm-${fallbackEpNumFromRaw}`
      : rawActiveEpisodeId;

  // Sync selectedEpisode in store when ?ep= parameter changes
  useEffect(() => {
    if (!targetEpByNumber?.episodeId) return;
    const parts = (selectedEpisode || "").replace(/^\//, "").split("/");
    const selEpNum = parts[4]
      ? Number(parts[4].split("-").pop())
      : Number(selectedEpisode);
    if (!selectedEpisode || selEpNum !== targetEpByNumber.number) {
      const providers = allEpisodesData?.rawResponse?.providers || {};
      const curProv = parts[1];
      const curCat = (parts[3] === "dub" ? "dub" : "sub") as "sub" | "dub";
      const matchInCurProv = curProv
        ? providers[curProv]?.episodes?.[curCat]?.find(
            (e: any) => Number(e.number) === targetEpByNumber.number,
          )
        : null;
      setSelectedEpisode(matchInCurProv?.id || targetEpByNumber.episodeId);
      setNoStreamsAvailable(false);
    }
  }, [
    targetEpByNumber?.episodeId,
    targetEpByNumber?.number,
    selectedEpisode,
    allEpisodesData?.rawResponse?.providers,
    setSelectedEpisode,
  ]);

  const {
    data: episodeData,
    isLoading: isLoadingData,
    refetch: refetchEpisodeData,
  } = useGetEpisodeData(
    activeEpisodeId,
    !noStreamsAvailable && activeEpisodeId.includes("watch/"),
  );

  useEffect(() => {
    const storedSkip = localStorage.getItem("autoSkip");
    if (storedSkip !== null) setAutoSkip(storedSkip === "true");

    const storedCategory = localStorage.getItem("preferredCategory");
    if (storedCategory === "sub" || storedCategory === "dub") {
      setPreferredCategory(storedCategory);
    }
  }, []);

  function onHandleAutoSkipChange(value: boolean) {
    setAutoSkip(value);
    localStorage.setItem("autoSkip", JSON.stringify(value));
  }

  // Extract dynamic providers from EpisodeResponse
  const rawProviders = React.useMemo(
    () => allEpisodesData?.rawResponse?.providers || {},
    [allEpisodesData?.rawResponse?.providers],
  );
  const providerNames = React.useMemo(() => {
    const ordered = allEpisodesData?.availableProviders;
    if (ordered && ordered.length > 0) {
      return ordered.filter((p) => Boolean(rawProviders[p]));
    }
    return Object.keys(rawProviders);
  }, [allEpisodesData?.availableProviders, rawProviders]);

  // Cleanly extract active provider, category, and episode number
  const cleanParts = React.useMemo(
    () => activeEpisodeId.replace(/^\//, "").split("/"),
    [activeEpisodeId],
  );
  const currentProviderName = cleanParts[1] || providerNames[0] || "";
  const effectiveProviderName =
    episodeData?.resolvedProvider || currentProviderName;
  const activeCategory: "sub" | "dub" =
    cleanParts[3] === "dub"
      ? "dub"
      : cleanParts[3] === "sub"
        ? "sub"
        : preferredCategory;

  const parsedEpFromSlug = cleanParts[4]
    ? Number(cleanParts[4].split("-").pop())
    : NaN;
  const currentEpNumber =
    allEpisodesData?.episodes?.find((e) => e.episodeId === activeEpisodeId)
      ?.number ||
    (Number.isFinite(parsedEpFromSlug) && parsedEpFromSlug > 0
      ? parsedEpFromSlug
      : Number(epParam) || 1);

  // Reset failed providers when switching to a different episode number or anime
  useEffect(() => {
    setFailedEpisodeIds(new Set());
    setNoStreamsAvailable(false);
  }, [currentEpNumber, animeIdParam]);

  // Synchronize activeEpisodeId category with preferredCategory ("sub" or "dub")
  useEffect(() => {
    if (
      noStreamsAvailable ||
      !providerNames.length ||
      !activeEpisodeId.includes("watch/")
    ) {
      return;
    }

    const slugCategory = cleanParts[3] === "dub" ? "dub" : "sub";
    if (slugCategory !== preferredCategory) {
      for (const pName of providerNames) {
        const pData = rawProviders[pName]?.episodes?.[preferredCategory] || [];
        const targetEp = pData.find(
          (ep: any) => Number(ep.number) === currentEpNumber,
        );
        if (targetEp?.id && !failedEpisodeIds.has(targetEp.id)) {
          setSelectedEpisode(targetEp.id);
          break;
        }
      }
    }
  }, [
    noStreamsAvailable,
    currentEpNumber,
    preferredCategory,
    providerNames,
    rawProviders,
    activeEpisodeId,
    cleanParts,
    failedEpisodeIds,
    setSelectedEpisode,
  ]);

  // Cascade across all available providers in current category, then alternate audio, before showing error
  const tryNextProvider = React.useCallback(() => {
    const nextFailed = new Set(failedEpisodeIds);
    if (activeEpisodeId) nextFailed.add(activeEpisodeId);
    setFailedEpisodeIds(nextFailed);

    const categoriesToTry: Array<"sub" | "dub"> =
      activeCategory === "dub" ? ["dub", "sub"] : ["sub", "dub"];

    for (const cat of categoriesToTry) {
      for (const pName of providerNames) {
        const pData = rawProviders[pName]?.episodes?.[cat] || [];
        const candidate = pData.find(
          (ep: any) => Number(ep.number) === currentEpNumber,
        );
        if (candidate?.id && !nextFailed.has(candidate.id)) {
          setNoStreamsAvailable(false);
          setSelectedEpisode(candidate.id);
          return;
        }
      }
    }

    setNoStreamsAvailable(true);
  }, [
    failedEpisodeIds,
    activeEpisodeId,
    providerNames,
    rawProviders,
    activeCategory,
    currentEpNumber,
    setSelectedEpisode,
  ]);

  // Auto-advance if non-loading episodeData returned 0 playable sources
  useEffect(() => {
    if (
      !noStreamsAvailable &&
      !isLoadingData &&
      activeEpisodeId.includes("watch/") &&
      episodeData &&
      (!episodeData.sources || episodeData.sources.length === 0)
    ) {
      tryNextProvider();
    }
  }, [
    noStreamsAvailable,
    isLoadingData,
    activeEpisodeId,
    episodeData,
    tryNextProvider,
  ]);

  const handleProviderSelect = (pName: string, category: "sub" | "dub") => {
    setPreferredCategory(category);
    localStorage.setItem("preferredCategory", category);
    setNoStreamsAvailable(false);

    const pData = rawProviders[pName]?.episodes?.[category] || [];
    const targetEp =
      pData.find((ep: any) => Number(ep.number) === currentEpNumber) ||
      pData[0];
    if (targetEp?.id) {
      setFailedEpisodeIds((prev) => {
        const next = new Set(prev);
        next.delete(targetEp.id);
        return next;
      });
      setSelectedEpisode(targetEp.id);
    }
  };

  const handleRetry = () => {
    setFailedEpisodeIds(new Set());
    setNoStreamsAvailable(false);
    const firstSubOrDub =
      providerNames
        .flatMap((pName) => rawProviders[pName]?.episodes?.[activeCategory] || [])
        .find((ep: any) => Number(ep.number) === currentEpNumber) ||
      providerNames
        .flatMap((pName) => rawProviders[pName]?.episodes?.sub || [])
        .find((ep: any) => Number(ep.number) === currentEpNumber);

    if (firstSubOrDub?.id && firstSubOrDub.id !== activeEpisodeId) {
      setSelectedEpisode(firstSubOrDub.id);
    } else {
      void refetchEpisodeData();
    }
  };

  if (
    !activeEpisodeId ||
    isLoadingEpisodes ||
    (isLoadingData && !noStreamsAvailable)
  ) {
    return (
      <div className="h-auto aspect-video lg:max-h-[calc(100vh-150px)] min-h-[20vh] sm:min-h-[30vh] md:min-h-[40vh] lg:min-h-[60vh] w-full animate-pulse bg-slate-800 rounded-xl"></div>
    );
  }

  const subProvidersForEp = providerNames.filter((pName) =>
    (rawProviders[pName]?.episodes?.sub || []).some(
      (ep: any) => Number(ep.number) === currentEpNumber,
    ),
  );
  const dubProvidersForEp = providerNames.filter((pName) =>
    (rawProviders[pName]?.episodes?.dub || []).some(
      (ep: any) => Number(ep.number) === currentEpNumber,
    ),
  );

  const nextAiring = allEpisodesData?.nextAiringEpisode;
  const nextAiringDays = nextAiring
    ? Math.floor(nextAiring.timeUntilAiring / 86400)
    : 0;
  const nextAiringHours = nextAiring
    ? Math.floor((nextAiring.timeUntilAiring % 86400) / 3600)
    : 0;

  const hasPlayableSources =
    !noStreamsAvailable &&
    Boolean(episodeData?.sources && episodeData.sources.length > 0);

  return (
    <div className="flex flex-col gap-3 w-full">
      {hasPlayableSources && episodeData ? (
        <KitsunePlayer
          key={`${activeEpisodeId}-${episodeData.sources?.[0]?.url}`}
          episodeInfo={episodeData}
          serversData={{
            episodeId: activeEpisodeId,
            episodeNo: String(currentEpNumber),
            sub: subProvidersForEp.map((p, idx) => ({
              serverId: idx + 1,
              serverName: p,
            })),
            dub: dubProvidersForEp.map((p, idx) => ({
              serverId: idx + 1,
              serverName: p,
            })),
            raw: [],
          }}
          animeInfo={{
            id: String(animeIdParam || anime?.anime?.info?.id || "0"),
            title: anime?.anime?.info?.name || "Anime",
            image: anime?.anime?.info?.poster || "",
          }}
          subOrDub={activeCategory}
          autoSkip={autoSkip}
          onError={tryNextProvider}
        />
      ) : (
        <div className="relative w-full h-auto aspect-video min-h-[20vh] sm:min-h-[30vh] md:min-h-[40vh] lg:min-h-[60vh] max-h-[500px] lg:max-h-[calc(100vh-150px)] bg-slate-950 overflow-hidden rounded-xl border border-slate-800 flex flex-col items-center justify-center p-6 text-center gap-4">
          <AlertCircle className="h-10 w-10 text-amber-400" />
          <div className="max-w-md space-y-1">
            <h3 className="text-base sm:text-lg font-semibold text-white">
              Stream Unavailable on Current Server
            </h3>
            <p className="text-xs sm:text-sm text-slate-400">
              All configured servers for Episode {currentEpNumber} returned no
              playable video stream. Try retrying or picking another server
              below.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Button
              size="sm"
              onClick={handleRetry}
              className="bg-sky-500 hover:bg-sky-400 text-zinc-950 font-semibold text-xs px-4 h-8 inline-flex items-center gap-1.5"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry Playback
            </Button>
            {subProvidersForEp.slice(0, 3).map((pName) => (
              <Button
                key={`retry-sub-${pName}`}
                size="sm"
                variant="outline"
                onClick={() => handleProviderSelect(pName, "sub")}
                className="uppercase font-bold text-xs h-8 border-slate-700 bg-slate-900 hover:bg-slate-800 text-gray-200"
              >
                {pName} (SUB)
              </Button>
            ))}
          </div>
        </div>
      )}

      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4 w-full p-5 bg-[#0f172a] border border-slate-800 rounded-xl">
        <div className="flex flex-col gap-3 w-full md:w-auto">
          {subProvidersForEp.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Captions className="text-red-400 h-4 w-4 shrink-0" />
              <p className="font-bold text-xs text-gray-300 tracking-wider">
                SERVERS (SUB):
              </p>
              {subProvidersForEp.map((pName) => {
                const isActive =
                  hasPlayableSources &&
                  effectiveProviderName.toLowerCase() === pName.toLowerCase() &&
                  activeCategory === "sub";

                return (
                  <Button
                    size="sm"
                    key={`sub-${pName}`}
                    className={`uppercase font-bold text-xs px-3 transition-all ${
                      isActive
                        ? "bg-sky-500 text-zinc-950 shadow-md ring-2 ring-sky-400/40 scale-105"
                        : "bg-slate-800/80 text-gray-300 hover:bg-slate-700 hover:text-white"
                    }`}
                    onClick={() => handleProviderSelect(pName, "sub")}
                  >
                    {pName}
                  </Button>
                );
              })}
            </div>
          )}

          {dubProvidersForEp.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Mic className="text-green-400 h-4 w-4 shrink-0" />
              <p className="font-bold text-xs text-gray-300 tracking-wider">
                SERVERS (DUB):
              </p>
              {dubProvidersForEp.map((pName) => {
                const isActive =
                  hasPlayableSources &&
                  effectiveProviderName.toLowerCase() === pName.toLowerCase() &&
                  activeCategory === "dub";

                return (
                  <Button
                    size="sm"
                    key={`dub-${pName}`}
                    className={`uppercase font-bold text-xs px-3 transition-all ${
                      isActive
                        ? "bg-green-600 text-white shadow-md ring-2 ring-green-500/40 scale-105"
                        : "bg-slate-800/80 text-gray-300 hover:bg-slate-700 hover:text-white"
                    }`}
                    onClick={() => handleProviderSelect(pName, "dub")}
                  >
                    {pName}
                  </Button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-sm shrink-0 self-start md:self-auto">
          <div className="flex flex-row items-center space-x-2">
            <Switch
              checked={autoSkip}
              onCheckedChange={(e) => onHandleAutoSkipChange(e)}
              id="auto-skip"
            />
            <p>Auto Skip</p>
          </div>
        </div>
      </div>

      {nextAiring && nextAiring.timeUntilAiring > 0 && (
        <Alert className="border-indigo-800/80 bg-indigo-950/40 text-indigo-200 rounded-xl">
          <AlertCircle className="h-4 w-4 text-indigo-400" />
          <AlertTitle className="font-bold">
            Episode {nextAiring.episode} Airing Soon
          </AlertTitle>
          <AlertDescription className="text-xs text-indigo-200/80 mt-1">
            Next episode airs in{" "}
            {nextAiringDays > 0 ? `${nextAiringDays}d ` : ""}
            {nextAiringHours}h.
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
};

export default VideoPlayerSection;
