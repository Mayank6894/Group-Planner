import React, { useEffect, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import type { User } from 'firebase/auth';
import { doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  ArrowLeft,
  Bell,
  CalendarCheck,
  CheckCircle2,
  KeyRound,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType, signInWithGoogle } from '../firebase';
import { VALIDATION_LIMITS } from '../types';
import type { GenderOption } from '../types';
import { requestNotificationPermission } from '../utils/notifications';
import { PWAInstallButton } from './PWAInstallButton';

interface OnboardingFlowProps {
  firebaseUser: User | null;
  pendingInviteCode: string | null;
  onCompleted: () => void;
}

const COUNTRY_CODES = [
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+91', label: 'India (+91)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+49', label: 'Germany (+49)' },
  { code: '+65', label: 'Singapore (+65)' },
];

export const OnboardingFlow: React.FC<OnboardingFlowProps> = ({
  firebaseUser,
  pendingInviteCode,
  onCompleted,
}) => {
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');

  // Step within signed-in onboarding: 'details' -> 'otp'
  const [step, setStep] = useState<'details' | 'otp'>('details');

  const [fullName, setFullName] = useState(firebaseUser?.displayName || '');
  const [email, setEmail] = useState(firebaseUser?.email || '');
  const [countryCode, setCountryCode] = useState('+91');
  const [mobileLocal, setMobileLocal] = useState('');
  const [gender, setGender] = useState<GenderOption>('prefer-not-to-say');
  const [notificationsEnabled, setNotificationsEnabled] = useState(false);

  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const [previewOtp, setPreviewOtp] = useState('');
  const [otpLoading, setOtpLoading] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [resendSeconds, setResendSeconds] = useState(0);
  const [formError, setFormError] = useState('');

  useEffect(() => {
    if (firebaseUser) {
      if (firebaseUser.displayName && !fullName) setFullName(firebaseUser.displayName);
      if (firebaseUser.email && !email) setEmail(firebaseUser.email);
    }
  }, [firebaseUser, fullName, email]);

  useEffect(() => {
    if (resendSeconds <= 0) return;
    const timer = setInterval(() => {
      setResendSeconds((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendSeconds]);

  const normalizedFullMobile = `${countryCode}${mobileLocal.replace(/[\s\-()]/g, '')}`;
  const otpCode = otpDigits.join('');

  const handleGoogleSignIn = async () => {
    setAuthError('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in right now. Please try again.');
    } finally {
      setSigningIn(false);
    }
  };

  const requestOtpCode = async (): Promise<boolean> => {
    if (!firebaseUser) return false;
    setFormError('');
    setOtpLoading(true);
    try {
      const idToken = await firebaseUser.getIdToken();
      const resp = await fetch('/api/otp/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ mobileNumber: normalizedFullMobile }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string; previewOtp?: string };
      if (!resp.ok || !data.ok) {
        setFormError(data.error || 'Could not send OTP.');
        return false;
      }
      setPreviewOtp(data.previewOtp || '');
      setOtpDigits(['', '', '', '', '', '']);
      setResendSeconds(30);
      return true;
    } catch {
      setFormError('Network issue while sending OTP. Please check your connection.');
      return false;
    } finally {
      setOtpLoading(false);
    }
  };

  const handleProceedToOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = fullName.trim().slice(0, VALIDATION_LIMITS.MAX_FULL_NAME);
    const cleanEmail = email.trim().slice(0, VALIDATION_LIMITS.MAX_EMAIL);
    const digitsOnly = mobileLocal.replace(/\D/g, '');

    if (!cleanName) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setFormError('Please enter a valid email address.');
      return;
    }
    if (digitsOnly.length < 6 || digitsOnly.length > 15) {
      setFormError('Please enter a valid 6 to 15 digit mobile number.');
      return;
    }

    const ok = await requestOtpCode();
    if (ok) {
      setStep('otp');
      setTimeout(() => otpInputRefs.current[0]?.focus(), 80);
    }
  };

  const handleOtpDigitChange = (idx: number, val: string) => {
    const clean = val.replace(/\D/g, '');
    if (clean.length > 1) {
      // Handle paste of full 6-digit code
      const chars = clean.slice(0, 6).split('');
      const next = ['', '', '', '', '', ''];
      chars.forEach((c, i) => {
        next[i] = c;
      });
      setOtpDigits(next);
      const focusIdx = Math.min(chars.length, 5);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...otpDigits];
    next[idx] = clean;
    setOtpDigits(next);
    if (clean && idx < 5) {
      otpInputRefs.current[idx + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
      otpInputRefs.current[idx - 1]?.focus();
    }
  };

  const handleVerifyAndSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    if (!/^[0-9]{6}$/.test(otpCode)) {
      setFormError('Please enter all 6 digits of your verification code.');
      return;
    }

    setOtpLoading(true);
    setFormError('');

    try {
      const idToken = await firebaseUser.getIdToken();
      const resp = await fetch('/api/otp/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          mobileNumber: normalizedFullMobile,
          code: otpCode,
        }),
      });
      const data = (await resp.json()) as { verified?: boolean; error?: string };
      if (!resp.ok || !data.verified) {
        setFormError(data.error || 'Incorrect OTP code. Please try again.');
        setOtpLoading(false);
        return;
      }

      setSavingProfile(true);
      if (notificationsEnabled) {
        await requestNotificationPermission();
      }

      const cleanName = fullName.trim().slice(0, VALIDATION_LIMITS.MAX_FULL_NAME);
      const cleanEmail = email.trim().slice(0, VALIDATION_LIMITS.MAX_EMAIL);

      const batch = writeBatch(db);
      const userRef = doc(db, 'users', firebaseUser.uid);
      const publicRef = doc(db, 'userPublic', firebaseUser.uid);

      batch.set(userRef, {
        uid: firebaseUser.uid,
        fullName: cleanName,
        email: cleanEmail,
        mobileNumber: normalizedFullMobile.slice(0, VALIDATION_LIMITS.MAX_MOBILE),
        gender,
        otpVerified: true,
        notificationsEnabled,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(publicRef, {
        uid: firebaseUser.uid,
        displayName: cleanName,
        updatedAt: serverTimestamp(),
      });

      await batch.commit();
      onCompleted();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${firebaseUser.uid}`);
    } finally {
      setOtpLoading(false);
      setSavingProfile(false);
    }
  };

  const currentStepNumber = !firebaseUser ? 1 : step === 'details' ? 2 : 3;

  return (
    <div className="min-h-screen bg-[#F6F8F6] text-[#1A2421] flex flex-col justify-center py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl w-full mx-auto">
        {pendingInviteCode && (
          <div className="mb-6 rounded-2xl bg-[#E8F1EC] border border-[#C6DBD0] px-5 py-4 flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-[#1F4E45]">You were invited to a shared reminder</p>
              <p className="text-xs text-[#3C5B52] mt-0.5">
                Complete your profile and OTP verification below to automatically sync the event into your calendar.
              </p>
            </div>
            <span className="font-mono-nums text-xs font-medium text-[#2D6A5E] whitespace-nowrap">
              Invite #{pendingInviteCode.slice(0, 8)}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 bg-white border border-[#DDE5DF] rounded-3xl overflow-hidden shadow-sm">
          {/* Left Panel: Calm visual story & clear instructions */}
          <div className="lg:col-span-5 bg-[#EFF4F0] p-6 sm:p-8 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#DDE5DF]">
            <div>
              <div className="flex items-center justify-between gap-4">
                <span className="font-display text-lg font-bold tracking-tight text-[#1A2421]">
                  Group Planner
                </span>
                <PWAInstallButton />
              </div>

              <h1 className="mt-5 text-2xl sm:text-3xl font-semibold tracking-tight text-[#1A2421] leading-snug">
                Group Planner — Shared To Do Reminders
              </h1>
              <p className="mt-3 text-sm text-[#4F625B] leading-relaxed">
                Built for family &amp; friends, office teams, travel trips, daily medicine schedules, insurance agents, and schools — with shared calendars, assigned tasks, expense splits, and media context.
              </p>

              <div className="mt-6 rounded-2xl overflow-hidden border border-[#DDE5DF] bg-[#E3EBE6] aspect-[4/3]">
                <img
                  src="/src/assets/images/welcome_calm_calendar_1797149836511.jpg"
                  alt="Morning planner, ceramic tea mug, eucalyptus branch, and brass reminder bell"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>

            <div className="mt-6 pt-5 border-t border-[#DDE5DF] space-y-3 text-xs text-[#4F625B]">
              <div className="flex items-start gap-2.5">
                <CalendarCheck className="w-4 h-4 text-[#2D6A5E] shrink-0 mt-0.5" />
                <span><strong className="text-[#1A2421]">1. Verify once:</strong> Add your name, email, mobile number, gender, and confirm via 6-digit OTP.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Users className="w-4 h-4 text-[#2D6A5E] shrink-0 mt-0.5" />
                <span><strong className="text-[#1A2421]">2. Invite &amp; sync:</strong> Share an invite link with family, colleagues, clients, or classmates with custom roles.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Bell className="w-4 h-4 text-[#2D6A5E] shrink-0 mt-0.5" />
                <span><strong className="text-[#1A2421]">3. Never miss a deadline:</strong> Daily medicine timings, policy renewals, class tasks, snooze, and offline sync.</span>
              </div>
            </div>
          </div>

          {/* Right Panel: 3-Step Onboarding Progress */}
          <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center">
            {/* Step Progress Indicator */}
            <div className="mb-7 flex items-center gap-2 text-xs">
              {[
                { num: 1, label: 'Sign In' },
                { num: 2, label: 'Your Details' },
                { num: 3, label: 'OTP Verification' },
              ].map((s, idx) => (
                <React.Fragment key={s.num}>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center font-mono-nums text-[11px] font-semibold ${
                        currentStepNumber > s.num
                          ? 'bg-[#2D6A5E] text-white'
                          : currentStepNumber === s.num
                          ? 'bg-[#E8F1EC] text-[#1F4E45] border border-[#2D6A5E]'
                          : 'bg-[#EFF4F0] text-[#6B7D76]'
                      }`}
                    >
                      {currentStepNumber > s.num ? '✓' : s.num}
                    </span>
                    <span
                      className={
                        currentStepNumber === s.num
                          ? 'font-semibold text-[#1A2421]'
                          : 'text-[#6B7D76]'
                      }
                    >
                      {s.label}
                    </span>
                  </div>
                  {idx < 2 && <div className="flex-1 h-px bg-[#DDE5DF]" />}
                </React.Fragment>
              ))}
            </div>

            {!firebaseUser ? (
              <div className="max-w-md mx-auto w-full">
                <p className="text-xs font-medium text-[#2D6A5E]">Step 1 of 3 · Account Setup</p>
                <h2 className="mt-1.5 text-2xl font-semibold text-[#1A2421]">Welcome to Group Planner</h2>
                <p className="mt-2 text-sm text-[#4F625B]">
                  Sign in with your Google account first to keep your reminders encrypted and synced across your devices, even when offline.
                </p>

                {authError && (
                  <div className="mt-4 rounded-xl bg-[#FDF2F2] border border-[#F3C5C3] px-4 py-3 text-xs text-[#9C2F2A]">
                    {authError}
                  </div>
                )}

                <button
                  type="button"
                  disabled={signingIn}
                  onClick={() => void handleGoogleSignIn()}
                  className="mt-6 w-full min-h-[48px] inline-flex items-center justify-center gap-3 rounded-xl bg-[#2D6A5E] px-5 py-3 text-sm font-medium text-white hover:bg-[#24574D] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="currentColor"
                      d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
                    />
                  </svg>
                  <span>{signingIn ? 'Connecting account...' : 'Continue with Google'}</span>
                </button>

                <p className="mt-4 text-xs text-[#6B7D76]">
                  Next, you&apos;ll enter your name, email, mobile number, and gender, then verify via OTP.
                </p>
              </div>
            ) : step === 'details' ? (
              <form onSubmit={(e) => void handleProceedToOtp(e)} className="space-y-5">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-medium text-[#2D6A5E]">Step 2 of 3 · Personal Information</p>
                    <h2 className="mt-1 text-xl font-semibold text-[#1A2421]">Tell us about yourself</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => void signOut(auth)}
                    className="text-xs font-medium text-[#4F625B] hover:text-[#1A2421] underline underline-offset-4 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Switch account
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="onb-name" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                      Full Name
                    </label>
                    <input
                      id="onb-name"
                      type="text"
                      required
                      maxLength={VALIDATION_LIMITS.MAX_FULL_NAME}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Maya Patel"
                      className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-sm text-[#1A2421] placeholder:text-[#8A9B94] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
                    />
                  </div>

                  <div>
                    <label htmlFor="onb-email" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                      Email ID
                    </label>
                    <input
                      id="onb-email"
                      type="email"
                      required
                      maxLength={VALIDATION_LIMITS.MAX_EMAIL}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="maya@example.com"
                      className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-sm text-[#1A2421] placeholder:text-[#8A9B94] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="onb-gender" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                      Gender
                    </label>
                    <select
                      id="onb-gender"
                      value={gender}
                      onChange={(e) => setGender(e.target.value as GenderOption)}
                      className="w-full rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-sm text-[#1A2421] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
                    >
                      <option value="female">Female</option>
                      <option value="male">Male</option>
                      <option value="non-binary">Non-binary</option>
                      <option value="prefer-not-to-say">Prefer not to say</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="onb-mobile" className="block text-xs font-medium text-[#3C4E48] mb-1.5">
                      Mobile Number
                    </label>
                    <div className="flex gap-2">
                      <select
                        aria-label="Country code"
                        value={countryCode}
                        onChange={(e) => setCountryCode(e.target.value)}
                        className="w-28 rounded-xl border border-[#CED9D2] bg-white px-2.5 py-2.5 text-xs text-[#1A2421] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
                      >
                        {COUNTRY_CODES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <input
                        id="onb-mobile"
                        type="tel"
                        required
                        value={mobileLocal}
                        onChange={(e) => setMobileLocal(e.target.value)}
                        placeholder="9876543210"
                        className="flex-1 min-w-0 rounded-xl border border-[#CED9D2] bg-white px-3.5 py-2.5 text-sm font-mono-nums text-[#1A2421] placeholder:text-[#8A9B94] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/30 focus:border-[#2D6A5E]"
                      />
                    </div>
                  </div>
                </div>

                <label className="flex items-start gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={notificationsEnabled}
                    onChange={(e) => setNotificationsEnabled(e.target.checked)}
                    className="mt-1 h-4 w-4 rounded border-[#CED9D2] text-[#2D6A5E] focus:ring-[#2D6A5E]"
                  />
                  <span className="text-xs text-[#4F625B]">
                    (Optional) Enable browser push notifications right now — if you skip this, we will ask you cleanly when you create or use a reminder.
                  </span>
                </label>

                {formError && (
                  <p className="text-xs text-[#9C2F2A] bg-[#FDF2F2] border border-[#F3C5C3] rounded-xl px-3.5 py-2.5">
                    {formError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={otpLoading}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2D6A5E] px-5 py-3 text-sm font-medium text-white hover:bg-[#24574D] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Smartphone className="w-4 h-4" />
                  <span>{otpLoading ? 'Sending verification code...' : 'Send OTP & Continue'}</span>
                </button>
              </form>
            ) : (
              /* Step 3: Dedicated OTP Verification Screen */
              <form onSubmit={(e) => void handleVerifyAndSave(e)} className="space-y-6 max-w-md mx-auto w-full">
                <div>
                  <button
                    type="button"
                    onClick={() => {
                      setStep('details');
                      setFormError('');
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4F625B] hover:text-[#1A2421] cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Edit phone number</span>
                  </button>

                  <div className="mt-3 flex items-center gap-3">
                    <div className="w-10 h-10 rounded-2xl bg-[#E8F1EC] text-[#2D6A5E] flex items-center justify-center shrink-0">
                      <KeyRound className="w-5 h-5" />
                    </div>
                    <div>
                      <p className="text-xs font-medium text-[#2D6A5E]">Step 3 of 3 · OTP Verification</p>
                      <h2 className="text-xl font-semibold text-[#1A2421]">Verify your mobile number</h2>
                    </div>
                  </div>

                  <p className="mt-3 text-sm text-[#4F625B]">
                    Enter the 6-digit verification code sent to{' '}
                    <span className="font-mono-nums font-semibold text-[#1A2421]">{normalizedFullMobile}</span>.
                  </p>
                </div>

                {previewOtp && (
                  <div className="rounded-2xl bg-[#E8F1EC] border border-[#C6DBD0] px-4 py-3 flex items-center justify-between gap-3">
                    <div>
                      <p className="text-[11px] text-[#3C5B52]">SMS Verification Code</p>
                      <p className="font-mono-nums font-bold tracking-widest text-base text-[#1F4E45]">{previewOtp}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOtpDigits(previewOtp.split('').slice(0, 6));
                        setFormError('');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-white border border-[#C6DBD0] text-xs font-semibold text-[#2D6A5E] hover:bg-[#F6F8F6] cursor-pointer whitespace-nowrap"
                    >
                      Fill Code
                    </button>
                  </div>
                )}

                {/* 6-Digit OTP Box Input */}
                <div className="flex items-center justify-between gap-2">
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpInputRefs.current[idx] = el;
                      }}
                      type="text"
                      inputMode="numeric"
                      aria-label={`OTP digit ${idx + 1}`}
                      maxLength={6}
                      value={digit}
                      onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                      onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                      className="w-12 h-14 text-center rounded-xl border border-[#CED9D2] bg-white text-lg font-mono-nums font-semibold text-[#1A2421] focus:outline-none focus:ring-2 focus:ring-[#2D6A5E]/35 focus:border-[#2D6A5E]"
                    />
                  ))}
                </div>

                <div className="flex items-center justify-between text-xs text-[#6B7D76]">
                  <span>Code expires in 5 minutes</span>
                  <button
                    type="button"
                    disabled={resendSeconds > 0 || otpLoading}
                    onClick={() => void requestOtpCode()}
                    className="font-medium text-[#2D6A5E] hover:underline disabled:text-[#8A9B94] disabled:no-underline cursor-pointer"
                  >
                    {resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend OTP'}
                  </button>
                </div>

                {formError && (
                  <p className="text-xs text-[#9C2F2A] bg-[#FDF2F2] border border-[#F3C5C3] rounded-xl px-3.5 py-2.5">
                    {formError}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={otpLoading || savingProfile || otpCode.length !== 6}
                  className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#2D6A5E] px-5 py-3 text-sm font-medium text-white hover:bg-[#24574D] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {savingProfile ? (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>Completing setup...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      <span>{otpLoading ? 'Verifying...' : 'Verify & Open Dashboard'}</span>
                    </>
                  )}
                </button>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
