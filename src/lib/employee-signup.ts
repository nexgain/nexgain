// Employee sign-up: find the business by invite code, then create the employee
// profile in that business. Bank details and TFN are sent once, over HTTPS, and
// stored encrypted by the database; they're never logged or kept in the app.
import {
  signupBankForm,
  type EmployeeSignupData,
  type FoundBusiness,
  type SignupInsurance,
  type SignupQualification,
} from '@/components/employee-signup/types';
import { saveInsurance } from '@/data/contractors';
import { saveMySuper } from '@/data/employee-super';
import { addQualification } from '@/data/qualifications';
import { bankFormToColumns } from '@/lib/payment-files/bank-details';
import { bankFieldSetFor } from '@/lib/payment-files/countries';
import { supabase } from '@/lib/supabase';

type FoundRow = {
  id: string;
  name: string;
  logo: string | null;
  industry: string | null;
  industry_category: string | null;
  country?: string | null;
};

export async function findBusinessByCode(code: string): Promise<FoundBusiness | null> {
  const { data, error } = await supabase.rpc('find_business_by_code', { p_code: code.trim().toUpperCase() });
  if (error) throw error;
  const row = (data as FoundRow[])[0];
  // Which system the business uses (only booking businesses offer Commission / Chair renter).
  // Not critical: if the database update hasn't been run yet it's just left unknown.
  const system = row ? await supabase.rpc('business_system_by_code', { p_code: code.trim().toUpperCase() }) : null;
  // Booking businesses: the commission split, shown to people who pick Commission.
  const commission =
    system && !system.error && system.data === 'bookings'
      ? await supabase.rpc('business_commission_by_code', { p_code: code.trim().toUpperCase() })
      : null;
  const split = commission && !commission.error ? (commission.data as { workerPercent: number | string | null; collector: 'shop' | 'worker' } | null) : null;
  return row
    ? {
        id: row.id,
        name: row.name,
        logo: row.logo,
        industry: row.industry,
        industryCategory: row.industry_category,
        country: row.country ?? null,
        systemType: system && !system.error ? ((system.data as string | null) ?? null) : null,
        commission: split ? { workerPercent: split.workerPercent === null ? null : Number(split.workerPercent), collector: split.collector === 'worker' ? 'worker' : 'shop' } : null,
      }
    : null;
}

/**
 * NexGain Bookings chair renters and commission workers: saves their answer to
 * "Are you working under an ABN?" (and the ABN). Once only: after that the
 * owner changes it. Returns an error message, or null.
 */
export async function saveSignupAbn(hasAbn: boolean, abn: string): Promise<string | null> {
  const { error } = await supabase.rpc('booking_set_my_abn', { p_has_abn: hasAbn, p_abn: abn.replace(/\D/g, '') });
  if (!error) return null;
  console.warn('ABN answer was not saved at sign-up:', error.message);
  // Shown in "We couldn't upload: ..." on the last sign-up screen.
  return 'your ABN answer (ask the shop owner to set it on your profile)';
}

/** Name / email / phone the owner entered, for a personal invite link. null if it's not valid. */
export async function findInvite(code: string, inviteId: string) {
  const { data, error } = await supabase.rpc('get_invite', { p_code: code.trim().toUpperCase(), p_invite: inviteId });
  if (error) return null;
  const row = (data as { full_name: string; email: string | null; phone: string | null }[])[0];
  return row ? { fullName: row.full_name, email: row.email ?? '', phone: row.phone ?? '' } : null;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateOnly = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Creates the employee in the business. The person must already be signed in. */
export async function completeEmployeeSignup(data: EmployeeSignupData) {
  const { data: row, error } = await supabase.rpc('complete_employee_signup', {
    p_code: data.businessCode,
    p: {
      full_name: data.fullName.trim(),
      email: data.email.trim(),
      phone: data.phone.trim(),
      date_of_birth: data.dateOfBirth ? dateOnly(data.dateOfBirth) : '',
      address: data.address.trim(),
      position: data.position.trim(),
      employment_type: data.employmentType,
      // Contractors only (the database ignores them for other worker types).
      abn: data.employmentType === 'Contractor' ? data.abn.replace(/\D/g, '') : '',
      gst_registered: data.employmentType === 'Contractor' && data.gstRegistered === true,
      // Saved with the super choice below.
      super_fund: '',
      emergency_contact_name: data.emergencyName.trim(),
      emergency_contact_phone: data.emergencyPhone.trim(),
      // Only the boxes for the business's country (see bank-details.ts).
      ...bankFormToColumns(bankFieldSetFor(data.business?.country), signupBankForm(data)),
      // Contractors are paid by invoice: no TFN (they're never asked for one).
      tfn: data.employmentType === 'Contractor' ? '' : data.tfn,
      invite_id: data.inviteId ?? '',
    },
  });
  if (error) throw error;
  const created = row as { id: string; business_id: string };

  // Where their super is paid (employees only). The profile already exists, so a
  // problem here doesn't stop sign-up: they can finish it in My Profile, and the
  // owner sees "Missing details" until then. Nothing sensitive is logged.
  if (data.employmentType !== 'Contractor' && data.superForm.choice) {
    const problem = await saveMySuper(data.superForm, created.id);
    if (problem) console.warn('Super details were not saved at sign-up; the employee can add them in My Profile.');
  }

  // Contractors: their business name (optional). As above, a problem here doesn't
  // stop sign-up; they can add it in My Profile.
  if (data.employmentType === 'Contractor' && data.businessName.trim()) {
    const { error: nameError } = await supabase.from('employees').update({ business_name: data.businessName.trim() }).eq('id', created.id);
    if (nameError) console.warn('Business name was not saved at sign-up; the contractor can add it in My Profile.');
  }
  return created;
}

/**
 * Saves the qualifications added during sign-up (files go to private storage
 * that only the employee and their owner can open). Returns the names of any that failed.
 */
export async function saveQualifications(employee: { id: string; businessId: string }, qualifications: SignupQualification[]) {
  const failed: string[] = [];
  for (const q of qualifications) {
    try {
      await addQualification(employee, { name: q.name, licenceNumber: q.licenceNumber, issueDate: null, expiryDate: q.expiryDate, document: q.file });
    } catch {
      failed.push(q.name);
    }
  }
  return failed;
}

/**
 * Saves a contractor's insurance added during sign-up (files go to private
 * storage that only the contractor and their owner can open). Returns the names of any that failed.
 */
export async function saveSignupInsurance(employee: { id: string; businessId: string }, insurance: SignupInsurance[]) {
  const failed: string[] = [];
  for (const i of insurance) {
    try {
      await saveInsurance(employee, {
        kind: i.kind,
        provider: i.provider,
        policyNumber: i.policyNumber,
        expiryDate: i.expiryDate ? dateOnly(i.expiryDate) : null,
        document: i.file,
      });
    } catch {
      failed.push(`${i.kind} insurance`);
    }
  }
  return failed;
}
