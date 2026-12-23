const CACHE_NAME = 'academicpulse-v1.2.04';

const STATIC_ASSETS = [
    'index.html',
    'style.css?v=27',
    'app.js?v=127',
    'auth.js?v=16',
    'export.js?v=15',
    'manifest.json?v=21',
    'icon.svg'
];

self.addEventListener('install', (event) => {
    self.skipWaiting();
    event.waitUntil(
        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(STATIC_ASSETS).catch(err => console.warn('Static assets cache warning:', err)))
    );
});

self.addEventListener('activate', (event) => {
    // Chain both operations into a single waitUntil so clients.claim() is guaranteed
    event.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const url = new URL(event.request.url);

    // Ignore non-GET and extension requests
    if (event.request.method !== 'GET' || url.protocol === 'chrome-extension:') return;

    // Never cache version check endpoint (uses unique ?t= timestamps)
    if (url.pathname.endsWith('version.json')) {
        event.respondWith(
            fetch(event.request).catch(() => new Response('{"error":"offline"}', {
                status: 503,
                headers: { 'Content-Type': 'application/json' }
            }))
        );
        return;
    }

    // Network First for HTML / navigation requests so updates to index.html arrive immediately
    const isNavigation = event.request.mode === 'navigate'
        || url.pathname.endsWith('/index.html')
        || url.pathname === '/'
        || url.pathname.endsWith('/')
        || event.request.headers.get('accept')?.includes('text/html');

    if (isNavigation) {
        event.respondWith(
            fetch(event.request)
                .then(response => {
                    if (response && response.ok && response.type === 'basic') {
                        const responseClone = response.clone();
                        caches.open(CACHE_NAME).then(cache => {
                            cache.put('index.html', responseClone);
                        });
                    }
                    return response;
                })
                .catch(() => caches.match(event.request).then(r => r || caches.match('index.html')))
        );
        return;
    }

    // Cache First for versioned static assets — match by pathname + search
    const fullPath = url.pathname + url.search;
    const isStaticAsset = STATIC_ASSETS.some(asset => {
        if (asset === 'index.html') return false;
        return fullPath.endsWith(asset) || url.pathname.endsWith(asset.split('?')[0]);
    });

    if (isStaticAsset) {
        event.respondWith(
            caches.match(event.request).then(response => {
                return response || fetch(event.request).then(fetchRes => {
                    if (fetchRes && fetchRes.ok && (fetchRes.type === 'basic' || fetchRes.type === 'default')) {
                        const resClone = fetchRes.clone();
                        caches.open(CACHE_NAME).then(cache => {
                            cache.put(event.request, resClone);
                        });
                    }
                    return fetchRes;
                }).catch(() => {
                    // Fallback to cache without query string if versioned fetch fails offline
                    return caches.match(url.pathname);
                });
            })
        );
        return;
    }

    // Network First for all other requests (APIs, dynamic data)
    event.respondWith(
        fetch(event.request)
            .then(response => {
                // Clone and cache successful GET responses
                if (response && response.ok && response.type === 'basic') {
                    const responseClone = response.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(event.request, responseClone);
                    });
                }
                return response;
            })
            .catch(() => {
                // Offline fallback: try cache
                return caches.match(event.request).then(cachedResponse => {
                    if (cachedResponse) return cachedResponse;
                    return new Response('Network error occurred', {
                        status: 408,
                        headers: { 'Content-Type': 'text/plain' }
                    });
                });
            })
    );
});

// Handle update activation requests from the application
self.addEventListener('message', (event) => {
    if (event.data && (event.data.action === 'skipWaiting' || event.data.type === 'SKIP_WAITING')) {
        self.skipWaiting();
    }
});
