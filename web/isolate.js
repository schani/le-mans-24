// Browsers allow shared memory only if the web server sends two headers with the page. Where it does not (GitHub Pages cannot), a service worker (headers.js) adds them. It works from the next time on that the page is loaded, so the page loads itself again, once.
const TRIED = 'le-mans-headers';
try {
  if (self.crossOriginIsolated) sessionStorage.removeItem(TRIED);
  else if (navigator.serviceWorker && !sessionStorage.getItem(TRIED)) { await navigator.serviceWorker.register(new URL('headers.js', import.meta.url)); await navigator.serviceWorker.ready; sessionStorage.setItem(TRIED, '1'); location.reload(); await new Promise(() => {}); }
} catch (e) { console.warn('No shared memory: ' + e.message); }
