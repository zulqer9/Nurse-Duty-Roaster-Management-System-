'use client';

import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, Printer, QrCode, X } from 'lucide-react';
import { Employee } from '@/lib/domain/types';
import MiniManual from './MiniManual';

interface SingleQrModalProps {
  employee: Employee;
  onClose: () => void;
}

export function SingleNurseQrModal({ employee, onClose }: SingleQrModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [profileUrl, setProfileUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    const url = `${window.location.origin}/?nurse=${encodeURIComponent(employee.employeeCode)}`;
    QRCode.toDataURL(url, {
      width: 320,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((dataUrl) => {
        if (!active) return;
        setProfileUrl(url);
        setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!active) return;
        setProfileUrl(url);
        setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [employee.employeeCode]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(profileUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadCard = async () => {
    if (!qrDataUrl) return;
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 820;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = '#0F766E';
    ctx.lineWidth = 6;
    ctx.strokeRect(20, 20, canvas.width - 40, canvas.height - 40);

    ctx.fillStyle = '#0F766E';
    ctx.fillRect(20, 20, canvas.width - 40, 110);

    ctx.fillStyle = '#FFFFFF';
    ctx.textAlign = 'center';
    ctx.font = 'bold 30px "Hind Siliguri", "Noto Sans Bengali", sans-serif';
    ctx.fillText('নার্সিং ডিউটি রোস্টার কার্ড', canvas.width / 2, 74);
    ctx.font = '500 20px "Noto Sans Bengali", sans-serif';
    ctx.fillText('পিন বা লগইন ছাড়াই সরাসরি ডিউটি দেখুন', canvas.width / 2, 108);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 34px "Hind Siliguri", "Noto Sans Bengali", sans-serif';
    ctx.fillText(employee.name, canvas.width / 2, 190);

    ctx.fillStyle = '#475569';
    ctx.font = '500 22px "Noto Sans Bengali", sans-serif';
    ctx.fillText(`${employee.designation} · কোড: ${employee.employeeCode}`, canvas.width / 2, 228);

    const img = new Image();
    img.onload = () => {
      ctx.drawImage(img, (canvas.width - 360) / 2, 260, 360, 360);
      ctx.fillStyle = '#0F172A';
      ctx.font = '600 22px "Hind Siliguri", "Noto Sans Bengali", sans-serif';
      ctx.fillText('ফোনের ক্যামেরা দিয়ে স্ক্যান করুন', canvas.width / 2, 670);
      ctx.fillStyle = '#64748B';
      ctx.font = '400 18px "Noto Sans Bengali", sans-serif';
      ctx.fillText('একবার খুলে ফোনে সেভ করে রাখলে রোজ সহজেই দেখতে পারবেন', canvas.width / 2, 708);

      const link = document.createElement('a');
      link.download = `QR_${employee.employeeCode}_${employee.name}.png`;
      link.href = canvas.toDataURL('image/png');
      link.click();
    };
    img.src = qrDataUrl;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/60 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white border border-slate-200 p-5 sm:p-6 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 mb-3">
          <div>
            <h3 className="text-lg font-bold text-slate-900">ব্যক্তিগত QR কোড ও লিংক</h3>
            <p className="text-sm text-slate-600 mt-0.5">
              {employee.name} · {employee.designation}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <MiniManual
          title="QR সাহায্য"
          whatIsIt="এটি আপনার নিজের ডিউটি পেজের সরাসরি শর্টকাট লিংক ও QR কোড। কোনো পাসওয়ার্ড বা পিন লাগবে না।"
          howToUse="লিংকটি কপি করে হোয়াটসঅ্যাপে সেভ করে রাখুন অথবা QR কার্ডটি ডাউনলোড করে রাখুন—যখন ইচ্ছা এক ট্যাপে নিজের ডিউটি দেখুন।"
          compact
          className="mb-4"
        />

        <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 p-5 mb-4">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt={`${employee.name} এর QR কোড`}
              className="w-52 h-52 rounded-xl bg-white p-2 border border-slate-200"
            />
          ) : (
            <div className="w-52 h-52 flex items-center justify-center text-slate-400">
              <QrCode className="w-12 h-12" />
            </div>
          )}
          <p className="text-sm font-semibold text-slate-900 mt-3">{employee.name}</p>
          <p className="text-xs text-slate-500 mt-0.5">{employee.employeeCode} · নার্সিং বিভাগ</p>
        </div>

        <div className="mb-4">
          <label className="block text-xs font-semibold text-slate-600 mb-1.5">
            সরাসরি প্রোফাইল লিংক
          </label>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={profileUrl}
              className="w-full min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs text-slate-700"
            />
            <button
              type="button"
              onClick={handleCopy}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copied ? 'কপি হয়েছে' : 'কপি'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={handleDownloadCard}
            className="min-h-[48px] rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 flex items-center justify-center gap-2"
          >
            <Download className="w-4 h-4" />
            <span>QR কার্ড সেভ</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-[48px] rounded-xl border border-slate-300 bg-white text-slate-800 text-sm font-semibold hover:bg-slate-50 flex items-center justify-center gap-2"
          >
            <Printer className="w-4 h-4" />
            <span>প্রিন্ট করুন</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface BulkQrSheetModalProps {
  employees: Employee[];
  orgName: string;
  onClose: () => void;
}

/**
 * Bulk Ward Wall QR Sheet: Generates scannable QR cards for all active nurses
 * ready to print and paste on the ward notice board.
 */
export function BulkWardQrSheetModal({ employees, orgName, onClose }: BulkQrSheetModalProps) {
  const activeNurses = employees.filter((e) => e.isActive);
  const [qrMap, setQrMap] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const origin = window.location.origin;
    Promise.all(
      activeNurses.map(async (emp) => {
        const url = `${origin}/?nurse=${encodeURIComponent(emp.employeeCode)}`;
        const dataUrl = await QRCode.toDataURL(url, {
          width: 220,
          margin: 1,
          color: { dark: '#0F172A', light: '#FFFFFF' },
        });
        return [emp.id, dataUrl] as const;
      })
    )
      .then((entries) => {
        if (!active) return;
        setQrMap(Object.fromEntries(entries));
        setLoading(false);
      })
      .catch(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [employees.length]);

  const handleDownloadPdfSheet = async () => {
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready;
    }
    const { default: jsPDF } = await import('jspdf');
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

    const cardsPerPage = 12; // 3 cols x 4 rows
    const totalPages = Math.max(1, Math.ceil(activeNurses.length / cardsPerPage));

    for (let page = 0; page < totalPages; page++) {
      if (page > 0) doc.addPage();
      const canvas = document.createElement('canvas');
      canvas.width = 1654; // A4 portrait at 200 DPI
      canvas.height = 2339;
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      ctx.fillStyle = '#0F172A';
      ctx.textAlign = 'center';
      ctx.font = 'bold 42px "Hind Siliguri", "Noto Sans Bengali", sans-serif';
      ctx.fillText(`${orgName} — নার্সিং অফিসারদের QR কোড শিট`, canvas.width / 2, 85);
      ctx.fillStyle = '#475569';
      ctx.font = '500 24px "Noto Sans Bengali", sans-serif';
      ctx.fillText('নিজের নামের QR কোড ফোনের ক্যামেরা দিয়ে স্ক্যান করে সরাসরি ডিউটি দেখুন (পিন লাগবে না)', canvas.width / 2, 130);

      const pageItems = activeNurses.slice(page * cardsPerPage, (page + 1) * cardsPerPage);
      const cols = 3;
      const startX = 65;
      const startY = 175;
      const cardW = 490;
      const cardH = 510;
      const gapX = 27;
      const gapY = 26;

      for (let idx = 0; idx < pageItems.length; idx++) {
        const emp = pageItems[idx];
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = startX + col * (cardW + gapX);
        const y = startY + row * (cardH + gapY);

        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 3;
        ctx.strokeRect(x, y, cardW, cardH);

        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(x + 2, y + 2, cardW - 4, 110);

        ctx.fillStyle = '#0F172A';
        ctx.textAlign = 'center';
        ctx.font = 'bold 28px "Hind Siliguri", "Noto Sans Bengali", sans-serif';
        ctx.fillText(emp.name, x + cardW / 2, y + 52, cardW - 30);

        ctx.fillStyle = '#475569';
        ctx.font = '500 20px "Noto Sans Bengali", sans-serif';
        ctx.fillText(`${emp.designation} · ${emp.employeeCode}`, x + cardW / 2, y + 88, cardW - 30);

        const dataUrl = qrMap[emp.id];
        if (dataUrl) {
          await new Promise<void>((resolve) => {
            const img = new Image();
            img.onload = () => {
              ctx.drawImage(img, x + (cardW - 300) / 2, y + 135, 300, 300);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = dataUrl;
          });
        }

        ctx.fillStyle = '#0F766E';
        ctx.font = '600 20px "Hind Siliguri", "Noto Sans Bengali", sans-serif';
        ctx.fillText('স্ক্যান করে নিজের ডিউটি দেখুন', x + cardW / 2, y + 475);
      }

      const imgData = canvas.toDataURL('image/png');
      doc.addImage(imgData, 'PNG', 0, 0, 210, 297);
    }

    doc.save('Ward_Wall_QR_Sheet_Nursing.pdf');
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-3 sm:p-6">
      <div className="w-full max-w-5xl rounded-2xl bg-white border border-slate-200 flex flex-col max-h-[92vh]">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5 border-b border-slate-200">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              ওয়ার্ডের দেয়ালের জন্য সকল নার্সের QR কোড শিট
            </h3>
            <p className="text-sm text-slate-600 mt-0.5">
              প্রিন্ট করে নার্সিং স্টেশনের দেয়ালে লাগিয়ে রাখুন — সবাই নিজের QR স্ক্যান করে ডিউটি দেখবেন।
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdfSheet}
              disabled={loading}
              className="min-h-[44px] px-4 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-50 flex items-center gap-2 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              <span>সব QR একসাথে PDF ডাউনলোড</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="বন্ধ করুন"
              className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto">
          {loading ? (
            <div className="py-12 text-center text-slate-500 text-sm">
              QR কোড তৈরি হচ্ছে, অনুগ্রহ করে অপেক্ষা করুন...
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {activeNurses.map((emp) => (
                <div
                  key={emp.id}
                  className="rounded-xl border border-slate-200 bg-white p-3.5 flex flex-col items-center text-center"
                >
                  <p className="text-sm font-bold text-slate-900 truncate w-full">{emp.name}</p>
                  <p className="text-xs text-slate-500 truncate w-full mt-0.5">
                    {emp.designation} · {emp.employeeCode}
                  </p>
                  {qrMap[emp.id] && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={qrMap[emp.id]}
                      alt={`${emp.name} QR`}
                      className="w-32 h-32 mt-2.5 rounded-lg border border-slate-100"
                    />
                  )}
                  <p className="text-[11px] font-medium text-teal-700 mt-2">
                    স্ক্যান করে ডিউটি দেখুন
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
