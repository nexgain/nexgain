import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, BackHandler, Platform, StyleSheet, Text, View } from 'react-native';

import { SignupColors as C } from '@/components/signup/fields';
import { SignupShell } from '@/components/signup/signup-shell';
import { StepAccount } from '@/components/signup/step-account';
import { StepBusiness } from '@/components/signup/step-business';
import { StepConnect } from '@/components/signup/step-connect';
import { StepFinancial } from '@/components/signup/step-financial';
import { StepServices } from '@/components/signup/step-services';
import { StepSubscription } from '@/components/signup/step-subscription';
import { StepTeam } from '@/components/signup/step-team';
import { StepType } from '@/components/signup/step-type';
import { EMPTY_SIGNUP, STEP_NAMES, type SignupData } from '@/components/signup/types';
import {
  businessStore,
  createBusinessOnline,
  DEFAULT_REMINDER_SETTINGS,
  updateBusiness,
  type BusinessProfile,
} from '@/data/business';
import { saveSignupApps } from '@/data/business-apps';
import { saveBusinessPayment, updateBusinessPayment } from '@/data/invoices';
import { DEFAULT_SELECTED_COUNT, findIndustry, industryDefaults } from '@/data/industries';
import { signUp } from '@/lib/auth';
import { acceptTerms } from '@/lib/legal';
import { reloadSession } from '@/lib/session';
import { saveDefaultFund } from '@/data/employee-super';
import { businessUsesSuper } from '@/data/super-rules';
import { savePayrollBank } from '@/data/pay-runs';
import { homeFor, type SystemType } from '@/data/systems';
import { systemLink } from '@/components/leave/links';
import { systemPath } from '@/lib/nav';
import { countryNeedsBank, EMPTY_PAYER } from '@/lib/payment-files';
import { StepBookingServices } from '@/systems/bookings/components/signup/step-booking-services';
import { saveBookingSignup } from '@/systems/bookings/data/bookings';
import { StepRetailCategories } from '@/systems/retail/components/signup/step-retail-categories';
import { cleanCategories } from '@/systems/retail/constants/retail-business-types';
import { saveRetailSignup } from '@/systems/retail/data/retail';
import { StepStarterMenu } from '@/systems/hospitality/components/signup/step-starter-menu';
import { findHospitalityType } from '@/systems/hospitality/constants/hospitality-types';
import { saveStarterMenu } from '@/systems/hospitality/data/menu';
import { StepSalesTypes } from '@/systems/leisure/components/signup/step-sales-types';
import { cleanSalesTypes, findLeisureType } from '@/systems/leisure/constants/leisure-types';
import { parsePercent, StepRealEstate } from '@/systems/realestate/components/signup/step-real-estate';
import { DEFAULT_RE_SETTINGS, saveSignupReSettings } from '@/systems/realestate/data/realestate';
import { StepDelivery } from '@/systems/delivery/components/signup/step-delivery';
import { saveSignupDeliverySettings } from '@/systems/delivery/data/delivery';
import { StepEcommerce } from '@/systems/ecommerce/components/signup/step-ecommerce';
import { cleanEcCategories } from '@/systems/ecommerce/constants/ecommerce-types';
import { saveEcommerceSignup } from '@/systems/ecommerce/data/ecommerce';

const STEPS = [
  { title: 'Create your account', subtitle: "Let's get started. Create your NexGain owner account." },
  { title: 'Business details', subtitle: 'Tell us about your business.' },
  { title: 'Business type & details', subtitle: 'A few more details about how your business runs.' },
  { title: 'Services you provide', subtitle: 'Choose the services you offer. These appear when you create quotes and invoices.' },
  { title: 'Subscription & payment', subtitle: 'Start your NexGain subscription.' },
  { title: 'Financial year & accounting', subtitle: 'Set up how NexGain handles your financial year and GST.' },
  { title: 'Email, bank & accounting', subtitle: 'How you send quotes and invoices, and where customers pay you.' },
  { title: 'Team & payroll setup', subtitle: 'Invite your team to join your business on NexGain.' },
];

const EMAIL_STEP = 6;
const TEAM_STEP = 7;

