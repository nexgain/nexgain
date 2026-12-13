import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { BackHandler, Platform, StyleSheet, Text, View } from 'react-native';

import { StepAccount } from '@/components/employee-signup/step-account';
import { StepAdditional } from '@/components/employee-signup/step-additional';
import { StepBank } from '@/components/employee-signup/step-bank';
import { StepJoin } from '@/components/employee-signup/step-join';
import { StepPersonal } from '@/components/employee-signup/step-personal';
import { StepReview } from '@/components/employee-signup/step-review';
import { StepSuper } from '@/components/employee-signup/step-super';
import { StepSuccess } from '@/components/employee-signup/step-success';
import { asksAboutAbn, EMPTY_EMPLOYEE_SIGNUP, employeeSteps, type EmployeeSignupData, type EmployeeStepId } from '@/components/employee-signup/types';
import { SignupColors as C } from '@/components/signup/fields';
import { SignupShell } from '@/components/signup/signup-shell';
import { businessStore } from '@/data/business';
import { homeFor } from '@/data/systems';
import { signUp } from '@/lib/auth';
import { acceptTerms } from '@/lib/legal';
import { completeEmployeeSignup, findInvite, saveQualifications, saveSignupAbn, saveSignupInsurance } from '@/lib/employee-signup';
import { registerAsAgent } from '@/systems/realestate/data/realestate';
import { StepDriver } from '@/systems/delivery/components/signup/step-driver';
import { registerDriver } from '@/systems/delivery/data/delivery';
import { reloadSession } from '@/lib/session';
import { supabase } from '@/lib/supabase';

/** Shown after the last step. */
const SUCCESS = -1;

/**
 * Employee sign-up: 6 or 7 steps ("Your super fund" only for Australian
 * businesses; see employeeSteps) plus a success screen. Opens with ?code=... from an
 * invite link, plus &invite=... from the owner's personal invite (pre-fills their details).
 */
