'use client';

import React, { useState } from 'react';
import { AlertTriangle, Lock, X } from 'lucide-react';
import { ConflictItem } from '@/lib/domain/types';

interface SupervisorOverrideModalProps {
  open: boolean;
  title?: string;
  subtitle?: string;
  conflicts: ConflictItem[];
  defaultReason?: string;
  submitting?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (payload: { overridePassword: string; reason: string }) => Promise<void> | void;
}

/**
 * Supervisor Password Override Modal
 * Enforces: Supervisor can override any rule violation, ONLY after viewing a clear Bengali warning,
 * entering an audit reason, and re-entering the Supervisor password (verified server-side).
 */
export default function SupervisorOverrideModal({
  open,
  title = 'নিয়ম ভঙ্গের সতর্কতা — সুপারভাইজার অনুমতি প্রয়োজন',
  subtitle = 'নিচের নিয়মগুলোর সাথে অমিল পাওয়া গেছে। জরুরি প্রয়োজনে এটি জোরপূর্বক সেভ করতে আপনার সুপারভাইজার পাসওয়ার্ড ও কারণ লিখুন।',
  conflicts,
  defaultReason = '',
  submitting = false,
  error = null,
  onCancel,
  onConfirm,
}: SupervisorOverrideModalProps) {
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState(defaultReason);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!reason.trim() || reason.trim().length < 2) {
      setLocalError('ওভাররাইড করার সুস্পষ্ট কারণ লিখুন।');
      return;
    }
    if (!password.trim()) {
      setLocalError('সুপারভাইজার পাসওয়ার্ড দিন।');
      return;
    }
    await onConfirm({ overridePassword: password, reason: reason.trim() });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-red-200 bg-white p-5 sm:p-6 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-red-100 pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-red-600 text-white">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-bold text-red-900">{title}</h3>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="বন্ধ করুন"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Conflict List */}
        {conflicts.length > 0 && (
          <div className="mt-4 max-h-48 overflow-y-auto rounded-xl border border-red-200 bg-red-50/70 p-3 space-y-2">
            <p className="text-xs font-bold text-red-900">
              শনাক্ত হওয়া নিয়ম ভঙ্গ ({conflicts.length} টি):
            </p>
            {conflicts.map((c, idx) => (
              <div
                key={`${c.code}-${idx}`}
                className="rounded-lg bg-white/90 border border-red-100 px-3 py-2 text-xs text-slate-800"
              >
                <p className="font-semibold text-red-900">{c.message}</p>
                {c.date ? <p className="text-[11px] text-slate-500 mt-0.5">তারিখ: {c.date}</p> : null}
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              নিয়ম ভঙ্গ করে অনুমোদনের কারণ (অডিট লগে সেভ হবে) *
            </label>
            <input
              type="text"
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="যেমন: জরুরি ওয়ার্ড চাহিদার কারণে সুপারভাইজার অনুমতি..."
              className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              নার্সিং সুপারভাইজার পাসওয়ার্ড নিশ্চিত করুন *
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="আপনার সুপারভাইজার পাসওয়ার্ড লিখুন"
                className="w-full min-h-[46px] rounded-xl border border-slate-300 bg-white pl-10 pr-3.5 text-sm text-slate-900 focus:border-red-600 focus:outline-none"
              />
            </div>
          </div>

          {(localError || error) && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800">
              {localError || error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[46px] px-4 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-semibold hover:bg-slate-50"
            >
              বাতিল করুন
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[46px] px-4 rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50"
            >
              {submitting ? 'যাচাই হচ্ছে...' : 'পাসওয়ার্ড দিয়ে জোরপূর্বক সেভ করুন'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