/** Which system the business uses: the chosen industry's, or the owner's choice for their own industry. */
function systemOfSignup(data: SignupData): SystemType {
  if (data.systemType === 'hospitality') return 'hospitality';
  if (data.systemType === 'leisure') return 'leisure';
  if (data.systemType === 'realestate') return 'realestate';
  if (data.systemType === 'delivery') return 'delivery';
  if (data.systemType === 'ecommerce' && data.ecType) return 'ecommerce';
  if (data.systemType === 'bookings' && data.bookingTypes.length > 0) return 'bookings';
  if (data.systemType === 'retail' && data.retailType) return 'retail';
  const industry = data.industry?.category ? findIndustry(data.industry.name) : null;
  return industry?.system ?? (data.systemType === 'bookings' ? 'bookings' : 'service');
}

/** The business details from sign-up, in the shape the rest of the app uses. */
function toProfile(data: SignupData): Omit<BusinessProfile, 'id' | 'inviteCode' | 'createdAt'> {
  return {
    ownerName: data.fullName.trim(),
    email: data.email.trim(),
    businessName: data.businessName.trim(),
    logo: data.logo,
    abn: data.abn,
    industry: data.industry?.name ?? data.industryText.trim(),
    industryCategory: data.industry?.category ?? null,
    businessType: data.businessType,
    teamSize: data.teamSize,
    vehicles: data.vehicles,
    yearsOperating: data.yearsOperating ?? '',
    services: data.services,
    plan: 'basic',
    financialYearStartMonth: data.financialYearStartMonth,
    // GST only applies to Australian businesses.
    gstRegistered: businessUsesSuper({ country: data.country }) && data.gstRegistered,
    currency: data.currency,
    country: data.country,
    trackGstInReports: data.trackGstInReports,
    bankConnected: false,
    accountingSoftware: null,
    emailApp: data.emailApp,
    businessEmail: data.businessEmail.trim(),
    phone: '',
    reminders: DEFAULT_REMINDER_SETTINGS,
    systemType: systemOfSignup(data),
  };
}

/** NexGain E-commerce: the sign-up answers, saved with ec_save_signup. */
function ecommerceSignup(data: SignupData) {
  return {
    type: data.ecType ?? 'other',
    channels: data.ecChannels,
    fulfilment: data.ecFulfilment,
    hasStaff: data.ecHasStaff === true,
    contractors: data.ecContractors === true,
    inPerson: data.ecInPerson === true,
    categories: cleanEcCategories(data.ecCategories),
  };
}

/**
 * Owner sign-up: 8 steps. Leaving step 7 creates the real account and the
 * business online (so step 8 can show the real invite code); finishing opens the Dashboard.
 */
