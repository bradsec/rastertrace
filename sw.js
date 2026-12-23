// rastertrace service worker: the app is fully static and client-side,
// so offline is just caching. Assets are immutable (cache-busted with
// ?v=NN), navigations and package.json are network-first so updates
// still land on the next online load.
const CACHE = "rastertrace-v6";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(precache().catch(() => {}));
});

// The first visit loads the page before this worker controls it, so fetch
// the page and every versioned asset it leads to, following the ?v= URLs in
// each script and stylesheet plus the images stylesheets name.
async function precache() {
  const cache = await caches.open(CACHE);
  const page = new URL("./", self.location.href).href;
  await networkFirst(new Request(page));
  const seen = new Set([page]);
  let queue = [page];
  while (queue.length) {
    const found = await Promise.all(
      queue.map(async (url) => {
        if (url !== page) await cacheFirst(new Request(url)).catch(() => {});
        if (url !== page && !/\.(?:js|css)\?/.test(url)) return [];
        const text = await (await cache.match(url))?.text();
        const links = (text ?? "").matchAll(
          /["'(]([\w./-]+\?v=\d+)["')]|url\(["']?([\w./-]+\.svg)["']?\)/g,
        );
        return [...links].map((link) => new URL(link[1] ?? link[2], url).href);
      }),
    );
    queue = [...new Set(found.flat())].filter((url) => !seen.has(url));
    for (const url of queue) seen.add(url);
  }
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("rastertrace-") && key !== CACHE)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

// A full or blocked cache must not cost the page a response it already has.
async function store(cache, request, response) {
  try {
    await cache.put(request, response.clone());
    return true;
  } catch {
    return false;
  }
}

// Install caches the page as "/"; "/index.html" and "/?query" are the same page.
async function cachedPage(cache, request) {
  const page = new URL("./", self.location.href);
  const { pathname } = new URL(request.url);
  if (pathname !== page.pathname && pathname !== `${page.pathname}index.html`) return undefined;
  return cache.match(page.href);
}

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await store(cache, request, response);
    return response;
  } catch (err) {
    const hit = (await cache.match(request)) ?? (await cachedPage(cache, request));
    if (hit) return hit;
    throw err;
  }
}

async function evictOlder(cache, url) {
  const version = url.searchParams.get("v");
  if (!version || !/^\d+$/.test(version)) return;
  const staleEntries = [];
  for (const cached of await cache.keys()) {
    const cachedUrl = new URL(cached.url);
    const cachedVersion = cachedUrl.searchParams.get("v");
    // An older response may finish last, so only newer versions evict older ones.
    if (
      cachedUrl.pathname === url.pathname &&
      cachedVersion &&
      /^\d+$/.test(cachedVersion) &&
      BigInt(cachedVersion) < BigInt(version)
    ) {
      staleEntries.push(cache.delete(cached));
    }
  }
  await Promise.all(staleEntries);
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  // Never cache an HTML body under an asset URL: the host serves
  // index.html with a 200 for paths that do not exist yet, so a request
  // racing a deploy would otherwise pin that fallback page under a
  // script URL forever and break every later load.
  const isHtmlFallback = (response.headers.get("content-type") || "").includes("text/html");
  if (response.ok && !isHtmlFallback) {
    if (!(await store(cache, request, response))) return response;
    await evictOlder(cache, new URL(request.url)).catch(() => {});
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== location.origin) return;
  if (request.mode === "navigate" || url.pathname.endsWith("/package.json")) {
    event.respondWith(networkFirst(request));
  } else {
    event.respondWith(cacheFirst(request));
  }
});
