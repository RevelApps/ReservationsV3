import { Injectable } from '@nestjs/common';

/**
 * A small in-process cache of computed availability (block B14). An entry is
 * used only when the location's fingerprint is unchanged
 * (`availabilityFingerprint`), so every mutation that touches capacity
 * invalidates it on the next read, on every API instance. Never
 * authoritative: nothing is ever confirmed from it (decision T11). Bounded;
 * the oldest entry goes first.
 */
@Injectable()
export class AvailabilityCache {
  private readonly entries = new Map<string, { fingerprint: string; value: unknown }>();
  maxEntries = 2000;

  get<T>(key: string, fingerprint: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.fingerprint !== fingerprint) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set(key: string, fingerprint: string, value: unknown): void {
    this.entries.delete(key);
    this.entries.set(key, { fingerprint, value });
    while (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value!);
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
