import Link from 'next/link';
import { ArrowLeft, CalendarDays } from 'lucide-react';

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-[#F8FAFC] p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
          <CalendarDays className="h-7 w-7" />
        </div>
        <h1 className="text-2xl font-bold text-slate-900">পৃষ্ঠাটি পাওয়া যায়নি</h1>
        <p className="mt-2 text-sm text-slate-600">
          আপনি যে ঠিকানাটি খুঁজছেন তা সঠিক নয় অথবা সরিয়ে ফেলা হয়েছে।
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>মূল ডিউটি রোস্টারে ফিরে যান</span>
        </Link>
      </div>
    </main>
  );
}
