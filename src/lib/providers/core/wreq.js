const sessions = new Map();

function sessionKey(name, browser, os) {
  return `${name}:${browser}:${os}`;
}

async function getSession(name, browser, os) {
  const key = sessionKey(name, browser, os);
  let current = sessions.get(key);
  if (!current) {
    current = import("wreq-js")
      .then(({ createSession }) => createSession({ browser, os }))
      .catch((error) => {
        sessions.delete(key);
        throw error;
      });
    sessions.set(key, current);
  }
  return current;
}

export async function resetWreqSession(name = "default", browser = "chrome_149", os = "windows") {
  const key = sessionKey(name, browser, os);
  const current = sessions.get(key);
  sessions.delete(key);
  if (current) {
    try {
      const client = await current;
      await client.close();
    } catch {
      // ignore
    }
  }
}

function raceTimeout(promise, timeoutMs) {
  if (!timeoutMs || timeoutMs <= 0) return promise;
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timer));
}

export async function wreqFetch(url, options = {}) {
  const {
    session = "default",
    browser = "chrome_149",
    os = "windows",
    warm = [],
    timeoutMs = 7000,
    ...request
  } = options;

  const client = await getSession(session, browser, os);
  for (const item of warm) {
    await raceTimeout(
      client.fetch(item.url, {
        method: item.method ?? "GET",
        headers: item.headers,
        body: item.body,
        redirect: item.redirect ?? "follow",
      }),
      timeoutMs,
    );
  }
  return raceTimeout(client.fetch(url, request), timeoutMs);
}

export async function closeWreqSessions() {
  const active = [...sessions.values()];
  sessions.clear();
  await Promise.all(active.map(async (current) => {
    const client = await current;
    await client.close();
  }));
}
