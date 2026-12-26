import {
  AuditRepository,
  LogAuditInput,
} from '@/lib/repositories/interfaces/audit-repository';
import { storageAdapter } from '@/lib/storage/local-storage-adapter';
import { STORAGE_KEYS } from '@/lib/storage/storage-adapter';
import { AuditLog } from '@/lib/types';
import { generateId } from '@/lib/utils';

const MAX_AUDIT_ENTRIES = 300;

export class LocalAuditRepository implements AuditRepository {
  private readAll(): AuditLog[] {
    return storageAdapter.get<AuditLog[]>(STORAGE_KEYS.audit) ?? [];
  }

  private writeAll(items: AuditLog[]): void {
    storageAdapter.set(STORAGE_KEYS.audit, items.slice(0, MAX_AUDIT_ENTRIES));
  }

  async listAll(): Promise<AuditLog[]> {
    return [...this.readAll()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async listByPharmacy(pharmacyId: string): Promise<AuditLog[]> {
    return this.readAll()
      .filter((log) => log.pharmacyId === pharmacyId)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }

  async log(input: LogAuditInput): Promise<AuditLog> {
    const items = this.readAll();
    const entry: AuditLog = {
      id: generateId('aud'),
      pharmacyId: input.pharmacyId,
      actorId: input.actor.id,
      actorName: input.actor.name,
      actorEmail: input.actor.email,
      actorRole: input.actor.role,
      action: input.action,
      module: input.module,
      entityType: input.entityType,
      entityId: input.entityId,
      summary: input.summary,
      previousValue: input.previousValue ?? null,
      newValue: input.newValue ?? null,
      createdAt: new Date().toISOString(),
    };
    this.writeAll([entry, ...items]);
    return entry;
  }
}
