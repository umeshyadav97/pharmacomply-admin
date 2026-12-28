import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, enforceSameOrigin } from '@/lib/security';
import { requireSuperAdmin, writeServerAuditLog } from '@/lib/supabase/server';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[+\d\s()-]{7,20}$/;

function isMissingPhoneColumnError(message?: string): boolean {
  if (!message) return false;
  return /profiles\.phone|column.*phone.*does not exist/i.test(message);
}

function isUserBanned(user?: { banned_until?: string | null }): boolean {
  if (!user?.banned_until) return false;
  const ts = Date.parse(user.banned_until);
  return !Number.isNaN(ts) && ts > Date.now();
}

export async function GET() {
  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const initialProfiles = await auth.admin
    .from('profiles')
    .select('id, full_name, role, pharmacy_id, phone, created_at, updated_at')
    .eq('role', 'pharmacy_owner')
    .order('created_at', { ascending: false });

  let profileRows: Array<Record<string, unknown>> | null = initialProfiles.data as Array<
    Record<string, unknown>
  > | null;
  let profileError = initialProfiles.error;

  if (profileError && isMissingPhoneColumnError(profileError.message)) {
    const fallbackProfiles = await auth.admin
      .from('profiles')
      .select('id, full_name, role, pharmacy_id, created_at, updated_at')
      .eq('role', 'pharmacy_owner')
      .order('created_at', { ascending: false });
    profileRows = fallbackProfiles.data as Array<Record<string, unknown>> | null;
    profileError = fallbackProfiles.error;
  }

  if (profileError) {
    console.error('[owners] profile list failed:', profileError.message);
    return NextResponse.json({ error: 'Unable to load owner accounts.' }, { status: 500 });
  }

  const { data: authUsersData } = await auth.admin.auth.admin.listUsers({ perPage: 1000 });
  const authUserMap = new Map<
    string,
    { email: string; banned: boolean; lastSignInAt?: string }
  >();
  for (const u of authUsersData?.users ?? []) {
    authUserMap.set(u.id, {
      email: u.email ?? '',
      banned: isUserBanned(u as { banned_until?: string | null }),
      lastSignInAt: u.last_sign_in_at ?? undefined,
    });
  }

  const owners = (profileRows ?? []).map((row) => {
    const id = String(row.id);
    const authUser = authUserMap.get(id);
    return {
      id,
      fullName: String(row.full_name ?? 'Pharmacy Owner'),
      email: authUser?.email ?? '',
      roleId: 'pharmacy_owner' as const,
      pharmacyId: typeof row.pharmacy_id === 'string' ? row.pharmacy_id : null,
      phone: typeof row.phone === 'string' && row.phone.trim() ? row.phone : undefined,
      jobTitle: 'Pharmacy Owner',
      status: authUser?.banned ? ('inactive' as const) : ('active' as const),
      lastLoginAt: authUser?.lastSignInAt,
      createdAt: String(row.created_at ?? new Date().toISOString()),
      updatedAt: String(row.updated_at ?? new Date().toISOString()),
    };
  });

  return NextResponse.json({ owners });
}

