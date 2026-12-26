(function () {
  // Start a shared browser/Electron/Android timeline before the deferred application bundle is
  // downloaded or evaluated. Keep this external: the production CSP deliberately blocks inline
  // scripts in every native shell.
  var at = performance.now();
  window.__iinpublicStartupMetrics = { version: 1, host: {}, phases: { htmlParsed: at } };
  try {
    performance.mark('iinpublic:htmlParsed', { startTime: at });
  } catch (error) {
    try { performance.mark('iinpublic:htmlParsed'); } catch (ignored) {}
  }

  // Apply the saved scheme before first paint. Mirrors ui-settings-storage.ts's accepted values.
  try {
    var scheme = localStorage.getItem('iinpublic_color_scheme');
    if (
      scheme === 'goldenHour' ||
      scheme === 'plainWhite' ||
      scheme === 'tropicalForest' ||
      scheme === 'snowMountain' ||
      scheme === 'beachSunset'
    ) {
      document.documentElement.setAttribute('data-color-scheme', scheme);
    }
    if (localStorage.getItem('iinpublic_text_color') === 'classic') document.documentElement.setAttribute('data-text-color', 'classic');
  } catch (error) {}

  // The picture on the first paint: my last map view, else my part of the world, where the map's own
  // picture will stand (map-view-cover.ts: same key, same centre).
  try {
    var root = document.documentElement.style;
    var view = JSON.parse(localStorage.getItem('iinpublic_map_view') || 'null');
    if (view && view.v === 1 && /^data:image\/[a-z]+;base64,[A-Za-z0-9+/=]+$/.test(view.picture)) {
      root.setProperty('--start-picture', 'url("' + view.picture + '")');
      root.setProperty('--start-size', 'cover');
    } else {
      var longitude = -new Date().getTimezoneOffset() / 4;
      root.setProperty('--start-position', 'calc(50vw - ' + (0.5 + longitude / 360) * 1024 + 'px) min(0px, calc(50vh - 438px))');
    }
  } catch (error) {}
})();
