/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

// If the loader is already loaded, just stop.
if (!self.define) {
  let registry = {};

  // Used for `eval` and `importScripts` where we can't get script URL by other means.
  // In both cases, it's safe to use a global var because those functions are synchronous.
  let nextDefineUri;

  const singleRequire = (uri, parentUri) => {
    uri = new URL(uri + ".js", parentUri).href;
    return registry[uri] || (
      
        new Promise(resolve => {
          if ("document" in self) {
            const script = document.createElement("script");
            script.src = uri;
            script.onload = resolve;
            document.head.appendChild(script);
          } else {
            nextDefineUri = uri;
            importScripts(uri);
            resolve();
          }
        })
      
      .then(() => {
        let promise = registry[uri];
        if (!promise) {
          throw new Error(`Module ${uri} didn’t register its module`);
        }
        return promise;
      })
    );
  };

  self.define = (depsNames, factory) => {
    const uri = nextDefineUri || ("document" in self ? document.currentScript.src : "") || location.href;
    if (registry[uri]) {
      // Module is already loading or loaded.
      return;
    }
    let exports = {};
    const require = depUri => singleRequire(depUri, uri);
    const specialDeps = {
      module: { uri },
      exports,
      require
    };
    registry[uri] = Promise.all(depsNames.map(
      depName => specialDeps[depName] || require(depName)
    )).then(deps => {
      factory(...deps);
      return exports;
    });
  };
}
define(['./workbox-afac4cd2'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "e53653632a5fe2fabdcbab37259aae66"
  }, {
    "url": "pwa-512x512.png",
    "revision": "166fbbb0f01f9fee7330953d96a5517e"
  }, {
    "url": "pwa-192x192.png",
    "revision": "11adeb29fdfce49137c414ffef37770c"
  }, {
    "url": "index.html",
    "revision": "5338383437412d515747c042e6434a3d"
  }, {
    "url": "icon.svg",
    "revision": "24f0d316bc0d8facec674f6b422c146d"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "67c90e9b92d0bae4c031889198bedb6b"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/index-CV1T--5k.js",
    "revision": null
  }, {
    "url": "assets/index-BNOYmd26.css",
    "revision": null
  }, {
    "url": "assets/aistudio/2026_12_pwa__1__11844b19.html",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "67c90e9b92d0bae4c031889198bedb6b"
  }, {
    "url": "icon.svg",
    "revision": "24f0d316bc0d8facec674f6b422c146d"
  }, {
    "url": "pwa-192x192.png",
    "revision": "11adeb29fdfce49137c414ffef37770c"
  }, {
    "url": "pwa-512x512.png",
    "revision": "166fbbb0f01f9fee7330953d96a5517e"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "e53653632a5fe2fabdcbab37259aae66"
  }, {
    "url": "manifest.webmanifest",
    "revision": "3305bee77b8928eff082e294e8a193f5"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//]
  }));
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "gstatic-fonts-cache",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 10,
      maxAgeSeconds: 31536000
    }), new workbox.CacheableResponsePlugin({
      statuses: [0, 200]
    })]
  }), 'GET');

}));
