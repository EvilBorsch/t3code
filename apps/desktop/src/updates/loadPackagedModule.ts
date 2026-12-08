/**
 * Hot bundles run outside `app.asar` where `boot.ts` only patches CommonJS resolution, so ESM
 * `import()` misses packaged native modules; fall back to `require()` only if `dynamicImport` fails.
 */
export async function loadPackagedModule<T>(
  specifier: string,
  dynamicImport: () => Promise<T>,
  cjsRequire: ((id: string) => unknown) | undefined = typeof require === "function"
    ? require
    : undefined,
): Promise<T> {
  try {
    return await dynamicImport();
  } catch (error) {
    if (cjsRequire !== undefined) {
      try {
        return cjsRequire(specifier) as T;
      } catch {
        // Re-throw the original dynamic import error when neither loader can resolve the module.
      }
    }
    throw error;
  }
}
