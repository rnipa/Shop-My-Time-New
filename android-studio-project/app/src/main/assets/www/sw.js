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
define(['./workbox-b356a88d'], (function (workbox) { 'use strict';

  self.skipWaiting();
  workbox.clientsClaim();
  /**
   * The precacheAndRoute() method efficiently caches and responds to
   * requests for URLs in the manifest.
   * See https://goo.gl/S9QRab
   */
  workbox.precacheAndRoute([{
    "url": "pwa-maskable-512x512.png",
    "revision": "8bea054c3d3f62bf3ec79e56ef2d90b9"
  }, {
    "url": "pwa-512x512.png",
    "revision": "a3019c2c282960c4cc5cfe5d10bd0ad3"
  }, {
    "url": "pwa-192x192.png",
    "revision": "fd760bac232742f9324ffa9b92c13433"
  }, {
    "url": "index.html",
    "revision": "0d1591a3af4a3da9313d089e8c5202f7"
  }, {
    "url": "icon.svg",
    "revision": "f6f9e5008fb2ba7ead3ccce7ea4917dd"
  }, {
    "url": "apple-touch-icon.png",
    "revision": "60a87dc70b76778261cd268de36c3bb4"
  }, {
    "url": "assets/workbox-window.prod.es5-Bd17z0YL.js",
    "revision": null
  }, {
    "url": "assets/index-CZB-Q-xU.js",
    "revision": null
  }, {
    "url": "assets/index-BsnL2q9W.css",
    "revision": null
  }, {
    "url": "assets/face-api.esm-Cnb0u9yc.js",
    "revision": null
  }, {
    "url": "apple-touch-icon.png",
    "revision": "60a87dc70b76778261cd268de36c3bb4"
  }, {
    "url": "icon.svg",
    "revision": "f6f9e5008fb2ba7ead3ccce7ea4917dd"
  }, {
    "url": "pwa-192x192.png",
    "revision": "fd760bac232742f9324ffa9b92c13433"
  }, {
    "url": "pwa-512x512.png",
    "revision": "a3019c2c282960c4cc5cfe5d10bd0ad3"
  }, {
    "url": "pwa-maskable-512x512.png",
    "revision": "8bea054c3d3f62bf3ec79e56ef2d90b9"
  }, {
    "url": "manifest.webmanifest",
    "revision": "f7da27c99509ad8f9f7b5ff5683203b8"
  }], {});
  workbox.cleanupOutdatedCaches();
  workbox.registerRoute(new workbox.NavigationRoute(workbox.createHandlerBoundToURL("index.html"), {
    denylist: [/^\/api\//, /^\/downloads\//, /^\/models\//]
  }));
  workbox.registerRoute(/^\/api\//, new workbox.NetworkOnly(), 'GET');
  workbox.registerRoute(/\/models\/.*/i, new workbox.CacheFirst({
    "cacheName": "stm-face-models-v1",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 16,
      maxAgeSeconds: 15552000
    })]
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.googleapis\.com\/.*/i, new workbox.StaleWhileRevalidate({
    "cacheName": "google-fonts-stylesheets",
    plugins: []
  }), 'GET');
  workbox.registerRoute(/^https:\/\/fonts\.gstatic\.com\/.*/i, new workbox.CacheFirst({
    "cacheName": "google-fonts-webfonts",
    plugins: [new workbox.ExpirationPlugin({
      maxEntries: 20,
      maxAgeSeconds: 31536000
    })]
  }), 'GET');

}));
