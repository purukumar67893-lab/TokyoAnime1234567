export async function detectLocalProxy(): Promise<boolean> {
  return false;
}

export function isLocalProxyActive(): boolean {
  return false;
}

export async function resolveApiEndpoint(path: string): Promise<string> {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `/api${cleanPath}`;
}

export function buildStreamProxyUrl(options: {
  url: string;
  referer?: string;
  headers?: Record<string, string>;
  playlistKey?: string;
}): string {
  const params = new URLSearchParams();
  params.set("url", options.url);
  if (options.referer) {
    params.set("referer", options.referer);
  }
  if (options.headers && Object.keys(options.headers).length > 0) {
    params.set("headers", JSON.stringify(options.headers));
  }
  if (options.playlistKey) {
    params.set("playlist_key", options.playlistKey);
  }
  return `/api/proxy?${params.toString()}`;
}
