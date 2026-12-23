import assert from "node:assert/strict";
import { test } from "node:test";

test("service-worker fetch waits for cache persistence", async () => {
  const original = {
    caches: globalThis.caches,
    fetch: globalThis.fetch,
    location: globalThis.location,
    self: globalThis.self,
  };
  const listeners = {};
  let releaseCache;
  let markCacheStarted;
  const cacheStarted = new Promise((resolve) => {
    markCacheStarted = resolve;
  });
  let cached = false;
  globalThis.location = { origin: "https://example.test" };
  globalThis.self = {
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    clients: { claim: async () => {} },
    skipWaiting() {},
  };
  globalThis.caches = {
    async open() {
      return {
        async match() {
          return null;
        },
        async put() {
          markCacheStarted();
          await new Promise((resolve) => {
            releaseCache = resolve;
          });
          cached = true;
        },
        async keys() {
          return [];
        },
      };
    },
  };
  globalThis.fetch = async () =>
    new Response("ok", { headers: { "content-type": "application/javascript" } });

  try {
    await import(`../sw.js?test=${Date.now()}`);
    let responsePromise;
    listeners.fetch({
      request: {
        method: "GET",
        mode: "same-origin",
        url: "https://example.test/js/app.js?v=1",
      },
      respondWith(promise) {
        responsePromise = promise;
      },
    });
    let settled = false;
    responsePromise.then(() => {
      settled = true;
    });
    await cacheStarted;
    assert.equal(settled, false);
    releaseCache();
    await responsePromise;
    assert.equal(cached, true);
  } finally {
    Object.assign(globalThis, original);
  }
});

test("service-worker activation preserves caches owned by sibling applications", async () => {
  const original = {
    caches: globalThis.caches,
    self: globalThis.self,
  };
  const listeners = {};
  const deleted = [];
  let activation;
  globalThis.self = {
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    clients: { claim: async () => {} },
    skipWaiting() {},
  };
  globalThis.caches = {
    async delete(key) {
      deleted.push(key);
    },
    async keys() {
      return ["rastertrace-v4", "rastertrace-v5", "sibling-app-v1"];
    },
  };

  try {
    await import(`../sw.js?activation-test=${Date.now()}`);
    listeners.activate({
      waitUntil(promise) {
        activation = promise;
      },
    });
    await activation;
    assert.deepEqual(deleted, ["rastertrace-v4", "rastertrace-v5"]);
  } finally {
    Object.assign(globalThis, original);
  }
});

test("older asset response cannot evict a newer cached version", async () => {
  const original = {
    caches: globalThis.caches,
    fetch: globalThis.fetch,
    location: globalThis.location,
    self: globalThis.self,
  };
  const listeners = {};
  const base = "https://example.test/js/app.js";
  const entries = new Map([
    [`${base}?v=3`, new Response("v3")],
    [`${base}?v=legacy`, new Response("legacy")],
    [base, new Response("unversioned")],
  ]);
  const releases = new Map();
  globalThis.location = { origin: "https://example.test" };
  globalThis.self = {
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    clients: { claim: async () => {} },
    skipWaiting() {},
  };
  globalThis.caches = {
    async open() {
      return {
        async match(request) {
          return entries.get(request.url);
        },
        async put(request, response) {
          entries.set(request.url, response);
        },
        async keys() {
          return [...entries.keys()].map((url) => ({ url }));
        },
        async delete(request) {
          return entries.delete(request.url);
        },
      };
    },
  };
  globalThis.fetch = (request) =>
    new Promise((resolve) => {
      releases.set(request.url, resolve);
    });

  try {
    await import(`../sw.js?race-test=${Date.now()}`);
    function request(version) {
      let response;
      listeners.fetch({
        request: { method: "GET", mode: "same-origin", url: `${base}?v=${version}` },
        respondWith(promise) {
          response = promise;
        },
      });
      return response;
    }
    const oldResponse = request(4);
    const newResponse = request(5);
    await Promise.resolve();
    await Promise.resolve();
    releases.get(`${base}?v=5`)(new Response("v5"));
    await newResponse;
    releases.get(`${base}?v=4`)(new Response("v4"));
    await oldResponse;
    assert.deepEqual(
      [...entries.keys()].sort(),
      [`${base}?v=4`, `${base}?v=5`, `${base}?v=legacy`, base].sort(),
    );
  } finally {
    Object.assign(globalThis, original);
  }
});