export default function OwnerSignupScreen() {
  const [step, setStep] = useState(0);
  const [data, setData] = useState<SignupData>(EMPTY_SIGNUP);
  const [inviteCode, setInviteCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const update = (changes: Partial<SignupData>) => setData((d) => ({ ...d, ...changes }));
  const accountCreated = inviteCode !== null;

  function goBack() {
    setError(null);
    if (step > 0) {
      setStep(step - 1);
    } else if (router.canGoBack()) {
      router.back();
    } else {
      router.replace('/owner-access');
    }
  }

  // Android's back button steps back through sign-up instead of leaving it.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 0) return false;
      setStep((s) => s - 1);
      return true;
    });
    return () => sub.remove();
  }, [step]);

  async function createAccount() {
    setBusy(true);
    setError(null);
    try {
      // The password goes straight to Supabase's secure login system; the app never stores it.
      const signUpError = await signUp(data.email, data.password, data.fullName);
      if (signUpError) {
        setError(signUpError);
        if (signUpError.includes('already exists')) setStep(0);
        return false;
      }
      // The Terms of Service and Privacy Policy they ticked on the first step (saved with the version).
      const termsProblem = await acceptTerms('owner');
      if (termsProblem) console.warn('Terms acceptance not saved at sign-up:', termsProblem);
      const business = await createBusinessOnline(toProfile(data));
      updateBusinessPayment({
        accountName: data.bankAccountName,
        bsb: data.bankBsb,
        account: data.bankAccountNumber,
      });
      await saveBusinessPayment().catch((e) => console.warn('Could not save bank details:', e.message));
      if (business.id) await saveSignupApps(business.id, data.apps);
      // NexGain Bookings: the business types, "do you do the work yourself?" and the services.
      if (business.id && systemOfSignup(data) === 'bookings') {
        const saved = await saveBookingSignup(business.id, {
          typeIds: data.bookingTypes,
          ownerWorks: data.ownerWorks ?? true,
          services: data.bookingServices
            .filter((x) => x.selected && x.name.trim())
            .map((x) => ({ name: x.name, minutes: x.minutes, price: x.price, category: x.category })),
        });
        if (saved) console.warn('Your services were not saved; they can be added in Services & Prices.', saved);
      }
      // NexGain Retail: the business type and its product categories.
      if (business.id && systemOfSignup(data) === 'retail') {
        const saved = await saveRetailSignup(business.id, {
          typeId: data.retailType!,
          categories: cleanCategories(data.retailCategories),
        });
        if (saved) console.warn('Your product categories were not saved; they can be added in Stock › Categories.', saved);
      }
      // NexGain Hospitality: the starter menu categories.
      if (business.id && systemOfSignup(data) === 'hospitality') {
        const saved = await saveStarterMenu(business.id, data.menuCategories);
        if (saved) console.warn('Your menu categories were not saved; they can be added on the Menu page.', saved);
      }
      // NexGain Entertainment & Leisure: the venue's sales types (saved like a menu's
      // sections, in menu_categories, so the shared sales engine splits income by them).
      if (business.id && systemOfSignup(data) === 'leisure') {
        const saved = await saveStarterMenu(business.id, cleanSalesTypes(data.leisureSalesTypes));
        if (saved) console.warn('Your sales types were not saved; they can be added in Sales › Sales types.', saved);
      }
      // NexGain Real Estate: solo or agency, the default fee % and commission split.
      if (business.id && systemOfSignup(data) === 'realestate') {
        const saved = await saveSignupReSettings(business.id, {
          mode: data.reMode ?? 'solo',
          defaultFeePercent: parsePercent(data.reFeePercent, 20) ?? DEFAULT_RE_SETTINGS.defaultFeePercent,
          defaultSplitPercent: parsePercent(data.reSplitPercent, 100) ?? DEFAULT_RE_SETTINGS.defaultSplitPercent,
        });
        if (saved) console.warn('Your real estate settings were not saved; set them in More › Real estate settings.', saved);
      }
      // NexGain Delivery & Logistics: the depot and the usual driver pay (the start of each pay agreement).
      if (business.id && systemOfSignup(data) === 'delivery') {
        const saved = await saveSignupDeliverySettings(business.id, data);
        if (saved) console.warn('Your delivery settings were not saved; set them in More › Settings.', saved);
      }
      // NexGain E-commerce: where they sell, fulfilment, staff / contractors / in person, categories.
      if (business.id && systemOfSignup(data) === 'ecommerce') {
        const saved = await saveEcommerceSignup(ecommerceSignup(data));
        if (saved) console.warn('Your store details were not saved; set them in More › Settings.', saved);
      }
      // New Zealand: the owner's bank decides which payroll file to make (changeable in Payroll bank details).
      if (business.id && countryNeedsBank(data.country) && data.bank) {
        await savePayrollBank({ ...EMPTY_PAYER, country: data.country, bankName: data.bank }).catch(() =>
          console.warn('Your bank was not saved; it can be chosen in Payroll bank details.'),
        );
      }
      // Australian businesses: the default super fund, saved against the business
      // (not online stores with no staff: none was asked for).
      if (business.id && businessUsesSuper({ country: data.country }) && !noStaffStore) {
        const saved = await saveDefaultFund(business.id, { name: data.superFundName, usi: data.superFundUsi, abn: data.superFundAbn });
        if (!saved) console.warn('The default super fund was not saved; it can be added in Business Profile.');
      }
      // Start loading the new owner's data and live notifications.
      await reloadSession();
      setInviteCode(business.inviteCode);
      return true;
    } catch (e) {
      setError(`We couldn't create your business: ${e instanceof Error ? e.message : 'please try again.'}`);
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function goNext() {
    if (busy) return;
    setError(null);
    const industryName = data.industry?.name ?? null;
    const industry = data.industry?.category && industryName ? findIndustry(industryName) : null;

    // Entering Business Type: pre-fill sensible defaults for a newly chosen industry.
    if (step === 1 && industryName !== data.prefilledFor) {
      update({ ...industryDefaults(industry), prefilledFor: industryName });
    }
    // Entering Services: tick the most common services for a newly chosen industry.
    if (step === 2 && industryName !== data.servicesFor) {
      update({ services: industry ? industry.services.slice(0, DEFAULT_SELECTED_COUNT) : [], servicesFor: industryName });
    }
    // Entering the starter menu (hospitality): suggest the chosen type's menu categories.
    if (step === 2 && data.systemType === 'hospitality' && data.hospitalityType !== data.menuCategoriesFor) {
      update({ menuCategories: findHospitalityType(data.hospitalityType)?.menu ?? [], menuCategoriesFor: data.hospitalityType });
    }
    // Entering the sales types (leisure): suggest the chosen venue type's sales types.
    if (step === 2 && data.systemType === 'leisure' && data.leisureType !== data.leisureSalesTypesFor) {
      update({ leisureSalesTypes: findLeisureType(data.leisureType)?.salesTypes ?? [], leisureSalesTypesFor: data.leisureType });
    }
    // Entering Email & Bank: suggest the sign-up email as the business email.
    if (step === EMAIL_STEP - 1 && !data.businessEmail.trim()) {
      update({ businessEmail: data.email.trim() });
    }
    // Entering Team & Payroll: create the account and business (only once).
    if (step === TEAM_STEP - 1 && !accountCreated) {
      const ok = await createAccount();
      if (!ok) return;
    }
    setStep(step + 1);
  }

  function finish() {
    // Save any business details changed after the account was created (e.g. by going back a step).
    const { email: _email, ...editable } = toProfile(data);
    updateBusiness(editable);
    updateBusinessPayment({ accountName: data.bankAccountName, bsb: data.bankBsb, account: data.bankAccountNumber });
    const businessId = businessStore.get()?.id;
    if (businessId) saveSignupApps(businessId, data.apps).catch(() => {});
    // Real estate: save solo/agency, fee and split again (they may have gone back and changed them).
    if (businessId && soloAgent !== null) {
      saveSignupReSettings(businessId, {
        mode: data.reMode ?? 'solo',
        defaultFeePercent: parsePercent(data.reFeePercent, 20) ?? DEFAULT_RE_SETTINGS.defaultFeePercent,
        defaultSplitPercent: parsePercent(data.reSplitPercent, 100) ?? DEFAULT_RE_SETTINGS.defaultSplitPercent,
      }).catch(() => {});
    }
    // Delivery: save the depot and driver pay again (they may have gone back and changed them).
    if (businessId && systemOfSignup(data) === 'delivery') saveSignupDeliverySettings(businessId, data).catch(() => {});
    // E-commerce: save the answers again (they may have gone back and changed them).
    if (businessId && system === 'ecommerce') saveEcommerceSignup(ecommerceSignup(data)).catch(() => {});
    // Booking businesses open NexGain Bookings; everyone else the usual dashboard.
    router.replace(homeFor('owner', businessStore.get()));
    // Australia: Single Touch Payroll setup comes next (they can tap "Set up later").
    // Solo real estate agents and online stores with no staff have no employees, so no STP.
    if (businessStore.get()?.country === 'AU' && !soloAgent && !noStaffStore) setTimeout(() => router.push(systemPath(systemLink('/stp/setup')) as never), 0);
  }

  const stepProps = { data, update, onNext: goNext };
  const system = systemOfSignup(data);
  const hospitality = system === 'hospitality';
  const leisure = system === 'leisure';
  const realEstate = system === 'realestate';
  const delivery = system === 'delivery';
  /** Real estate: true for "It's just me", false for an agency, null for every other system. */
  const soloAgent = realEstate ? data.reMode !== 'agency' : null;
  const ecommerce = system === 'ecommerce';
  /** E-commerce "No, just me": no staff to invite, no payroll. */
  const noStaffStore = ecommerce && data.ecHasStaff === false;
  const subtitle =
    step === 3 && ecommerce
      ? 'Where you sell, how orders go out, and your team.'
      : step === TEAM_STEP && noStaffStore
        ? 'Your NexGain E-commerce account is ready.'
      : step === 3 && realEstate
      ? 'How you work, and your usual fee.'
      : step === 3 && delivery
        ? 'Your depot, and how drivers are usually paid.'
        : step === EMAIL_STEP && delivery
          ? 'How you send emails, and the bank account clients pay into.'
      : step === TEAM_STEP && soloAgent
        ? 'Your NexGain Real Estate account is ready.'
        : step === EMAIL_STEP && realEstate
        ? 'How you send emails, and the bank account your fees are paid into.'
        : step === 3 && system === 'bookings'
      ? 'Choose the services you offer. Customers pick from these when they book.'
      : step === 3 && system === 'retail'
        ? 'The groups your products go in. You add the products themselves in Stock.'
        : step === 3 && hospitality
          ? 'Your menu’s sections. Each business type starts with a layout that suits it.'
          : step === 3 && leisure
            ? 'How your venue makes money. Each venue type starts with the sales types that suit it.'
            : step === EMAIL_STEP && hospitality
              ? 'How you send emails (like supplier orders), and your bank details.'
              : step === EMAIL_STEP && leisure
                ? 'How you send invoices for parties and groups, and your bank details.'
                : STEPS[step].subtitle;

  return (
    <SignupShell
      steps={
        hospitality
          ? STEP_NAMES.map((n) => (n === 'Services' ? 'Menu' : n))
          : leisure
            ? STEP_NAMES.map((n) => (n === 'Services' ? 'Sales types' : n))
            : realEstate
              ? STEP_NAMES.map((n) => (n === 'Services' ? 'How you work' : soloAgent && n === 'Team & Payroll' ? 'Finish' : n))
              : delivery
                ? STEP_NAMES.map((n) => (n === 'Services' ? 'Delivery setup' : n === 'Team & Payroll' ? 'Invite drivers' : n))
                : ecommerce
                  ? STEP_NAMES.map((n) => (n === 'Services' ? 'Your store' : noStaffStore && n === 'Team & Payroll' ? 'Finish' : n))
                  : STEP_NAMES
      }
      step={step}
      title={
        step === 3 && hospitality
          ? 'Your starter menu'
          : step === 3 && leisure
            ? 'Your sales types'
            : step === 3 && system === 'retail'
              ? 'Product categories'
              : step === 3 && realEstate
                ? 'How you work'
                : step === 3 && delivery
                  ? 'Your delivery setup'
                : step === 3 && ecommerce
                  ? 'Your online store'
                : step === TEAM_STEP && (soloAgent || noStaffStore)
                  ? 'You’re all set'
                  : STEPS[step].title
      }
      subtitle={subtitle}
      onBack={goBack}
      onSelectStep={(s) => {
        setError(null);
        setStep(s);
      }}>
      {error && (
        <View style={styles.error} accessibilityRole="alert">
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
      {step === 0 && accountCreated && (
        <Text style={styles.note}>Your account has already been created. Changes to your email or password here won&apos;t be saved.</Text>
      )}
      {step === 0 && <StepAccount {...stepProps} />}
      {step === 1 && <StepBusiness {...stepProps} />}
      {step === 2 && <StepType {...stepProps} />}
      {step === 3 &&
        (system === 'bookings' ? (
          <StepBookingServices {...stepProps} />
        ) : system === 'retail' ? (
          <StepRetailCategories {...stepProps} />
        ) : hospitality ? (
          <StepStarterMenu {...stepProps} />
        ) : leisure ? (
          <StepSalesTypes {...stepProps} />
        ) : realEstate ? (
          <StepRealEstate {...stepProps} />
        ) : delivery ? (
          <StepDelivery {...stepProps} />
        ) : ecommerce ? (
          <StepEcommerce {...stepProps} />
        ) : (
          <StepServices {...stepProps} />
        ))}
      {step === 4 && <StepSubscription {...stepProps} />}
      {step === 5 && <StepFinancial {...stepProps} />}
      {step === 6 && <StepConnect {...stepProps} accountCreated={accountCreated} ensureAccount={async () => accountCreated || createAccount()} />}
      {step === 6 && busy && (
        <View style={styles.busy}>
          <ActivityIndicator color={C.primary} />
          <Text style={styles.note}>Creating your account and business…</Text>
        </View>
      )}
      {step === TEAM_STEP && inviteCode && (
        <StepTeam
          inviteCode={inviteCode}
          onFinish={finish}
          solo={soloAgent === true || noStaffStore}
          soloMessage={
            noStaffStore
              ? 'It’s just you for now, so there’s no payroll or staff to set up. If you hire staff later, switch on “I have staff” in More › Settings.'
              : undefined
          }
        />
      )}
    </SignupShell>
  );
}

const styles = StyleSheet.create({
  error: {
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: C.dangerBorder,
    backgroundColor: C.dangerSoft,
  },
  errorText: {
    color: C.danger,
    fontSize: 14,
    lineHeight: 20,
  },
  busy: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  note: {
    color: C.textSecondary,
    fontSize: 14,
  },
});
