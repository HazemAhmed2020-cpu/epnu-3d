// Share existing static JSON within this page only. No persistent cache or update protocol.
// The first consumer revalidates the existing URL; later/concurrent consumers reuse its data.
const loads = new Map();

export function loadStaticJSON(path) {
  const url = new URL(path, document.baseURI);
  url.hash = ''; // A fragment never changes the fetched resource; preserve query/version strings.
  const key = url.href;
  if (loads.has(key)) return loads.get(key);

  const pending = fetch(key, { cache: 'no-cache' })
    .then(response => {
      if (!response.ok) {
        const error = new Error(`${url.pathname}: ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return response.json();
    })
    .catch(error => {
      // A failed fetch/parse must not poison the page's future retries.
      if (loads.get(key) === pending) loads.delete(key);
      throw error;
    });
  loads.set(key, pending);
  return pending;
}
