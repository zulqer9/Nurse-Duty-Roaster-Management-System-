'use client';

import React, { useEffect, useState } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';
import MiniManual from './MiniManual';

interface AdminAuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (token: string, actor: string) => void;
}

export default function AdminAuthModal({
  open,
  onClose,
  onAuthenticated,
}: AdminAuthModalProps) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [mode, setMode] = useState<'ENV_PASSCODE' | 'CLAIMED_PASSWORD' | 'NEEDS_FIRST_RUN_SETUP'>(
    'CLAIMED_PASSWORD'
  );
  const [username, setUsername] = useState('সুপারভাইজার');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    fetch('/api/auth/status')
      .then((res) => res.json())
      .then((data) => {
        if (!active) return;
        setMode(data.mode ?? 'CLAIMED_PASSWORD');
        setError(null);
        setPassword('');
        setConfirmPassword('');
        setLoadingStatus(false);
      })
      .catch(() => {
        if (!active) return;
        setError('সুপারভাইজার লগইন অবস্থা যাচাই করা যায়নি।');
        setLoadingStatus(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  if (!open) return null;

  const isSetup = mode === 'NEEDS_FIRST_RUN_SETUP';

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (isSetup && password !== confirmPassword) {
      setError('দুই ঘরের পাসওয়ার্ড এক হয়নি। আবার মিলিয়ে লিখুন।');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint = isSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? 'লগইন সফল হয়নি। পাসওয়ার্ড যাচাই করুন।');
        setSubmitting(false);
        return;
      }
      onAuthenticated(data.token, data.username);
      onClose();
    } catch {
      setError('নেটওয়ার্ক সমস্যার কারণে লগইন করা যায়নি।');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 p-0 sm:p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="supervisor-auth-title"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-slate-200 bg-white p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-teal-700 text-white">
              {isSetup ? <ShieldCheck className="h-5 w-5" /> : <Lock className="h-5 w-5" />}
            </div>
            <div>
              <h2 id="supervisor-auth-title" className="text-lg font-bold text-slate-900">
                {isSetup ? 'প্রথমবার সুপারভাইজার সেটআপ' : 'নার্সিং সুপারভাইজার লগইন'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isSetup
                  ? 'রোস্টার তৈরি ও সম্পাদনার জন্য আপনার গোপন পাসওয়ার্ড সেট করুন।'
                  : 'সাধারণ নার্সদের রোস্টার দেখতে লগইন লাগে না। শুধু সুপারভাইজারের জন্য।'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <MiniManual
          title="লগইন সাহায্য"
          whatIsIt="এটি শুধুমাত্র নার্সিং সুপারভাইজারের প্রবেশপথ, যেখান থেকে নতুন রোস্টার তৈরি, ডিউটি বদলি এবং A3 প্রিন্ট নিয়ন্ত্রণ করা হয়।"
          howToUse="সুপারভাইজারের নাম ও পাসওয়ার্ড দিয়ে প্রবেশ করুন। সাধারণ নার্সরা এই পপ-আপ বন্ধ করে সরাসরি সব ডিউটি দেখতে পারবেন।"
          compact
          className="mt-3"
        />

        {loadingStatus ? (
          <div className="py-8 text-center text-sm text-slate-500">অবস্থা যাচাই হচ্ছে...</div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            {isSetup && (
              <div className="rounded-xl border border-teal-200 bg-teal-50 p-3 text-xs text-teal-900">
                প্রথমবার ব্যবহারের জন্য কমপক্ষে ৮ অক্ষরের একটি শক্তিশালী পাসওয়ার্ড তৈরি করুন।
              </div>
            )}

            <div>
              <label htmlFor="supervisor-username" className="block text-xs font-bold text-slate-700">
                সুপারভাইজারের নাম / ইউজারনেম
              </label>
              <input
                id="supervisor-username"
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                placeholder="সুপারভাইজার"
              />
            </div>

            <div>
              <label htmlFor="supervisor-password" className="block text-xs font-bold text-slate-700">
                {isSetup ? 'নতুন পাসওয়ার্ড (কমপক্ষে ৮ অক্ষর)' : 'সুপারভাইজার পাসওয়ার্ড'}
              </label>
              <input
                id="supervisor-password"
                type="password"
                required
                minLength={isSetup ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                placeholder="••••••••"
              />
            </div>

            {isSetup && (
              <div>
                <label htmlFor="supervisor-confirm-password" className="block text-xs font-bold text-slate-700">
                  পাসওয়ার্ডটি আবার লিখুন
                </label>
                <input
                  id="supervisor-confirm-password"
                  type="password"
                  required
                  minLength={8}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="mt-1.5 w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
                  placeholder="••••••••"
                />
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
                {error}
              </div>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[46px] rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                বাতিল
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[46px] rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
              >
                {submitting
                  ? 'যাচাই হচ্ছে...'
                  : isSetup
                    ? 'সেটআপ করে প্রবেশ করুন'
                    : 'লগইন করুন'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
