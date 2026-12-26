import { AuditActor, AuditLog, AuditModule } from '@/lib/types';

export interface LogAuditInput {
  pharmacyId: string | null;
  actor: AuditActor;
  action: string;
  module: AuditModule;
  entityType: string;
  entityId: string;
  summary: string;
  previousValue?: Record<string, unknown> | null;
  newValue?: Record<string, unknown> | null;
}

export interface AuditRepository {
  listAll(): Promise<AuditLog[]>;
  listByPharmacy(pharmacyId: string): Promise<AuditLog[]>;
  log(input: LogAuditInput): Promise<AuditLog>;
}
