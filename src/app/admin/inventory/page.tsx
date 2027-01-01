"use client";

import {
  ChangeEvent,
  FormEvent,
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Globe,
  Info,
  Package,
  Plus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { AnimatedNumber } from "@/components/animated-number";
import { useWorkspace } from "@/components/auth-provider";
import { InventoryImportModal } from "@/components/inventory-import-modal";
import { PermissionGuard } from "@/components/permission-guard";
import { useToast } from "@/components/toast-provider";
import {
  Badge,
  Btn,
  Card,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  LoadingState,
  Modal,
  Select,
  Switch,
  Title,
} from "@/components/ui";
import {
  CSV_TEMPLATE_COLUMNS,
  CsvParseResult,
  CsvRowStatus,
  downloadInventoryCsvTemplate,
  exportInventoryCsvWithPermission,
  parseAndValidateInventoryCsv,
} from "@/lib/inventory-csv";
import { repositories } from "@/lib/repositories";
import { BulkImportResult } from "@/lib/repositories/interfaces/medicine-repository";
import {
  Medicine,
  MedicineAvailability,
  MedicineBatch,
  MedicineWithBatches,
} from "@/lib/types";
import {
  aggregateMedicineWithBatches,
  daysUntil,
  formatAvailability,
  formatDate,
} from "@/lib/utils";
import { validateMedicineFormInput } from "@/lib/validation/schemas";

const PAGE_SIZE = 10;

const STOCK_UNITS = [
  "Strips",
  "Tablets",
  "Capsules",
  "Bottles",
  "Boxes",
  "Pieces",
  "Units",
];

const DEFAULT_CATEGORIES = [
  "Analgesic",
  "Antibiotic",
  "Antidiabetic",
  "Antihistamine",
  "Cardiovascular",
  "Electrolyte",
  "Gastrointestinal",
  "Respiratory",
  "Supplement",
  "General",
];

function normalizeUnit(unit?: string): string {
  if (!unit) return "Strips";
  const found = STOCK_UNITS.find(
    (u) => u.toLowerCase() === unit.trim().toLowerCase(),
  );
  return found ?? unit;
}

interface MedicineFormState {
  name: string;
  stock: string;
  unit: string;
  isPublic: boolean;
  manufacturer: string;
  batchNumber: string;
  expiryDate: string;
  genericName: string;
  brand: string;
  category: string;
  lowStockThreshold: string;
  ptr: string;
  ptc: string;
}

const emptyForm = (): MedicineFormState => ({
  name: "",
  stock: "0",
  unit: "Strips",
  isPublic: true,
  manufacturer: "",
  batchNumber: "",
  expiryDate: "",
  genericName: "",
  brand: "",
  category: "General",
  lowStockThreshold: "5",
  ptr: "",
  ptc: "",
});

function InventoryContent() {
  const toast = useToast();
  const searchParams = useSearchParams();
  const handledQueryRef = useRef<string | null>(null);
  const {
    session,
    activePharmacy,
    activePharmacyId,
    permissions,
    can,
    isRealSuperAdmin,
    logAction,
    dataRevision,
  } = useWorkspace();

  const [loading, setLoading] = useState(true);
  const [rawMedicines, setRawMedicines] = useState<Medicine[]>([]);
  const [allBatches, setAllBatches] = useState<MedicineBatch[]>([]);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | MedicineAvailability
  >("all");
  const [publicationFilter, setPublicationFilter] = useState<
    "all" | "published" | "unpublished"
  >("all");
  const [page, setPage] = useState(1);
  const [expandedIds, setExpandedIds] = useState<string[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [stockPublicationActive, setStockPublicationActive] = useState<
    boolean | null
  >(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [bulkPubAction, setBulkPubAction] = useState<null | {
    scope: "selected" | "all_unpublished" | "all_published";
    isPublished: boolean;
    count: number;
    title: string;
    message: string;
    confirmLabel: string;
  }>(null);
  const [bulkPublishing, setBulkPublishing] = useState(false);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  // Unified simplified Add / Edit Medicine modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MedicineWithBatches | null>(null);
  const [additionalOpen, setAdditionalOpen] = useState(false); // Always collapsed by default
  const [form, setForm] = useState<MedicineFormState>(emptyForm());
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);

  // Delete confirmation
  const [deleteTarget, setDeleteTarget] = useState<MedicineWithBatches | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);

  // Export menu
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement>(null);

  // Import CSV modal
  const [importOpen, setImportOpen] = useState(false);
  const [importFileName, setImportFileName] = useState("");
  const [importPreview, setImportPreview] = useState<CsvParseResult | null>(
    null,
  );
  const [importTab, setImportTab] = useState<"all" | CsvRowStatus>("all");
  const [importing, setImporting] = useState(false);
  const [importSummary, setImportSummary] = useState<BulkImportResult | null>(
    null,
  );
  const [csvPublishChoice, setCsvPublishChoice] = useState<"yes" | "no" | null>(
    null,
  );
  const fileInputRef = useRef<HTMLInputElement>(null);

  const canCreate = can("inventory.create");
  const canUpdate = can("inventory.update");
  const canDelete = can("inventory.delete");
  const canImport = can("inventory.import");
  const canExport = can("inventory.export");

  // Source of truth: registered pharmacy_type from Supabase / pharmacy record.
  // Individual medicines cannot change the registered pharmacy type.
  const registeredPharmacyType: "retail" | "hospital" =
    activePharmacy?.pharmacyType === "hospital" ? "hospital" : "retail";
  const isHospitalPharmacy = registeredPharmacyType === "hospital";

  const actionContext = useMemo(
    () => ({
      permissions,
      expectedPharmacyId: isRealSuperAdmin
        ? undefined
        : (activePharmacyId ?? undefined),
    }),
    [permissions, isRealSuperAdmin, activePharmacyId],
  );

  const load = useCallback(async () => {
    if (!activePharmacyId) {
      setRawMedicines([]);
      setAllBatches([]);
      setStockPublicationActive(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [meds, batches] = await Promise.all([
        repositories.medicines.listByPharmacy(activePharmacyId),
        repositories.batches.listByPharmacy(activePharmacyId),
      ]);
      setRawMedicines(meds);
      setAllBatches(batches);
      setSelectedIds((prev) =>
        prev.filter((id) => meds.some((m) => m.id === id)),
      );

      if (session?.provider === "supabase") {
        try {
          const res = await fetch(
            `/api/admin/inventory/publication?pharmacyId=${encodeURIComponent(activePharmacyId)}`,
          );
          if (res.ok) {
            const data = (await res.json()) as {
              stockPublicationActive?: boolean;
            };
            setStockPublicationActive(Boolean(data.stockPublicationActive));
          }
        } catch {
          // Non-blocking indicator lookup
        }
      } else {
        setStockPublicationActive(null);
      }
    } finally {
      setLoading(false);
    }
  }, [activePharmacyId, session?.provider]);

  useEffect(() => {
    load();
  }, [load, dataRevision]);

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target as Node)
      ) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const rows: MedicineWithBatches[] = useMemo(
    () =>
      rawMedicines.map((med) =>
        aggregateMedicineWithBatches(
          med,
          allBatches.filter((b) => b.medicineId === med.id),
        ),
      ),
    [rawMedicines, allBatches],
  );

  const categories = useMemo(
    () =>
      Array.from(
        new Set([...DEFAULT_CATEGORIES, ...rows.map((r) => r.category)]),
      ).sort(),
    [rows],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((item) => {
      const matchesBatch = item.batches.some((b) =>
        b.batchNumber.toLowerCase().includes(q),
      );
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.genericName.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        (item.brand ?? "").toLowerCase().includes(q) ||
        (item.manufacturer ?? "").toLowerCase().includes(q) ||
        matchesBatch;
      const matchesStatus =
        statusFilter === "all" || item.status === statusFilter;
      const matchesPublication =
        publicationFilter === "all" ||
        (publicationFilter === "published" ? item.isPublic : !item.isPublic);
      return matchesQuery && matchesStatus && matchesPublication;
    });
  }, [rows, search, statusFilter, publicationFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginated = useMemo(
    () =>
      filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    [filtered, currentPage],
  );

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, publicationFilter, activePharmacyId]);

  useEffect(() => {
    setSelectedIds([]);
  }, [activePharmacyId]);

  const openAddModal = useCallback(() => {
    if (!canCreate) {
      toast.error("Permission denied", "Your account cannot add medicines.");
      return;
    }
    setEditing(null);
    setForm(emptyForm());
    setFormErrors({});
    setAdditionalOpen(false);
    setModalOpen(true);
  }, [canCreate, toast]);

  const openEditModal = useCallback(
    (item: MedicineWithBatches) => {
      if (!canUpdate) {
        toast.error("Permission denied", "Your account cannot edit medicines.");
        return;
      }
      const singleBatch = item.batches.length === 1 ? item.batches[0] : null;
      setEditing(item);
      setForm({
        name: item.name,
        stock: String(item.stock),
        unit: normalizeUnit(item.unit),
        isPublic: item.isPublic,
        manufacturer: item.manufacturer ?? "",
        batchNumber:
          singleBatch?.batchNumber ??
          (item.batches.length === 0 ? (item.batchNumber ?? "") : ""),
        expiryDate:
          singleBatch?.expiryDate ??
          (item.batches.length === 0 ? (item.expiryDate ?? "") : ""),
        genericName: item.genericName ?? "",
        brand: item.brand ?? "",
        category: item.category || "General",
        lowStockThreshold: String(item.lowStockThreshold ?? 5),
        ptr: item.ptr !== undefined && item.ptr !== null ? String(item.ptr) : "",
        ptc: item.ptc !== undefined && item.ptc !== null ? String(item.ptc) : "",
      });
      setFormErrors({});
      setAdditionalOpen(false);
      setModalOpen(true);
    },
    [canUpdate, toast],
  );

  // Support dashboard deep-links: ?status=..., ?action=add, ?edit=<id>
  useEffect(() => {
    if (loading) return;
    const queryKey = searchParams.toString();
    if (!queryKey || handledQueryRef.current === queryKey) return;

    const statusParam = searchParams.get("status");
    const actionParam = searchParams.get("action");
    const editParam = searchParams.get("edit");

    if (
      statusParam === "in_stock" ||
      statusParam === "low_stock" ||
      statusParam === "out_of_stock" ||
      statusParam === "all"
    ) {
      setStatusFilter(statusParam);
      handledQueryRef.current = queryKey;
    }

    if (actionParam === "add" && canCreate) {
      openAddModal();
      handledQueryRef.current = queryKey;
    } else if (editParam && canUpdate) {
      const target = rows.find((m) => m.id === editParam);
      if (target) {
        openEditModal(target);
        handledQueryRef.current = queryKey;
      }
    }
  }, [
    loading,
    searchParams,
    rows,
    canCreate,
    canUpdate,
    openAddModal,
    openEditModal,
  ]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!activePharmacyId) return;
    if (editing ? !canUpdate : !canCreate) {
      toast.error(
        "Permission denied",
        "You do not have permission for this action.",
      );
      return;
    }

    const parsed = validateMedicineFormInput(form, registeredPharmacyType, {
      skipExpiryRequired: Boolean(editing && editing.batches.length > 1),
    });
    if (!parsed.success) {
      setFormErrors(parsed.errors);
      return;
    }

    setFormErrors({});
    setSaving(true);
    try {
      const hospitalPriceFields =
        registeredPharmacyType === "hospital"
          ? { ptr: parsed.data.ptr, ptc: parsed.data.ptc }
          : {};

      if (editing) {
        const hasMultipleBatches = editing.batches.length > 1;
        // All fields are pre-filled on edit, so untouched optional fields are preserved
        // while intentional edits/clears save accurately. Multi-batch records are never merged.
        // Hospital-only PTR/PTC fields are never submitted for retail pharmacies.
        const updated = await repositories.medicines.update(
          editing.id,
          {
            name: parsed.data.name,
            unit: parsed.data.unit,
            isPublic: parsed.data.isPublic,
            manufacturer: parsed.data.manufacturer,
            genericName: parsed.data.genericName,
            brand: parsed.data.brand,
            category: parsed.data.category,
            lowStockThreshold: parsed.data.lowStockThreshold,
            ...hospitalPriceFields,
            ...(hasMultipleBatches
              ? {}
              : {
                  stock: parsed.data.stock,
                  batchNumber: parsed.data.batchNumber,
                  expiryDate: parsed.data.expiryDate,
                }),
          },
          actionContext.expectedPharmacyId,
          actionContext,
        );

        await logAction({
          pharmacyId: activePharmacyId,
          action: "medicine.updated",
          module: "inventory",
          entityType: "medicine",
          entityId: updated.id,
          summary: `Updated "${updated.name}" (${hasMultipleBatches ? `${editing.stock} across ${editing.batchCount} batches` : `${parsed.data.stock} ${parsed.data.unit}`}).`,
        });
        toast.success("Medicine updated", `${updated.name} saved.`);
      } else {
        const created = await repositories.medicines.create(
          {
            pharmacyId: activePharmacyId,
            name: parsed.data.name,
            stock: parsed.data.stock,
            unit: parsed.data.unit,
            isPublic: parsed.data.isPublic,
            manufacturer: parsed.data.manufacturer,
            batchNumber: parsed.data.batchNumber,
            expiryDate: parsed.data.expiryDate,
            genericName: parsed.data.genericName,
            brand: parsed.data.brand,
            category: parsed.data.category,
            lowStockThreshold: parsed.data.lowStockThreshold,
            ...hospitalPriceFields,
          },
          actionContext,
        );
        await logAction({
          pharmacyId: activePharmacyId,
          action: "medicine.created",
          module: "inventory",
          entityType: "medicine",
          entityId: created.id,
          summary: `Added medicine "${created.name}" (${parsed.data.stock} ${parsed.data.unit}).`,
        });
        toast.success(
          "Medicine added",
          `${created.name} is now in your inventory.`,
        );
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      toast.error(
        "Save failed",
        err instanceof Error ? err.message : "Unable to save medicine.",
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget || !activePharmacyId || !canDelete) return;
    setDeleting(true);
    try {
      await repositories.medicines.delete(
        deleteTarget.id,
        actionContext.expectedPharmacyId,
        actionContext,
      );
      await logAction({
        pharmacyId: activePharmacyId,
        action: "medicine.deleted",
        module: "inventory",
        entityType: "medicine",
        entityId: deleteTarget.id,
        summary: `Deleted medicine "${deleteTarget.name}".`,
      });
      toast.success("Medicine removed", deleteTarget.name);
      setDeleteTarget(null);
      await load();
    } catch (err) {
      toast.error(
        "Delete failed",
        err instanceof Error ? err.message : "Error",
      );
    } finally {
      setDeleting(false);
    }
  };

  const handleExport = (scope: "filtered" | "all") => {
    setExportMenuOpen(false);
    if (!canExport) {
      toast.error("Permission denied", "Your account cannot export CSV.");
      return;
    }
    const dataset = scope === "filtered" ? filtered : rows;
    if (!dataset.length) {
      toast.info("Nothing to export", "No medicines in the selected scope.");
      return;
    }
    try {
      exportInventoryCsvWithPermission(
        dataset,
        activePharmacy?.slug ?? "pharmacy",
        scope,
        permissions,
      );
      toast.success(
        "CSV exported",
        `Downloaded ${scope === "filtered" ? "filtered" : "all"} inventory.`,
      );
    } catch (err) {
      toast.error(
        "Export failed",
        err instanceof Error ? err.message : "Error",
      );
    }
  };

  const openImportModal = () => {
    if (!canImport) return;
    setImportFileName("");
    setImportPreview(null);
    setImportSummary(null);
    setImportTab("all");
    setCsvPublishChoice(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setImportOpen(true);
  };

  const handleCsvFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      setImportPreview(
        parseAndValidateInventoryCsv(content, rows, {
          defaultThreshold: 5,
          defaultUnit: "Strips",
        }),
      );
      setImportFileName(file.name);
      setImportSummary(null);
      setImportTab("all");
    } catch {
      toast.error("File read error", "Could not read the selected CSV file.");
    }
  };

  const handleConfirmImport = async () => {
    if (
      !canImport ||
      !activePharmacyId ||
      !importPreview ||
      csvPublishChoice === null
    )
      return;
    const validRows = importPreview.rows.filter((r) => r.status === "valid");
    if (!validRows.length) return;
    const shouldPublish = csvPublishChoice === "yes";
    setImporting(true);
    try {
      const result = await repositories.medicines.bulkImport(
        activePharmacyId,
        validRows.map((r) => ({
          ...r.data,
          isPublic: shouldPublish,
          rowNumber: r.rowNumber,
        })),
        actionContext,
      );
      await logAction({
        pharmacyId: activePharmacyId,
        action: "inventory.bulk_imported",
        module: "inventory",
        entityType: "medicine",
        entityId: activePharmacyId,
        summary: `CSV import (${importFileName}): ${result.imported.length} imported (${shouldPublish ? "published" : "unpublished"}), ${result.skippedDuplicates.length + importPreview.summary.duplicate} duplicates skipped.`,
      });
      await load();
      if (result.failed.length === 0) {
        toast.success(
          "CSV import complete",
          `Imported ${result.imported.length} medicines (${shouldPublish ? "published" : "unpublished"}).`,
        );
        setImportOpen(false);
      } else {
        setImportSummary(result);
        toast.warning(
          "CSV import completed with errors",
          `${result.imported.length} imported · ${result.failed.length} failed.`,
        );
      }
    } catch (err) {
      toast.error(
        "Import failed",
        err instanceof Error ? err.message : "Error",
      );
    } finally {
      setImporting(false);
    }
  };

  const applyPublicationUpdate = async (
    scope: "selected" | "all_unpublished" | "all_published",
    isPublished: boolean,
    medicineIds?: string[],
  ): Promise<{ updatedCount: number; stockPublicationActive: boolean | null }> => {
    if (!activePharmacyId) {
      return { updatedCount: 0, stockPublicationActive };
    }

    if (session?.provider === "supabase") {
      const res = await fetch("/api/admin/inventory/publication", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pharmacyId: activePharmacyId,
          scope,
          isPublished,
          ...(scope === "selected" ? { medicineIds } : {}),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        updatedCount?: number;
        stockPublicationActive?: boolean;
      };
      if (!res.ok) {
        throw new Error(body.error || "Unable to update publication status.");
      }

      const idSet = new Set(medicineIds ?? []);
      setRawMedicines((prev) =>
        prev.map((m) => {
          if (scope === "selected") {
            return idSet.has(m.id) ? { ...m, isPublic: isPublished } : m;
          }
          if (scope === "all_unpublished") {
            return !m.isPublic ? { ...m, isPublic: true } : m;
          }
          return m.isPublic ? { ...m, isPublic: false } : m;
        }),
      );
      if (typeof body.stockPublicationActive === "boolean") {
        setStockPublicationActive(body.stockPublicationActive);
      }
      return {
        updatedCount: body.updatedCount ?? 0,
        stockPublicationActive:
          typeof body.stockPublicationActive === "boolean"
            ? body.stockPublicationActive
            : stockPublicationActive,
      };
    }

    // Local Demo Mode fallback
    const targets = rows.filter((m) => {
      if (scope === "selected") return (medicineIds ?? []).includes(m.id);
      if (scope === "all_unpublished") return !m.isPublic;
      return m.isPublic;
    });
    for (const target of targets) {
      await repositories.medicines.update(
        target.id,
        { isPublic: isPublished },
        actionContext.expectedPharmacyId,
        actionContext,
      );
    }
    const targetIds = new Set(targets.map((t) => t.id));
    setRawMedicines((prev) =>
      prev.map((m) => (targetIds.has(m.id) ? { ...m, isPublic: isPublished } : m)),
    );
    await logAction({
      pharmacyId: activePharmacyId,
      action: isPublished
        ? "inventory.medicines_published"
        : "inventory.medicines_unpublished",
      module: "inventory",
      entityType: "medicine",
      entityId: targets.length === 1 ? targets[0].id : activePharmacyId,
      summary: `${isPublished ? "Published" : "Unpublished"} ${targets.length} medicine${targets.length === 1 ? "" : "s"}.`,
    });
    return { updatedCount: targets.length, stockPublicationActive: null };
  };

  const handleToggleSinglePublication = async (item: MedicineWithBatches) => {
    if (!canUpdate || !activePharmacyId) return;
    const nextPublished = !item.isPublic;
    setTogglingId(item.id);
    try {
      const result = await applyPublicationUpdate("selected", nextPublished, [
        item.id,
      ]);
      toast.success(
        nextPublished ? "Medicine published" : "Medicine unpublished",
        nextPublished && result.stockPublicationActive === false
          ? `${item.name} is published. Enable pharmacy stock publication in Website Management to show it publicly.`
          : `${item.name} is now ${nextPublished ? "published" : "unpublished"}.`,
      );
    } catch (err) {
      toast.error(
        "Update failed",
        err instanceof Error ? err.message : "Unable to change publication status.",
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleConfirmBulkPublication = async () => {
    if (!bulkPubAction || !canUpdate || !activePharmacyId) return;
    setBulkPublishing(true);
    try {
      const result = await applyPublicationUpdate(
        bulkPubAction.scope,
        bulkPubAction.isPublished,
        bulkPubAction.scope === "selected" ? selectedIds : undefined,
      );
      if (bulkPubAction.scope === "selected") {
        setSelectedIds([]);
      }
      toast.success(
        bulkPubAction.isPublished
          ? "Medicines published"
          : "Medicines unpublished",
        bulkPubAction.isPublished && result.stockPublicationActive === false
          ? `Updated ${result.updatedCount} medicines. Enable pharmacy stock publication in Website Management to make them visible publicly.`
          : `Updated ${result.updatedCount} medicine${result.updatedCount === 1 ? "" : "s"}.`,
      );
      setBulkPubAction(null);
    } catch (err) {
      toast.error(
        "Bulk update failed",
        err instanceof Error ? err.message : "Unable to update medicines.",
      );
    } finally {
      setBulkPublishing(false);
    }
  };

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const pageIds = paginated.map((item) => item.id);
  const allPageSelected =
    pageIds.length > 0 && pageIds.every((id) => selectedIds.includes(id));

  const toggleSelectPage = () => {
    if (allPageSelected) {
      setSelectedIds((prev) => prev.filter((id) => !pageIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  };

  const selectAllFiltered = () => {
    setSelectedIds(filtered.map((item) => item.id));
  };

  if (loading) return <LoadingState label="Loading medicines..." />;

  const counts = {
    total: rows.length,
    inStock: rows.filter((r) => r.status === "in_stock").length,
    lowStock: rows.filter((r) => r.status === "low_stock").length,
    outOfStock: rows.filter((r) => r.status === "out_of_stock").length,
    published: rows.filter((r) => r.isPublic).length,
    unpublished: rows.filter((r) => !r.isPublic).length,
  };

  const selectedItems = rows.filter((r) => selectedIds.includes(r.id));
  const selectedUnpublishedCount = selectedItems.filter(
    (r) => !r.isPublic,
  ).length;
  const selectedPublishedCount = selectedItems.filter((r) => r.isPublic).length;

  const previewRowsFiltered = importPreview
    ? importPreview.rows.filter(
        (r) => importTab === "all" || r.status === importTab,
      )
    : [];

  const unitOptions = STOCK_UNITS.includes(form.unit)
    ? STOCK_UNITS
    : [form.unit, ...STOCK_UNITS];

  return (
    <>
      <Title
        eyebrow="Medicine Availability"
        title="Manage Medicines"
        desc={`Quickly add and update stock availability for ${activePharmacy?.name ?? "your pharmacy"}.`}
        action={
          <>
            {canExport && (
              <div className="relative" ref={exportMenuRef}>
                <Btn
                  secondary
                  disabled={!rows.length}
                  onClick={() => setExportMenuOpen((v) => !v)}
                  aria-expanded={exportMenuOpen}
                >
                  <Download size={16} /> Export CSV
                  <ChevronDown size={14} />
                </Btn>
                {exportMenuOpen && (
                  <div className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-xl border border-[#e4ece8] bg-white p-1.5 shadow-xl">
                    <button
                      type="button"
                      onClick={() => handleExport("filtered")}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#123b33] hover:bg-brand-50"
                    >
                      <span>Export filtered</span>
                      <Badge tone="teal">{filtered.length}</Badge>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExport("all")}
                      className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#123b33] hover:bg-brand-50"
                    >
                      <span>Export all</span>
                      <Badge tone="slate">{rows.length}</Badge>
                    </button>
                  </div>
                )}
              </div>
            )}
            {canImport && (
              <Btn secondary onClick={openImportModal}>
                <Upload size={16} /> Import Inventory
              </Btn>
            )}
            {canCreate && (
              <Btn onClick={openAddModal}>
                <Plus size={16} /> Add Medicine
              </Btn>
            )}
          </>
        }
      />

      {/* Accurate compliance distinction */}
      {/* <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-brand-100 bg-brand-50/70 px-4 py-2.5 text-xs leading-5 text-[#1b4a3e]">
        <Info size={14} className="mt-0.5 shrink-0 text-brand-600" />
        <span>
          This form manages public stock availability and is not a replacement for statutory
          purchase or sale registers. Optional traceability details can be added inside{' '}
          <strong>Additional details (Optional)</strong>.
        </span>
      </div> */}

      {/* Compact Stock Stats */}
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <button
          type="button"
          onClick={() => setStatusFilter("all")}
          className={`rounded-xl border px-4 py-3 text-left transition ${
            statusFilter === "all"
              ? "border-brand-400 bg-brand-50/60"
              : "border-[#e4ece8] bg-white hover:border-brand-200"
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Total
          </div>
          <div className="mt-1 text-xl font-bold text-[#123b33]">
            <AnimatedNumber value={counts.total} />
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter("in_stock")}
          className={`rounded-xl border px-4 py-3 text-left transition ${
            statusFilter === "in_stock"
              ? "border-emerald-400 bg-emerald-50/60"
              : "border-[#e4ece8] bg-white hover:border-emerald-200"
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-600">
            In stock
          </div>
          <div className="mt-1 text-xl font-bold text-emerald-700">
            <AnimatedNumber value={counts.inStock} />
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter("low_stock")}
          className={`rounded-xl border px-4 py-3 text-left transition ${
            statusFilter === "low_stock"
              ? "border-amber-400 bg-amber-50/60"
              : "border-[#e4ece8] bg-white hover:border-amber-200"
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-600">
            Low stock
          </div>
          <div className="mt-1 text-xl font-bold text-amber-700">
            <AnimatedNumber value={counts.lowStock} />
          </div>
        </button>
        <button
          type="button"
          onClick={() => setStatusFilter("out_of_stock")}
          className={`rounded-xl border px-4 py-3 text-left transition ${
            statusFilter === "out_of_stock"
              ? "border-rose-400 bg-rose-50/60"
              : "border-[#e4ece8] bg-white hover:border-rose-200"
          }`}
        >
          <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-600">
            Out of stock
          </div>
          <div className="mt-1 text-xl font-bold text-rose-700">
            <AnimatedNumber value={counts.outOfStock} />
          </div>
        </button>
      </div>

      {/* Publication Management Section */}
      <Card className="mb-5 !p-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="flex items-center gap-1.5 text-sm font-bold text-[#123b33]">
                <Globe size={15} className="text-brand-600" />
                Publication Management
              </h2>
              {stockPublicationActive === true && (
                <Badge dot tone="green">
                  Website stock published
                </Badge>
              )}
              {stockPublicationActive === false && (
                <Badge dot tone="amber">
                  Website stock not published
                </Badge>
              )}
            </div>
            <p className="text-xs text-slate-500">
              Medicines appear publicly only when both the medicine is{" "}
              <strong>Published</strong> and pharmacy-level stock publication is
              active.
            </p>
          </div>

          {canUpdate && (
            <div className="flex flex-wrap items-center gap-2">
              <Btn
                size="sm"
                disabled={counts.unpublished === 0}
                onClick={() =>
                  setBulkPubAction({
                    scope: "all_unpublished",
                    isPublished: true,
                    count: counts.unpublished,
                    title: "Publish all unpublished medicines",
                    confirmLabel: `Publish ${counts.unpublished}`,
                    message: `Publish all ${counts.unpublished} unpublished medicine${counts.unpublished === 1 ? "" : "s"} for "${activePharmacy?.name ?? "this pharmacy"}"? Already published medicines will stay published.`,
                  })
                }
              >
                <Eye size={14} /> Publish all unpublished ({counts.unpublished})
              </Btn>
              <Btn
                size="sm"
                secondary
                disabled={counts.published === 0}
                onClick={() =>
                  setBulkPubAction({
                    scope: "all_published",
                    isPublished: false,
                    count: counts.published,
                    title: "Unpublish all published medicines",
                    confirmLabel: `Unpublish ${counts.published}`,
                    message: `Unpublish all ${counts.published} published medicine${counts.published === 1 ? "" : "s"} for "${activePharmacy?.name ?? "this pharmacy"}"? They will be hidden from the public website immediately without deleting any records.`,
                  })
                }
              >
                <EyeOff size={14} /> Unpublish all published ({counts.published})
              </Btn>
            </div>
          )}
        </div>

        <div className="mt-3.5 grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => setPublicationFilter("all")}
            className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
              publicationFilter === "all"
                ? "border-brand-400 bg-brand-50/60"
                : "border-[#e4ece8] bg-[#fafcfb] hover:border-brand-200"
            }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
              Total medicines
            </div>
            <div className="mt-0.5 text-lg font-bold text-[#123b33]">
              <AnimatedNumber value={counts.total} />
            </div>
          </button>
          <button
            type="button"
            onClick={() => setPublicationFilter("published")}
            className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
              publicationFilter === "published"
                ? "border-emerald-400 bg-emerald-50/70"
                : "border-[#e4ece8] bg-[#fafcfb] hover:border-emerald-200"
            }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">
              Published
            </div>
            <div className="mt-0.5 text-lg font-bold text-emerald-800">
              <AnimatedNumber value={counts.published} />
            </div>
          </button>
          <button
            type="button"
            onClick={() => setPublicationFilter("unpublished")}
            className={`rounded-xl border px-3.5 py-2.5 text-left transition ${
              publicationFilter === "unpublished"
                ? "border-amber-400 bg-amber-50/70"
                : "border-[#e4ece8] bg-[#fafcfb] hover:border-amber-200"
            }`}
          >
            <div className="text-[10px] font-bold uppercase tracking-wider text-amber-700">
              Unpublished
            </div>
            <div className="mt-0.5 text-lg font-bold text-amber-800">
              <AnimatedNumber value={counts.unpublished} />
            </div>
          </button>
        </div>

        {canUpdate && selectedIds.length > 0 && (
          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-200 bg-brand-50/60 px-3.5 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-[#123b33]">
              <b>
                {selectedIds.length} medicine
                {selectedIds.length === 1 ? "" : "s"} selected
              </b>
              {filtered.length > selectedIds.length && (
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  className="font-semibold text-brand-700 hover:underline"
                >
                  Select all {filtered.length} matching
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-slate-500 hover:text-slate-700 hover:underline"
              >
                Clear
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Btn
                size="sm"
                disabled={selectedUnpublishedCount === 0}
                onClick={() =>
                  setBulkPubAction({
                    scope: "selected",
                    isPublished: true,
                    count: selectedIds.length,
                    title: "Publish selected medicines",
                    confirmLabel: `Publish (${selectedIds.length})`,
                    message: `Publish ${selectedIds.length} selected medicine${selectedIds.length === 1 ? "" : "s"} (${selectedUnpublishedCount} currently unpublished) for "${activePharmacy?.name ?? "this pharmacy"}"?`,
                  })
                }
              >
                <Eye size={13} /> Publish selected ({selectedIds.length})
              </Btn>
              <Btn
                size="sm"
                secondary
                disabled={selectedPublishedCount === 0}
                onClick={() =>
                  setBulkPubAction({
                    scope: "selected",
                    isPublished: false,
                    count: selectedIds.length,
                    title: "Unpublish selected medicines",
                    confirmLabel: `Unpublish (${selectedIds.length})`,
                    message: `Unpublish ${selectedIds.length} selected medicine${selectedIds.length === 1 ? "" : "s"} (${selectedPublishedCount} currently published) for "${activePharmacy?.name ?? "this pharmacy"}"?`,
                  })
                }
              >
                <EyeOff size={13} /> Unpublish selected ({selectedIds.length})
              </Btn>
            </div>
          </div>
        )}
      </Card>

      {/* Search & Filters */}
      <Card className="mb-5 !p-3.5">
        <div className="flex flex-col gap-3 sm:flex-row">
          <div className="relative flex-1">
            <Search
              size={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400"
            />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search medicines..."
              className="pl-10"
            />
          </div>
          <Select
            aria-label="Filter by availability status"
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as "all" | MedicineAvailability)
            }
            className="sm:w-44"
          >
            <option value="all">All stock statuses</option>
            <option value="in_stock">In stock</option>
            <option value="low_stock">Low stock</option>
            <option value="out_of_stock">Out of stock</option>
          </Select>
          <Select
            aria-label="Filter by publication status"
            value={publicationFilter}
            onChange={(e) =>
              setPublicationFilter(
                e.target.value as "all" | "published" | "unpublished",
              )
            }
            className="sm:w-44"
          >
            <option value="all">All medicines</option>
            <option value="published">Published</option>
            <option value="unpublished">Unpublished</option>
          </Select>
        </div>
      </Card>

      {/* Inventory Table with Publication Status & Bulk Selection */}
      <Card className="!p-0 overflow-hidden">
        {paginated.length === 0 ? (
          <EmptyState
            icon={<Package size={24} />}
            title="No medicines found"
            description="Add a medicine using just its name, available stock, and unit."
            action={
              canCreate ? (
                <Btn onClick={openAddModal}>
                  <Plus size={16} /> Add Medicine
                </Btn>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-sm">
              <thead className="bg-[#f7faf8] text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <tr>
                  {canUpdate && (
                    <th className="w-10 px-4 py-3.5">
                      <input
                        type="checkbox"
                        aria-label="Select all medicines on this page"
                        checked={allPageSelected}
                        onChange={toggleSelectPage}
                        className="h-4 w-4 rounded border-slate-300 accent-brand-600"
                      />
                    </th>
                  )}
                  <th className="px-4 py-3.5">Medicine name</th>
                  <th className="px-4 py-3.5">Category</th>
                  <th className="px-4 py-3.5">Available stock</th>
                  <th className="px-4 py-3.5">Unit</th>
                  <th className="px-4 py-3.5">Availability status</th>
                  <th className="px-4 py-3.5">Public status</th>
                  {(canUpdate || canDelete) && (
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#eef3f1]">
                {paginated.map((item) => {
                  const isExpanded = expandedIds.includes(item.id);
                  const isSelected = selectedIds.includes(item.id);
                  const singleBatch =
                    item.batches.length === 1 ? item.batches[0] : null;
                  const displayBatchNumber =
                    item.batches.length > 1
                      ? `${item.batches.length} separate batches`
                      : singleBatch?.batchNumber || item.batchNumber || "";
                  const displayExpiry =
                    singleBatch?.expiryDate || item.expiryDate || "";
                  const expDays = daysUntil(displayExpiry);
                  const colSpan =
                    6 + (canUpdate ? 1 : 0) + (canUpdate || canDelete ? 1 : 0);

                  return (
                    <Fragment key={item.id}>
                      <tr
                        className={
                          isSelected
                            ? "bg-brand-50/40 hover:bg-brand-50/60"
                            : "hover:bg-[#fafcfb]"
                        }
                      >
                        {canUpdate && (
                          <td className="px-4 py-3.5">
                            <input
                              type="checkbox"
                              aria-label={`Select ${item.name}`}
                              checked={isSelected}
                              onChange={() => toggleSelectRow(item.id)}
                              className="h-4 w-4 rounded border-slate-300 accent-brand-600"
                            />
                          </td>
                        )}
                        <td className="px-4 py-3.5">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              aria-expanded={isExpanded}
                              aria-label={`${isExpanded ? "Collapse" : "Expand"} details for ${item.name}`}
                              onClick={() => toggleExpand(item.id)}
                              className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-slate-400 transition hover:bg-[#edf4f1] hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                            >
                              {isExpanded ? (
                                <ChevronUp size={15} />
                              ) : (
                                <ChevronDown size={15} />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleExpand(item.id)}
                              className="min-w-0 text-left focus-visible:outline-none focus-visible:underline"
                            >
                              <b className="text-[#123b33]">{item.name}</b>
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          {item.category?.trim() ? (
                            <Badge tone="slate">{item.category.trim()}</Badge>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-semibold text-[#123b33]">
                          {item.stock}
                        </td>
                        <td className="px-4 py-3.5 text-slate-600">
                          {normalizeUnit(item.unit)}
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge
                            dot
                            tone={
                              item.status === "in_stock"
                                ? "green"
                                : item.status === "low_stock"
                                  ? "amber"
                                  : "rose"
                            }
                          >
                            {formatAvailability(item.status)}
                          </Badge>
                        </td>
                        <td className="px-4 py-3.5">
                          <Badge dot tone={item.isPublic ? "green" : "slate"}>
                            {item.isPublic ? "Published" : "Unpublished"}
                          </Badge>
                        </td>
                        {(canUpdate || canDelete) && (
                          <td className="px-5 py-3.5 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {canUpdate && (
                                <button
                                  type="button"
                                  disabled={togglingId === item.id}
                                  onClick={() =>
                                    void handleToggleSinglePublication(item)
                                  }
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50 ${
                                    item.isPublic
                                      ? "border-[#dce6e1] bg-white text-slate-600 hover:border-amber-300 hover:bg-amber-50 hover:text-amber-800"
                                      : "border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                                  }`}
                                >
                                  {item.isPublic ? (
                                    <>
                                      <EyeOff size={12} /> Unpublish
                                    </>
                                  ) : (
                                    <>
                                      <Eye size={12} /> Publish
                                    </>
                                  )}
                                </button>
                              )}
                              {canUpdate && (
                                <button
                                  type="button"
                                  aria-label={`Edit ${item.name}`}
                                  title="Edit medicine"
                                  onClick={() => openEditModal(item)}
                                  className="rounded-lg p-2 text-slate-500 hover:bg-[#eff5f2] hover:text-brand-700"
                                >
                                  <Edit3 size={15} />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  aria-label={`Delete ${item.name}`}
                                  title="Delete medicine"
                                  onClick={() => setDeleteTarget(item)}
                                  className="rounded-lg p-2 text-slate-500 hover:bg-rose-50 hover:text-rose-600"
                                >
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#f8fbf9]">
                          <td colSpan={colSpan} className="px-5 py-4 sm:pl-12">
                            <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Manufacturer name
                                </div>
                                <div className="mt-1 font-medium text-[#123b33]">
                                  {item.manufacturer?.trim() || (
                                    <span className="font-normal text-slate-400">
                                      Not provided
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Batch number
                                </div>
                                <div className="mt-1 font-mono font-medium text-[#123b33]">
                                  {displayBatchNumber || (
                                    <span className="font-sans font-normal text-slate-400">
                                      Not provided
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Expiry date
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 font-medium text-[#123b33]">
                                  {displayExpiry ? (
                                    <>
                                      <span>{formatDate(displayExpiry)}</span>
                                      {expDays !== null && expDays < 0 && (
                                        <Badge tone="rose">Expired</Badge>
                                      )}
                                      {expDays !== null &&
                                        expDays >= 0 &&
                                        expDays <= 60 && (
                                          <Badge tone="amber">
                                            {expDays}d left
                                          </Badge>
                                        )}
                                    </>
                                  ) : (
                                    <span className="font-normal text-slate-400">
                                      Not provided
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Generic name
                                </div>
                                <div className="mt-1 font-medium text-[#123b33]">
                                  {item.genericName?.trim() || (
                                    <span className="font-normal text-slate-400">
                                      Not provided
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Brand name
                                </div>
                                <div className="mt-1 font-medium text-[#123b33]">
                                  {item.brand?.trim() || (
                                    <span className="font-normal text-slate-400">
                                      Not provided
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Medicine category
                                </div>
                                <div className="mt-1 font-medium text-[#123b33]">
                                  {item.category?.trim() || (
                                    <span className="font-normal text-slate-400">
                                      Not provided
                                    </span>
                                  )}
                                </div>
                              </div>

                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Minimum stock
                                </div>
                                <div className="mt-1 font-medium text-[#123b33]">
                                  {item.lowStockThreshold ?? 5}{" "}
                                  {normalizeUnit(item.unit)}
                                </div>
                              </div>

                              <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                  Public visibility
                                </div>
                                <div className="mt-1 inline-flex items-center gap-1.5 font-medium text-[#123b33]">
                                  {item.isPublic ? (
                                    <>
                                      <Eye
                                        size={13}
                                        className="text-brand-600"
                                      />
                                      <span>Visible publicly</span>
                                    </>
                                  ) : (
                                    <>
                                      <EyeOff
                                        size={13}
                                        className="text-slate-400"
                                      />
                                      <span className="text-slate-500">
                                        Hidden from public page
                                      </span>
                                    </>
                                  )}
                                </div>
                              </div>

                              {isHospitalPharmacy && (
                                <>
                                  <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                      PTR (Price to Retailer)
                                    </div>
                                    <div className="mt-1 font-medium text-[#123b33]">
                                      {item.ptr !== undefined ? (
                                        `₹${item.ptr.toFixed(2)}`
                                      ) : (
                                        <span className="font-normal text-slate-400">
                                          Not provided
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="rounded-lg border border-[#e6eeea] bg-white px-3 py-2.5">
                                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                                      PTC (Price to Consumer)
                                    </div>
                                    <div className="mt-1 font-medium text-[#123b33]">
                                      {item.ptc !== undefined ? (
                                        `₹${item.ptc.toFixed(2)}`
                                      ) : (
                                        <span className="font-normal text-slate-400">
                                          Not provided
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </>
                              )}
                            </div>

                            {/* Individual batch breakdown if more than one batch exists */}
                            {item.batches.length > 1 && (
                              <div className="mt-3 rounded-lg border border-[#dce6e1] bg-white p-3">
                                <div className="mb-2 text-[10px] font-bold uppercase tracking-wider text-brand-700">
                                  Recorded batches ({item.batches.length})
                                </div>
                                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                  {item.batches.map((b) => (
                                    <div
                                      key={b.id}
                                      className="flex items-center justify-between rounded-md bg-[#f7faf8] px-2.5 py-2 text-[11px]"
                                    >
                                      <span className="font-mono font-semibold text-[#123b33]">
                                        {b.batchNumber || "Not provided"}
                                      </span>
                                      <span className="text-slate-600">
                                        {b.quantity} {normalizeUnit(b.unit)}
                                        {b.expiryDate
                                          ? ` · ${formatDate(b.expiryDate)}`
                                          : ""}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#eef3f1] bg-[#fafcfb] px-5 py-3 text-xs text-slate-500">
          <span>
            Showing {filtered.length ? (currentPage - 1) * PAGE_SIZE + 1 : 0}–
            {Math.min(currentPage * PAGE_SIZE, filtered.length)} of{" "}
            {filtered.length} medicines
          </span>
          <div className="flex items-center gap-2">
            <Btn
              size="sm"
              secondary
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} /> Prev
            </Btn>
            <span className="px-1 font-semibold text-[#123b33]">
              Page {currentPage} of {totalPages}
            </span>
            <Btn
              size="sm"
              secondary
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next <ChevronRight size={14} />
            </Btn>
          </div>
        </div>
      </Card>

      {/* ADD / EDIT MEDICINE MODAL (Retail vs Hospital) */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? "Edit Medicine" : "Add Medicine"}
        subtitle={
          isHospitalPharmacy
            ? "Hospital / In-patient Pharmacy medicine entry with required UP FSDA 2026 pricing details."
            : editing
              ? "Update required stock and expiry details or expand Additional details for optional fields."
              : "Simple retail stock entry with required medicine, quantity, unit, and expiry date."
        }
        maxWidth={isHospitalPharmacy ? "max-w-2xl" : "max-w-lg"}
        footer={
          <>
            <Btn secondary onClick={() => setModalOpen(false)}>
              Cancel
            </Btn>
            <Btn loading={saving} onClick={handleSave}>
              Save Medicine
            </Btn>
          </>
        }
      >
        <form onSubmit={handleSave} className="space-y-4">
          {/* 1. Medicine name */}
          <Field label="Medicine name" error={formErrors.name} required>
            <Input
              autoFocus
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="Paracetamol 500 mg"
            />
          </Field>

          {/* 2. Available stock, 3. Stock unit & 4. Expiry date */}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Available stock" error={formErrors.stock} required>
              <Input
                type="number"
                min={0}
                disabled={Boolean(editing && editing.batches.length > 1)}
                value={form.stock}
                onChange={(e) =>
                  setForm((f) => ({ ...f, stock: e.target.value }))
                }
              />
            </Field>
            <Field label="Stock unit" error={formErrors.unit} required>
              <Select
                value={form.unit}
                onChange={(e) =>
                  setForm((f) => ({ ...f, unit: e.target.value }))
                }
              >
                {unitOptions.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Expiry date" error={formErrors.expiryDate} required>
              <Input
                type="date"
                disabled={Boolean(editing && editing.batches.length > 1)}
                value={form.expiryDate}
                onChange={(e) =>
                  setForm((f) => ({ ...f, expiryDate: e.target.value }))
                }
              />
            </Field>
          </div>

          {editing && editing.batches.length > 1 && (
            <div className="rounded-xl border border-brand-100 bg-brand-50/60 p-3 text-xs text-[#1b4a3e]">
              <strong>
                {editing.batches.length} separate batches recorded
              </strong>{" "}
              (kept separate to preserve expiry dates):
              <ul className="mt-1.5 space-y-1">
                {editing.batches.map((b) => (
                  <li
                    key={b.id}
                    className="flex justify-between font-mono text-[11px]"
                  >
                    <span>{b.batchNumber}</span>
                    <span>
                      {b.quantity} {b.unit}
                      {b.expiryDate ? ` · Exp ${formatDate(b.expiryDate)}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Hospital-only required section */}
          {isHospitalPharmacy && (
            <div className="rounded-xl border border-brand-200 bg-brand-50/35 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-brand-800">
                  HOSPITAL MEDICINE DETAILS
                </h3>
                <span className="text-[11px] text-slate-500">
                  Required for Hospital / In-patient disclosure
                </span>
              </div>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field
                  label="Manufacturer name"
                  error={formErrors.manufacturer}
                  required
                >
                  <Input
                    value={form.manufacturer}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, manufacturer: e.target.value }))
                    }
                    placeholder="e.g. Micro Labs"
                  />
                </Field>
                <Field label="Brand name" error={formErrors.brand} required>
                  <Input
                    value={form.brand}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, brand: e.target.value }))
                    }
                    placeholder="e.g. Dolo 500"
                  />
                </Field>
                <Field
                  label="Generic name"
                  error={formErrors.genericName}
                  required
                  className="sm:col-span-2"
                >
                  <Input
                    value={form.genericName}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, genericName: e.target.value }))
                    }
                    placeholder="e.g. Paracetamol"
                  />
                </Field>
                <Field
                  label="PTR (Price to Retailer)"
                  error={formErrors.ptr}
                  required
                  hint="Positive monetary value in ₹"
                >
                  <Input
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={form.ptr}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, ptr: e.target.value }))
                    }
                    placeholder="0.00"
                  />
                </Field>
                <Field
                  label="PTC (Price to Consumer)"
                  error={formErrors.ptc}
                  required
                  hint="Positive monetary value in ₹"
                >
                  <Input
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={form.ptc}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, ptc: e.target.value }))
                    }
                    placeholder="0.00"
                  />
                </Field>
              </div>
            </div>
          )}

          {/* Separate public medicine availability setting */}
          <div className="rounded-xl border border-[#e4ece8] px-3.5 py-2.5">
            <Switch
              checked={form.isPublic}
              onChange={(next) => setForm((f) => ({ ...f, isPublic: next }))}
              label="Publish this medicine on the public pharmacy website"
            />
          </div>

          {/* Additional details (Optional) — collapsed by default */}
          <div className="rounded-xl border border-[#e4ece8] bg-[#f8fbf9]">
            <button
              type="button"
              onClick={() => setAdditionalOpen((v) => !v)}
              aria-expanded={additionalOpen}
              className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-bold text-[#123b33]"
            >
              <span>Additional details (Optional)</span>
              {additionalOpen ? (
                <ChevronUp size={16} />
              ) : (
                <ChevronDown size={16} />
              )}
            </button>

            {additionalOpen && (
              <div className="grid gap-3.5 border-t border-[#e4ece8] p-4 sm:grid-cols-2">
                {!isHospitalPharmacy && (
                  <>
                    <Field label="Manufacturer name">
                      <Input
                        value={form.manufacturer}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, manufacturer: e.target.value }))
                        }
                        placeholder="Optional"
                      />
                    </Field>
                    <Field label="Brand name">
                      <Input
                        value={form.brand}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, brand: e.target.value }))
                        }
                        placeholder="Optional"
                      />
                    </Field>
                    <Field label="Generic name">
                      <Input
                        value={form.genericName}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, genericName: e.target.value }))
                        }
                        placeholder="Optional"
                      />
                    </Field>
                  </>
                )}
                <Field label="Batch number">
                  <Input
                    disabled={Boolean(editing && editing.batches.length > 1)}
                    value={form.batchNumber}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, batchNumber: e.target.value }))
                    }
                    placeholder="Optional"
                  />
                </Field>
                <Field label="Medicine category">
                  <Select
                    value={form.category}
                    onChange={(e) =>
                      setForm((f) => ({ ...f, category: e.target.value }))
                    }
                  >
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field
                  label="Minimum stock (internal)"
                  error={formErrors.lowStockThreshold}
                  hint="Default 5 · never shown publicly"
                  className={isHospitalPharmacy ? "sm:col-span-2" : undefined}
                >
                  <Input
                    type="number"
                    min={0}
                    value={form.lowStockThreshold}
                    onChange={(e) =>
                      setForm((f) => ({
                        ...f,
                        lowStockThreshold: e.target.value,
                      }))
                    }
                  />
                </Field>
              </div>
            )}
          </div>
        </form>
      </Modal>

      {/* Flexible Inventory Import Modal (Supabase mode: XLSX/XLS/CSV/TXT/JSON) */}
      {session?.provider === "supabase" && activePharmacyId && (
        <InventoryImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          pharmacyId={activePharmacyId}
          pharmacyName={activePharmacy?.name ?? "Pharmacy"}
          pharmacyType={registeredPharmacyType}
          onImported={load}
        />
      )}

      {/* Bulk CSV Import Modal (Local Demo Mode preserved) */}
      <Modal
        open={session?.provider !== "supabase" && importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Medicines from CSV"
        subtitle="Preview, validate columns & duplicates, and confirm before importing. Existing records are never overwritten."
        maxWidth="max-w-4xl"
        footer={
          importSummary ? (
            <Btn onClick={() => setImportOpen(false)}>Done</Btn>
          ) : (
            <>
              <Btn
                secondary
                onClick={() => setImportOpen(false)}
                disabled={importing}
              >
                Cancel
              </Btn>
              <Btn
                loading={importing}
                disabled={
                  !importPreview ||
                  importPreview.missingRequiredColumns.length > 0 ||
                  importPreview.summary.valid === 0 ||
                  csvPublishChoice === null
                }
                onClick={handleConfirmImport}
              >
                <Upload size={15} />
                Import {importPreview?.summary.valid ?? 0} valid row
                {(importPreview?.summary.valid ?? 0) === 1 ? "" : "s"}
              </Btn>
            </>
          )
        }
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-dashed border-[#c4d5ce] bg-[#f7faf8] p-4">
            <div className="flex items-start gap-3">
              <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-100 text-brand-700">
                <FileSpreadsheet size={20} />
              </div>
              <div>
                <div className="text-sm font-bold text-[#123b33]">
                  {importFileName || "Select a CSV file to preview"}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Template:{" "}
                  <code className="break-all">
                    {CSV_TEMPLATE_COLUMNS.join(",")}
                  </code>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Btn size="sm" secondary onClick={downloadInventoryCsvTemplate}>
                <Download size={14} /> Download template
              </Btn>
              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700">
                <Upload size={14} /> Choose CSV file
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,text/csv"
                  className="hidden"
                  onChange={handleCsvFileSelected}
                />
              </label>
            </div>
          </div>

          {importSummary && importPreview && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
              <div className="flex items-center gap-2 text-emerald-800">
                <CheckCircle2 size={20} />
                <h3 className="text-base font-bold">Import completed</h3>
              </div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <div className="rounded-xl bg-white p-3.5 ring-1 ring-emerald-200">
                  <div className="text-[11px] font-semibold uppercase text-emerald-600">
                    Imported
                  </div>
                  <div className="mt-1 text-2xl font-bold text-emerald-700">
                    <AnimatedNumber value={importSummary.imported.length} />
                  </div>
                </div>
                <div className="rounded-xl bg-white p-3.5 ring-1 ring-amber-200">
                  <div className="text-[11px] font-semibold uppercase text-amber-600">
                    Duplicates skipped
                  </div>
                  <div className="mt-1 text-2xl font-bold text-amber-700">
                    <AnimatedNumber
                      value={
                        importSummary.skippedDuplicates.length +
                        importPreview.summary.duplicate
                      }
                    />
                  </div>
                </div>
                <div className="rounded-xl bg-white p-3.5 ring-1 ring-rose-200">
                  <div className="text-[11px] font-semibold uppercase text-rose-600">
                    Failed
                  </div>
                  <div className="mt-1 text-2xl font-bold text-rose-700">
                    <AnimatedNumber
                      value={
                        importSummary.failed.length +
                        importPreview.summary.invalid
                      }
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {importPreview && importPreview.missingRequiredColumns.length > 0 && (
            <div className="flex items-start gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              <AlertTriangle
                size={18}
                className="mt-0.5 shrink-0 text-rose-600"
              />
              <div>
                <b>Missing required columns</b>
                <p className="mt-0.5 text-xs">
                  Add:{" "}
                  <code>{importPreview.missingRequiredColumns.join(", ")}</code>
                </p>
              </div>
            </div>
          )}

          {importPreview &&
            importPreview.missingRequiredColumns.length === 0 &&
            !importSummary && (
              <>
                <fieldset className="space-y-1.5 rounded-xl border border-[#e4ece8] bg-[#f8fbf9] p-3.5">
                  <legend className="text-xs font-bold text-[#123b33]">
                    Make imported medicines publicly visible?{" "}
                    <span className="text-rose-500">*</span>
                  </legend>
                  <div className="flex flex-wrap gap-2">
                    <label
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
                        csvPublishChoice === "yes"
                          ? "border-emerald-400 bg-emerald-50 font-semibold text-emerald-900"
                          : "border-[#dce6e1] bg-white text-slate-700 hover:border-brand-300"
                      }`}
                    >
                      <input
                        type="radio"
                        name="csv-demo-publish-choice"
                        value="yes"
                        checked={csvPublishChoice === "yes"}
                        onChange={() => setCsvPublishChoice("yes")}
                        className="accent-brand-600"
                      />
                      Yes, publish after import.
                    </label>
                    <label
                      className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
                        csvPublishChoice === "no"
                          ? "border-amber-400 bg-amber-50 font-semibold text-amber-900"
                          : "border-[#dce6e1] bg-white text-slate-700 hover:border-brand-300"
                      }`}
                    >
                      <input
                        type="radio"
                        name="csv-demo-publish-choice"
                        value="no"
                        checked={csvPublishChoice === "no"}
                        onChange={() => setCsvPublishChoice("no")}
                        className="accent-brand-600"
                      />
                      No, save as unpublished.
                    </label>
                  </div>
                </fieldset>

                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["all", `All (${importPreview.summary.total})`],
                      ["valid", `Valid (${importPreview.summary.valid})`],
                      [
                        "duplicate",
                        `Duplicates (${importPreview.summary.duplicate})`,
                      ],
                      ["invalid", `Invalid (${importPreview.summary.invalid})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setImportTab(key)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                        importTab === key
                          ? "bg-brand-600 text-white"
                          : "border border-[#dce6e1] bg-white text-slate-600 hover:bg-[#f2f7f5]"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="max-h-72 overflow-auto rounded-xl border border-[#e4ece8]">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead className="sticky top-0 bg-[#f7faf8] text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="px-3 py-2.5">Row</th>
                        <th className="px-3 py-2.5">Medicine</th>
                        <th className="px-3 py-2.5">Stock</th>
                        <th className="px-3 py-2.5">Status</th>
                        <th className="px-3 py-2.5">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#eef3f1]">
                      {previewRowsFiltered.map((r) => (
                        <tr key={r.rowNumber}>
                          <td className="px-3 py-2.5 font-mono text-slate-400">
                            #{r.rowNumber}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-[#123b33]">
                            {r.data.name || "—"}
                          </td>
                          <td className="px-3 py-2.5">
                            {r.data.stock} {r.data.unit}
                          </td>
                          <td className="px-3 py-2.5">
                            <Badge
                              tone={
                                r.status === "valid"
                                  ? "green"
                                  : r.status === "duplicate"
                                    ? "amber"
                                    : "rose"
                              }
                            >
                              {r.status}
                            </Badge>
                          </td>
                          <td className="px-3 py-2.5 text-[11px] text-slate-600">
                            {r.errors.length ? r.errors.join(" ") : "Ready"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(bulkPubAction)}
        onClose={() => setBulkPubAction(null)}
        onConfirm={() => void handleConfirmBulkPublication()}
        loading={bulkPublishing}
        danger={bulkPubAction ? !bulkPubAction.isPublished : false}
        title={bulkPubAction?.title ?? "Confirm publication change"}
        confirmLabel={bulkPubAction?.confirmLabel ?? "Confirm"}
        message={bulkPubAction?.message ?? ""}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        onConfirm={handleDelete}
        loading={deleting}
        title="Delete medicine"
        confirmLabel="Delete"
        message={`Are you sure you want to remove "${deleteTarget?.name ?? ""}" from your inventory?`}
      />
    </>
  );
}

export default function InventoryPage() {
  return (
    <PermissionGuard required={["inventory.view"]}>
      <Suspense fallback={<LoadingState label="Loading medicines..." />}>
        <InventoryContent />
      </Suspense>
    </PermissionGuard>
  );
}
