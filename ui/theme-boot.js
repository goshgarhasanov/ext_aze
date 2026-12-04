// Runs before CSS paints to avoid a light flash in dark mode.
(function () {
  try {
    var t = localStorage.getItem('ext_aze.theme');
    if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
  } catch (e) { /* storage unavailable */ }
})();
