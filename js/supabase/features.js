// @ts-check
// Reads the feature flags of js/features.js from ES modules (and tests). A flag
// that is missing counts as off, so a page without js/features.js hides nothing new.

/**
 * @param {string} name
 * @param {any} [flags] defaults to globalThis.DBA_FEATURES
 */
export function featureOn(name, flags = /** @type {any} */ (globalThis).DBA_FEATURES) {
  return !!flags && flags[name] === true;
}
