// Reaching the Android app's modules by Metro module ID (docs/android.md). Each app build has its
// own key and table entry, but a new build usually keeps the IDs of the one before (0.15.4 kept
// every ID of 0.15.3). So a build missing from a table gets the newest entry, and every module
// is checked by its exports before use: a module that fails the check turns off only the feature
// that needs it, and nothing in it is called.

/**
 * The table's entry for this build. A build not in the table, or no key at all, gets the newest
 * entry (the last one written), whose modules the caller must check by shape before use.
 */
export function modulesForBuild<T>(table: Record<string, T>, key: string | null): T | undefined {
  if (key !== null && Object.prototype.hasOwnProperty.call(table, key)) return table[key];
  const entries = Object.values(table);
  return entries[entries.length - 1];
}

type ErrorHandler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler?: () => ErrorHandler | undefined;
  setGlobalHandler?: (handler: ErrorHandler) => void;
}

/**
 * The exports of the app's module with this ID, or undefined when it cannot be had. Metro's `__r`
 * runs a module's code on first use and, outside another module's load, hands a throw to
 * `ErrorUtils.reportFatalError`, which closes the app. An ID taken from another build may name a
 * module that has not run yet, or none, so for that call the fatal handler only records the throw.
 */
export function guardedRequire(id: number): Record<string, unknown> | undefined {
  const requireModule = Reflect.get(globalThis, "__r") as ((id: number) => unknown) | undefined;
  if (typeof requireModule !== "function") return undefined;
  const errorUtils = Reflect.get(globalThis, "ErrorUtils") as ErrorUtilsLike | undefined;
  const previous = errorUtils?.getGlobalHandler?.();
  const setHandler = errorUtils?.setGlobalHandler;
  let failed = false;
  const record: ErrorHandler = () => {
    failed = true;
  };
  const swapped = typeof previous === "function" && typeof setHandler === "function";
  if (swapped) setHandler.call(errorUtils, record);
  try {
    const exports = requireModule(id);
    if (failed || exports === null) return undefined;
    return typeof exports === "object" || typeof exports === "function"
      ? (exports as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  } finally {
    // A module that set its own handler while it loaded keeps it.
    if (swapped && errorUtils?.getGlobalHandler?.() === record)
      setHandler.call(errorUtils, previous);
  }
}
