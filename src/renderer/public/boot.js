// Runs before first paint: applies the saved theme and language so the page never flashes the wrong one.
(function () {
  try {
    var saved = JSON.parse(localStorage.getItem('starmap.settings') || '{}');
    var theme = saved.theme || 'light';
    if (theme !== 'light' && theme !== 'dark') {
      theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = theme;
    var lang = saved.lang;
    if (lang !== 'zh-TW' && lang !== 'en') {
      lang = (navigator.language || '').toLowerCase().indexOf('zh') === 0 ? 'zh-TW' : 'en';
    }
    document.documentElement.lang = lang === 'zh-TW' ? 'zh-Hant-TW' : 'en';
  } catch (err) {
    document.documentElement.dataset.theme = 'light';
  }
})();