/** Load a fresh service worker against a fake site and cache. */
async function loadWorker(site, { put } = {}) {
  const original = {
    caches: globalThis.caches,
    fetch: globalThis.fetch,
    location: globalThis.location,
    self: globalThis.self,
  };
  const listeners = {};
  const entries = new Map();
  const urlOf = (request) => (typeof request === "string" ? request : request.url);
  globalThis.location = { origin: "https://example.test" };
  globalThis.self = {
    addEventListener(type, listener) {
      listeners[type] = listener;
    },
    clients: { claim: async () => {} },
    location: { href: "https://example.test/sw.js" },
    skipWaiting() {},
  };
  globalThis.caches = {
    async open() {
      return {
        match: async (request) => entries.get(urlOf(request))?.clone(),
        put: put ?? (async (request, response) => void entries.set(urlOf(request), response)),
        keys: async () => [...entries.keys()].map((url) => ({ url })),
        delete: async (request) => entries.delete(urlOf(request)),
      };
    },
  };
  globalThis.fetch = async (request) => {
    const { pathname, search } = new URL(urlOf(request));
    const body = site[pathname + search];
    if (body === undefined) throw new TypeError(`not served: ${pathname}${search}`);
    return new Response(body);
  };
  await import(`../sw.js?load=${Date.now()}-${Math.random()}`);
  return { listeners, entries, restore: () => Object.assign(globalThis, original) };
}

test("install caches the page and everything it leads to", async () => {
  const { listeners, entries, restore } = await loadWorker({
    "/": '<link href="css/a.css?v=1"><script src="js/app.js?v=2"></script><img src="x.svg?v=9">',
    "/css/a.css?v=1": '.i { --icon: url("../icons/pen.svg"); }',
    "/icons/pen.svg": "<svg/>",
    "/js/app.js?v=2": 'import "./b.js?v=3"; new URL("./worker.js?v=4", import.meta.url);',
    "/js/b.js?v=3": 'import "./app.js?v=2";',
    "/js/worker.js?v=4": 'new URL("../pkg/t_bg.wasm?v=5", import.meta.url)',
    "/pkg/t_bg.wasm?v=5": "wasm",
  });
  try {
    let installed;
    listeners.install({ waitUntil: (promise) => (installed = promise) });
    await installed;
    assert.deepEqual(
      [...entries.keys()].map((url) => url.replace("https://example.test", "")).sort(),
      [
        "/",
        "/css/a.css?v=1",
        "/icons/pen.svg",
        "/js/app.js?v=2",
        "/js/b.js?v=3",
        "/js/worker.js?v=4",
        "/pkg/t_bg.wasm?v=5",
      ],
      "the missing x.svg is skipped, the import cycle ends",
    );
  } finally {
    restore();
  }
});

test("a cache that cannot be written still serves the network response", async () => {
  const { listeners, restore } = await loadWorker(
    { "/": "page", "/js/app.js?v=1": "script" },
    {
      put: async () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    },
  );
  try {
    for (const [mode, path, body] of [
      ["navigate", "/", "page"],
      ["same-origin", "/js/app.js?v=1", "script"],
    ]) {
      let response;
      listeners.fetch({
        request: { method: "GET", mode, url: `https://example.test${path}` },
        respondWith: (promise) => (response = promise),
      });
      assert.equal(await (await response).text(), body);
    }
  } finally {
    restore();
  }
});

test("offline, other addresses of the page open the cached one", async () => {
  const site = { "/": "page" };
  const { listeners, restore } = await loadWorker(site);
  const navigate = (path) => {
    let response;
    listeners.fetch({
      request: { method: "GET", mode: "navigate", url: `https://example.test${path}` },
      respondWith: (promise) => (response = promise),
    });
    return response;
  };
  try {
    let installed;
    listeners.install({ waitUntil: (promise) => (installed = promise) });
    await installed;
    delete site["/"];
    for (const path of ["/", "/index.html", "/?source=bookmark"]) {
      assert.equal(await (await navigate(path)).text(), "page", path);
    }
    await assert.rejects(navigate("/assets/index.html"), /not served/);
  } finally {
    restore();
  }
});

test("a failed eviction still serves the network response", async () => {
  const { listeners, restore } = await loadWorker({ "/js/app.js?v=1": "script" });
  const open = globalThis.caches.open;
  globalThis.caches.open = async () => ({
    ...(await open()),
    keys: async () => {
      throw new Error("blocked");
    },
  });
  try {
    let response;
    listeners.fetch({
      request: { method: "GET", mode: "same-origin", url: "https://example.test/js/app.js?v=1" },
      respondWith: (promise) => (response = promise),
    });
    assert.equal(await (await response).text(), "script");
  } finally {
    restore();
  }
});
