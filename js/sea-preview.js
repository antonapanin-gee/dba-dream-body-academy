(() => {
  if (!window.DBA_FEATURES?.seaPreview || !window.DBA_FEATURES.siteDesignV154) return;
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = './assets/sea-preview.css?v=1.54.2';
  document.head.append(css);
  document.documentElement.classList.add('sea');
})();
