// Runs independently of the module graph, so import errors cannot strand the loading screen.
(() => {
  let complete = false;
  let timeout;
  function showFailure(detail) {
    if (complete || window.__campus) return;
    const overlay = document.getElementById('error');
    const text = document.getElementById('error-text');
    if (!overlay || !text) return;
    document.getElementById('loading')?.classList.add('hidden');
    text.dataset.nameEn = 'The campus guide could not start. Please press Retry to try again.';
    text.dataset.nameAr = 'تعذّر بدء تشغيل الخريطة. اضغط Retry لإعادة المحاولة.';
    text.textContent = document.documentElement.lang === 'en' ? text.dataset.nameEn : text.dataset.nameAr;
    overlay.classList.remove('hidden');
    console.error('[EPNU startup]', detail);
  }
  window.addEventListener('error', event => {
    const scriptFailure = event.target?.tagName === 'SCRIPT';
    if (scriptFailure || event.error || event.message) showFailure(event.message || 'A required script did not load.');
  }, true);
  window.addEventListener('unhandledrejection', event => showFailure(event.reason?.message || String(event.reason)));
  // A handled startup failure already has a specific, actionable message. Do not overwrite it after 45s.
  window.addEventListener('campus:startup-failed', () => {
    complete = true;
    clearTimeout(timeout);
  }, { once: true });
  window.addEventListener('campus:ready', () => {
    complete = true;
    clearTimeout(timeout);
    document.getElementById('error')?.classList.add('hidden');
    document.getElementById('loading')?.classList.add('hidden');
  }, { once: true });
  function init() {
    // These retry handlers also work when app.js itself could not be imported.
    document.getElementById('btn-retry')?.addEventListener('click', () => location.reload());
    document.getElementById('btn-retry-lite')?.addEventListener('click', () => {
      const url = new URL(location.href);
      url.searchParams.set('quality', 'lite');
      location.href = url.toString();
    });
    const external = document.getElementById('btn-open-tab');
    if (external) external.href = location.href;
    if (!complete) timeout = setTimeout(() => showFailure('Startup took longer than 45 seconds.'), 45000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