export async function POST(request: NextRequest) {
  const originCheck = enforceSameOrigin(request);
  if (!originCheck.ok) {
    return NextResponse.json({ error: originCheck.error }, { status: originCheck.status });
  }

  const auth = await requireSuperAdmin();
  if (!auth.ok) {
    return NextResponse.json({ error: auth.error }, { status: auth.status });
  }

  const rate = checkRateLimit(`owner-create:${auth.user.id}`, 10, 10 * 60 * 1000);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: 'Too many account creation requests. Please wait before trying again.' },
      { status: 429, headers: { 'Retry-After': String(rate.retryAfterSeconds) } },
    );
  }

  let body: {
    fullName?: string;
    email?: string;
    phone?: string;
    pharmacyId?: string;
    password?: string;
    confirmPassword?: string;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const fullName = body.fullName?.trim() ?? '';
  const email = body.email?.trim().toLowerCase() ?? '';
  const rawPhone = body.phone?.trim() ?? '';
  const phone = rawPhone || null;
  const pharmacyId = body.pharmacyId?.trim() ?? '';
  const password = body.password ?? '';
  const confirmPassword = body.confirmPassword;

  if (!fullName) {
    return NextResponse.json({ error: 'Owner full name is required.' }, { status: 400 });
  }
  if (!email || !EMAIL_RE.test(email)) {
    return NextResponse.json({ error: 'Enter a valid email address.' }, { status: 400 });
  }
  if (phone && !PHONE_RE.test(phone)) {
    return NextResponse.json({ error: 'Enter a valid phone number.' }, { status: 400 });
  }
  if (!pharmacyId) {
    return NextResponse.json({ error: 'Assign an active pharmacy.' }, { status: 400 });
  }
  if (password.length < 8) {
    return NextResponse.json(
      { error: 'Initial password must be at least 8 characters.' },
      { status: 400 },
    );
  }
  if (password.length > 128) {
    return NextResponse.json(
      { error: 'Initial password must be at most 128 characters.' },
      { status: 400 },
    );
  }
  if (confirmPassword !== undefined && confirmPassword !== password) {
    return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
  }

  // Verify the assigned pharmacy exists and is active.
  const { data: pharmacy, error: phError } = await auth.admin
    .from('pharmacies')
    .select('id, name, slug, status')
    .eq('id', pharmacyId)
    .maybeSingle<{ id: string; name: string; slug: string; status: string }>();

  if (phError || !pharmacy) {
    return NextResponse.json({ error: 'Assigned pharmacy was not found.' }, { status: 404 });
  }
  if (pharmacy.status !== 'active') {
    return NextResponse.json(
      { error: 'Cannot assign an owner to an inactive pharmacy.' },
      { status: 400 },
    );
  }

  // Prevent duplicate owner assignment for the same pharmacy.
  const { data: existingOwner } = await auth.admin
    .from('profiles')
    .select('id, full_name')
    .eq('role', 'pharmacy_owner')
    .eq('pharmacy_id', pharmacyId)
    .maybeSingle<{ id: string; full_name: string | null }>();

  if (existingOwner) {
    return NextResponse.json(
      {
        error: `This pharmacy already has an owner assigned (${existingOwner.full_name || 'existing owner'}).`,
      },
      { status: 409 },
    );
  }

  // Create Supabase Auth user with email_confirm: true (no email invite/sender required).
  const { data: createdAuth, error: createAuthError } =
    await auth.admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: fullName },
    });

  if (createAuthError || !createdAuth.user) {
    return NextResponse.json(
      { error: createAuthError?.message || 'Failed to create Supabase Auth user.' },
      { status: 400 },
    );
  }

  const newUserId = createdAuth.user.id;
  const now = new Date().toISOString();

  // Create matching public.profiles row — roll back Auth user immediately if this fails!
  let insertResult = await auth.admin
    .from('profiles')
    .insert({
      id: newUserId,
      full_name: fullName,
      phone,
      role: 'pharmacy_owner',
      pharmacy_id: pharmacyId,
    })
    .select('id, full_name, role, pharmacy_id, created_at, updated_at')
    .single<Record<string, unknown>>();

  let phoneSaved = true;
  if (insertResult.error && isMissingPhoneColumnError(insertResult.error.message)) {
    phoneSaved = false;
    insertResult = await auth.admin
      .from('profiles')
      .insert({
        id: newUserId,
        full_name: fullName,
        role: 'pharmacy_owner',
        pharmacy_id: pharmacyId,
      })
      .select('id, full_name, role, pharmacy_id, created_at, updated_at')
      .single<Record<string, unknown>>();
  }

  if (insertResult.error || !insertResult.data) {
    // Prevent orphaned Auth account on profile failure.
    await auth.admin.auth.admin.deleteUser(newUserId);
    console.error('[owners] profile insert failed and auth user rolled back:', insertResult.error?.message);
    return NextResponse.json(
      { error: 'Unable to finish creating the owner profile. No account was kept.' },
      { status: 500 },
    );
  }

  await writeServerAuditLog(auth.admin, {
    pharmacyId,
    actorId: auth.user.id,
    action: 'owner.created',
    entityType: 'profile',
    entityId: newUserId,
    details: {
      ownerName: fullName,
      ownerEmail: email,
      assignedPharmacyName: pharmacy.name,
      assignedPharmacySlug: pharmacy.slug,
      emailConfirmed: true,
    },
  });

  return NextResponse.json(
    {
      owner: {
        id: newUserId,
        fullName,
        email,
        roleId: 'pharmacy_owner',
        pharmacyId,
        phone: phoneSaved && phone ? phone : undefined,
        jobTitle: 'Pharmacy Owner',
        status: 'active',
        createdAt: String(insertResult.data.created_at ?? now),
        updatedAt: String(insertResult.data.updated_at ?? now),
      },
      phoneColumnMissing: !phoneSaved && Boolean(phone),
    },
    { status: 201 },
  );
}