export default function EmployeeSignupScreen() {
  const params = useLocalSearchParams<{ code?: string; invite?: string }>();
  const [data, setData] = useState<EmployeeSignupData>(() =>
    params.code
      ? { ...EMPTY_EMPLOYEE_SIGNUP, code: params.code.toUpperCase(), inviteId: params.invite ?? null }
      : EMPTY_EMPLOYEE_SIGNUP,
  );
  const [step, setStep] = useState(0);
  const [returnToReview, setReturnToReview] = useState(false);
  // "I agree to the Worker Terms and Privacy Policy" on the Review step (unticked to start).
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedUploads, setFailedUploads] = useState<string[]>([]);
  const [joinedBusiness, setJoinedBusiness] = useState('');

  const update = (changes: Partial<EmployeeSignupData>) => setData((d) => ({ ...d, ...changes }));
  const steps = employeeSteps(data);
  const stepNames = steps.map((s) => s.name);
  const REVIEW = steps.length - 1;
  const indexOf = (id: EmployeeStepId) => steps.findIndex((s) => s.id === id);
  const current = steps[step]?.id;

  // Personal invite: fill in what the owner already entered (only empty fields).
  useEffect(() => {
    if (!params.code || !params.invite) return;
    let cancelled = false;
    findInvite(params.code, params.invite).then((invite) => {
      if (!invite || cancelled) return;
      setData((d) => ({
        ...d,
        fullName: d.fullName || invite.fullName,
        email: d.email || invite.email,
        phone: d.phone || invite.phone,
      }));
    });
    return () => {
      cancelled = true;
    };
  }, [params.code, params.invite]);

  function goBack() {
    setError(null);
    if (step > 0) setStep(step - 1);
    else if (router.canGoBack()) router.back();
    else router.replace('/employee-access');
  }

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step <= 0) return false;
      setStep((s) => s - 1);
      return true;
    });
    return () => sub.remove();
  }, [step]);

  // The steps change once the business (and its country) is known: stay on a real step.
  if (step !== SUCCESS && step > REVIEW) setStep(REVIEW);

  function goNext() {
    setError(null);
    if (returnToReview) {
      setReturnToReview(false);
      setStep(REVIEW);
      return;
    }
    // Pre-fill the name on Personal Details from step 1.
    setStep(step + 1);
  }

  async function createAccount() {
    if (busy || !agreedToTerms) return;
    setBusy(true);
    setError(null);
    try {
      // Reuse the account if a previous attempt already created it (e.g. connection dropped).
      const { data: existing } = await supabase.auth.getUser();
      const signedInAsThem = existing.user?.email?.toLowerCase() === data.email.trim().toLowerCase();
      if (!signedInAsThem) {
        const signUpError = await signUp(data.email, data.password, data.fullName);
        if (signUpError) {
          setError(signUpError);
          if (signUpError.includes('already exists')) setStep(0);
          return;
        }
      }
      const employee = await completeEmployeeSignup(data);
      // The Worker Terms and Privacy Policy they ticked on the Review step (saved with the version).
      const termsProblem = await acceptTerms('worker');
      if (termsProblem) console.warn('Terms acceptance not saved at sign-up:', termsProblem);
      const saved = { id: employee.id, businessId: employee.business_id };
      // NexGain Bookings chair renters and commission workers: "Are you working under an ABN?"
      const abnProblem = asksAboutAbn(data.employmentType) && data.hasAbn !== null ? await saveSignupAbn(data.hasAbn, data.abn) : null;
      // NexGain Real Estate agencies: their role and how they're paid (the owner confirms it on the Agents page).
      const num = (t: string) => (t.trim() === '' || !Number.isFinite(Number(t)) ? null : Number(t));
      const agentProblem =
        data.business?.systemType === 'realestate' && data.rePayType
          ? await registerAsAgent(data.position.trim(), data.rePayType, {
              licence: data.reLicence,
              experienceMonths: num(data.reExperience),
              splitPercent: num(data.reSplit),
              basePay: num(data.reBasePay),
            })
          : null;
      const failed = [
        ...(await saveQualifications(saved, data.qualifications)),
        // Contractors only (nobody else is asked for insurance).
        ...(data.employmentType === 'Contractor' ? await saveSignupInsurance(saved, data.insurance) : []),
        ...(abnProblem ? [abnProblem] : []),
        ...(agentProblem ? [agentProblem] : []),
        // NexGain Delivery & Logistics drivers: licence, e-tag and fuel card (encrypted by the database).
        ...(data.business?.systemType === 'delivery' ? await registerDriver(saved, data) : []),
      ];
      await reloadSession();
      setFailedUploads(failed);
      setJoinedBusiness(data.business?.name ?? 'your employer');
      // Don't keep sensitive details in memory once they're saved.
      setData((d) => ({ ...d, password: '', bsb: '', accountNumber: '', iban: '', bic: '', tfn: '', dlFuelCardNumber: '' }));
      setStep(SUCCESS);
    } catch (e) {
      const message = e instanceof Error ? e.message : '';
      setError(
        message.includes("couldn't find a business")
          ? "We couldn't find a business with that code. Check with your employer."
          : message.includes('already joined')
            ? 'This account has already joined a business. Please log in instead.'
            : `We couldn't create your account. ${message || 'Please try again.'}`,
      );
    } finally {
      setBusy(false);
    }
  }

  const nextLabel = returnToReview ? 'Back to Review' : 'Next';
  const stepProps = { data, update, onNext: goNext, nextLabel };

  if (step === SUCCESS) {
    return (
      <SignupShell steps={stepNames} complete step={REVIEW} title="" onBack={() => {}} onSelectStep={() => {}}>
        <StepSuccess businessName={joinedBusiness} failedUploads={failedUploads} onDashboard={() => router.replace(homeFor('employee', businessStore.get()))} />
      </SignupShell>
    );
  }

  return (
    <SignupShell
      steps={stepNames}
      step={step}
      title={steps[step].title}
      subtitle={steps[step].subtitle}
      onBack={goBack}
      onSelectStep={(s) => {
        setError(null);
        setReturnToReview(false);
        setStep(s);
      }}>
      {error && (
        <View style={styles.error} accessibilityRole="alert">
          <Text style={styles.errorText}>{error}</Text>
        </View>
      )}
      {current === 'account' && <StepAccount {...stepProps} />}
      {current === 'join' && <StepJoin {...stepProps} />}
      {current === 'personal' && <StepPersonal {...stepProps} />}
      {current === 'bank' && <StepBank {...stepProps} />}
      {current === 'super' && <StepSuper {...stepProps} />}
      {current === 'additional' && <StepAdditional {...stepProps} />}
      {current === 'driver' && <StepDriver {...stepProps} />}
      {current === 'review' && (
        <StepReview
          data={data}
          busy={busy}
          agreed={agreedToTerms}
          onAgree={setAgreedToTerms}
          onCreate={createAccount}
          onEdit={(id) => {
            setReturnToReview(true);
            setStep(Math.max(0, indexOf(id)));
          }}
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
});
