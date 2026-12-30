import { NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/supabase/server';

interface PharmacyRow {
  id: string;
  name: string;
  slug: string;
  pharmacy_type?: 'retail' | 'hospital' | null;
  status?: 'active' | 'inactive' | null;
  is_active: boolean;
  address: string | null;
  city: string | null;
  state: string | null;
  phone: string | null;
  email: string | null;
  opening_hours: string | null;
  about: string | null;
  licence_holder_name?: string | null;
  licence_number?: string | null;
  licence_expiry?: string | null;
}

interface MedicineRow {
  id: string;
  pharmacy_id: string;
  name: string;
  category: string | null;
  stock: number | null;
  low_stock_threshold: number | null;
  is_public: boolean | null;
  status?: string | null;
}

interface LicenseRow {
  id: string;
  pharmacy_id: string;
  license_number?: string | null;
  licence_number?: string | null;
  license_type?: string | null;
  licence_type?: string | null;
  issuing_authority?: string | null;
  expiry_date?: string | null;
  valid_until?: string | null;
  retention_fee_due_date?: string | null;
  verified_status?: string | null;
  is_verified?: boolean | null;
}

interface PharmacistRow {
  id: string;
  pharmacy_id: string;
  full_name: string;
  registration_number: string | null;
  qualification: string | null;
  is_primary?: boolean | null;
  is_active?: boolean | null;
}

interface ProfileRow {
  id: string;
  full_name: string | null;
  role: 'super_admin' | 'pharmacy_owner';
  pharmacy_id: string | null;
}

function normalizeMedicineStatus(row: MedicineRow): 'in_stock' | 'low_stock' | 'out_of_stock' {
  const raw = (row.status ?? '').toLowerCase();
  if (raw === 'available' || raw === 'in_stock') return 'in_stock';
  if (raw === 'limited stock' || raw === 'limited_stock' || raw === 'low_stock') {
    return 'low_stock';
  }
  if (raw === 'out of stock' || raw === 'out_of_stock') return 'out_of_stock';
  const stock = Number(row.stock ?? 0);
  const threshold = Number(row.low_stock_threshold ?? 5);
  if (stock <= 0) return 'out_of_stock';
  if (stock <= threshold) return 'low_stock';
  return 'in_stock';
}

export async function GET() {
  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const [
    pharmaciesRes,
    medicinesRes,
    pharmacistsRes,
    profilesRes,
    settingsRes,
    publicationsRes,
    licensesRes,
  ] = await Promise.all([
    auth.admin.from('pharmacies').select('*'),
    auth.admin.from('medicines').select('*'),
    auth.admin.from('pharmacists').select('*'),
    auth.admin.from('profiles').select('id, full_name, role, pharmacy_id').eq('role', 'pharmacy_owner'),
    auth.admin.from('pharmacy_settings').select('pharmacy_id, is_published, visibility'),
    auth.admin
      .from('stock_publications')
      .select('pharmacy_id, is_published, last_published_at, publish_source_note')
      .order('updated_at', { ascending: false }),
    auth.admin.from('drug_licences').select('*'),
  ]);

  if (pharmaciesRes.error) {
    return NextResponse.json({ error: pharmaciesRes.error.message }, { status: 500 });
  }
  if (medicinesRes.error) {
    return NextResponse.json({ error: medicinesRes.error.message }, { status: 500 });
  }
  if (profilesRes.error) {
    return NextResponse.json({ error: profilesRes.error.message }, { status: 500 });
  }

  const pharmacies = (pharmaciesRes.data ?? []) as PharmacyRow[];
  const medicines = ((medicinesRes.data ?? []) as MedicineRow[]).map((m) => ({
    id: m.id,
    pharmacyId: m.pharmacy_id,
    category: m.category?.trim() || '',
    isPublic: Boolean(m.is_public),
    status: normalizeMedicineStatus(m),
  }));
  const pharmacists = (pharmacistsRes.data ?? []) as PharmacistRow[];
  const owners = (profilesRes.data ?? []) as ProfileRow[];
  const settingsMap = new Map<string, { isPublished: boolean; visibility: string }>();
  for (const s of (settingsRes.data ?? []) as Array<{
    pharmacy_id: string;
    is_published: boolean;
    visibility: string;
  }>) {
    settingsMap.set(s.pharmacy_id, {
      isPublished: Boolean(s.is_published),
      visibility: s.visibility,
    });
  }

  const latestPubMap = new Map<
    string,
    {
      status: 'published' | 'unpublished';
      frequency: 'weekly';
      lastPublishedAt: string | null;
      nextDueAt: string | null;
      publishSourceNote: string | null;
    }
  >();
  for (const pub of (publicationsRes.data ?? []) as Array<{
    pharmacy_id: string;
    is_published: boolean;
    last_published_at: string | null;
    publish_source_note: string | null;
  }>) {
    if (!latestPubMap.has(pub.pharmacy_id)) {
      latestPubMap.set(pub.pharmacy_id, {
        status: pub.is_published ? 'published' : 'unpublished',
        frequency: 'weekly',
        lastPublishedAt: pub.last_published_at,
        nextDueAt: null,
        publishSourceNote: pub.publish_source_note,
      });
    }
  }

  const { data: authUsersData } = await auth.admin.auth.admin.listUsers({ perPage: 1000 });
  const bannedUserIds = new Set<string>();
  for (const u of authUsersData?.users ?? []) {
    const bannedUntil = (u as { banned_until?: string | null }).banned_until;
    if (bannedUntil && Date.parse(bannedUntil) > Date.now()) {
      bannedUserIds.add(u.id);
    }
  }

  const licenses = licensesRes.error ? [] : ((licensesRes.data ?? []) as LicenseRow[]);

  return NextResponse.json({
    source: 'supabase',
    pharmacies: pharmacies.map((p) => ({
      id: p.id,
      name: p.name,
      slug: p.slug,
      pharmacyType: p.pharmacy_type ?? 'retail',
      isActive: p.status ? p.status === 'active' : Boolean(p.is_active),
      status: p.status ?? (p.is_active ? 'active' : 'inactive'),
      address: p.address ?? '',
      city: p.city ?? '',
      state: p.state ?? '',
      phone: p.phone ?? '',
      email: p.email ?? '',
      openingHours: p.opening_hours ?? '',
      about: p.about ?? '',
      licenseHolderName: p.licence_holder_name ?? '',
      isPublished: settingsMap.get(p.id)?.isPublished ?? false,
      visibility: settingsMap.get(p.id)?.visibility ?? 'private',
      legacyLicenseNumber: p.licence_number ?? '',
      legacyLicenseExpiry: p.licence_expiry ?? null,
      stockPublication: latestPubMap.get(p.id) ?? null,
    })),
    medicines,
    licenses: licenses.map((l) => ({
      id: l.id,
      pharmacyId: l.pharmacy_id,
      licenseNumber: (l.license_number ?? l.licence_number ?? '').trim(),
      licenseType: (l.license_type ?? l.licence_type ?? 'Drug Licence').trim(),
      issuingAuthority: (l.issuing_authority ?? '').trim(),
      expiryDate: l.expiry_date ?? l.valid_until ?? null,
      retentionFeeDueDate: l.retention_fee_due_date ?? null,
      verifiedStatus:
        l.verified_status ?? (l.is_verified === true ? 'verified' : 'pending'),
    })),
    pharmacists: pharmacists.map((ph) => ({
      id: ph.id,
      pharmacyId: ph.pharmacy_id,
      fullName: ph.full_name,
      registrationNumber: ph.registration_number ?? '',
      qualification: ph.qualification ?? '',
      isPrimary: Boolean(ph.is_primary),
      isActive: ph.is_active !== false,
    })),
    owners: owners.map((o) => ({
      id: o.id,
      fullName: o.full_name ?? 'Pharmacy Owner',
      pharmacyId: o.pharmacy_id,
      status: bannedUserIds.has(o.id) ? 'inactive' : 'active',
    })),
  });
}
