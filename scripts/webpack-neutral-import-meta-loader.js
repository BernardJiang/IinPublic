/**
 * Webpack loader for MapLibre's main ESM file (node_modules/maplibre-gl/dist/maplibre-gl.mjs).
 *
 * Webpack resolves `import.meta.url` at build time to the module's absolute file:// path on the
 * build machine, which then ships inside the app and the website (it named the builder's home
 * folder). MapLibre only uses it as a fallback base for its worker URL; the app always passes an
 * absolute worker URL (src/web/ui/maplibre-loader.ts → setWorkerUrl), and a file:// value already
 * made the fallback return an empty string. A neutral file:// constant keeps that behaviour
 * without the build path.
 */
module.exports = function neutralImportMetaLoader(source) {
  return source.replace(/\bimport\.meta\.url\b/g, JSON.stringify('file:///maplibre-gl.mjs'));
};
