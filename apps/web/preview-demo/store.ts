/**
 * DEMO ONLY — the preview's made-up data lives in memory and, so a jump between
 * the staff app and the public pages keeps what was just done, in this browser
 * tab's sessionStorage (gone when the tab closes; "Opnieuw beginnen" in the
 * banner clears it). Nothing is sent anywhere.
 */

const KEY = 'guestit.preview-demo.v2';

const registry = new Map<string, unknown>();

function read(): Record<string, unknown> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) ?? '{}') as Record<string, unknown>;
  } catch {
    return {};
  }
}

const loaded = read();

/**
 * A state container: the saved one of this tab, or a fresh one. Change it in
 * place (push, assign properties); never replace the container itself.
 */
export function persisted<T extends object>(name: string, init: () => T): T {
  const value = (loaded[name] as T | undefined) ?? init();
  registry.set(name, value);
  return value;
}

/** Saves every container (after each change the shim answers). */
export function saveAll(): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(registry)));
  } catch {
    // A full or blocked storage only means the next page starts fresh.
  }
}

/** Forgets everything and starts again from the made-up starting data. */
export function resetAll(): void {
  sessionStorage.removeItem(KEY);
  location.reload();
}
