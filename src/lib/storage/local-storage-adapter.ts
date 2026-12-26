import { StorageAdapter } from '@/lib/storage/storage-adapter';

class LocalStorageAdapter implements StorageAdapter {
  private memoryFallback = new Map<string, string>();

  get isAvailable(): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const testKey = '__pc_probe__';
      window.localStorage.setItem(testKey, '1');
      window.localStorage.removeItem(testKey);
      return true;
    } catch {
      return false;
    }
  }

  get<T>(key: string): T | null {
    if (typeof window === 'undefined') return null;
    try {
      const raw = this.isAvailable
        ? window.localStorage.getItem(key)
        : (this.memoryFallback.get(key) ?? null);
      if (raw === null) return null;
      return JSON.parse(raw) as T;
    } catch {
      // Corrupted JSON entry — clear it cleanly so callers can recover/reseed.
      this.remove(key);
      return null;
    }
  }

  set<T>(key: string, value: T): boolean {
    if (typeof window === 'undefined') return false;
    try {
      const serialized = JSON.stringify(value);
      if (this.isAvailable) {
        window.localStorage.setItem(key, serialized);
      } else {
        this.memoryFallback.set(key, serialized);
      }
      return true;
    } catch (error) {
      console.error(`[PharmaComply Storage] Failed to write key "${key}"`, error);
      return false;
    }
  }

  remove(key: string): void {
    if (typeof window === 'undefined') return;
    try {
      if (this.isAvailable) {
        window.localStorage.removeItem(key);
      } else {
        this.memoryFallback.delete(key);
      }
    } catch {
      // Ignore removal errors
    }
  }

  clearByPrefix(prefix: string): void {
    if (typeof window === 'undefined') return;
    try {
      if (this.isAvailable) {
        const keysToRemove: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (key && key.startsWith(prefix)) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => window.localStorage.removeItem(k));
      } else {
        Array.from(this.memoryFallback.keys())
          .filter((k) => k.startsWith(prefix))
          .forEach((k) => this.memoryFallback.delete(k));
      }
    } catch {
      // Ignore clear errors
    }
  }
}

export const storageAdapter: StorageAdapter = new LocalStorageAdapter();
