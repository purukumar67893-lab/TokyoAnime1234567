const resolvedHost =
  process.env.DOMAIN_URL ||
  process.env.VERCEL_PROJECT_PRODUCTION_URL ||
  process.env.VERCEL_URL ||
  "localhost:3000";

const isLocalHost =
  resolvedHost.startsWith("localhost") ||
  resolvedHost.startsWith("127.0.0.1");

export const DOMAIN_URI = resolvedHost.startsWith("http")
  ? resolvedHost
  : `${isLocalHost ? "http" : "https"}://${resolvedHost}`;

export const BASE_URI = DOMAIN_URI + "/api";
export const NEWS_URI = DOMAIN_URI + "/api/news/ann";
export const WAIFU_URI = "https://api.waifu.pics";
export const TMDB_URI = "https://api.themoviedb.org/3";
