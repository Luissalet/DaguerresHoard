(() => {
  const module = document.currentScript.dataset.module;
  const prefix = '/' + module;
  document.documentElement.dataset.theme=localStorage.getItem('daguerre-theme')||'dark';
  function scoped(input) {
    const url = new URL(input, location.href);
    if (url.origin === location.origin && (/^\/(api|assets|static|_hoard)\//.test(url.pathname) || url.pathname === '/openapi.json')) url.pathname = prefix + url.pathname;
    return url.href;
  }
  const fetchNative = window.fetch.bind(window);
  const RequestNative = window.Request;
  window.fetch = (input, init) => fetchNative(input instanceof RequestNative
    ? new RequestNative(scoped(input.url), input) : scoped(String(input)), init);
  const EventSourceNative = window.EventSource;
  if (EventSourceNative) window.EventSource = class extends EventSourceNative {
    constructor(url, options) { super(scoped(String(url)), options); }
  };
  document.addEventListener('DOMContentLoaded', () => {
    const links = document.querySelectorAll('.studio-owner a');
    if (links.length < 4) return;
    function setLanguage() {
      const spanish = document.documentElement.lang.toLowerCase().startsWith('es');
      links[1].textContent = spanish ? 'Fotos' : 'Photos';
      links[3].textContent = spanish ? 'Proyectos y módulos' : 'Projects and modules';
    }
    setLanguage();
    new MutationObserver(setLanguage).observe(document.documentElement, {
      attributes: true, attributeFilter: ['lang'],
    });
  });
  // Native clients are rebuilt with prefixed API/media literals as well. This
  // wrapper also covers the unchanged common copilot's runtime requests.
})();
