import type { Metadata } from 'next';
import { Hind_Siliguri, Noto_Sans_Bengali, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const hindSiliguri = Hind_Siliguri({
  subsets: ['bengali', 'latin'],
  weight: ['500', '600', '700'],
  variable: '--font-display',
  display: 'swap',
});

const notoSansBengali = Noto_Sans_Bengali({
  subsets: ['bengali', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'নার্সিং ডিউটি রোস্টার | মাসিক ডিউটি ও ছুটি ব্যবস্থাপনা',
  description:
    'নার্সিং বিভাগের জন্য সম্পূর্ণ বাংলায় মোবাইল-বান্ধব মাসিক ডিউটি রোস্টার, স্বয়ংক্রিয় টানা রাতের ডিউটি বণ্টন, D/o ও N/o হিসাব এবং A3 প্রিন্ট সিস্টেম।',
  openGraph: {
    title: 'নার্সিং ডিউটি রোস্টার | মাসিক ডিউটি ও ছুটি ব্যবস্থাপনা',
    description:
      'নার্সিং বিভাগের জন্য সম্পূর্ণ বাংলায় মোবাইল-বান্ধব মাসিক ডিউটি রোস্টার, স্বয়ংক্রিয় টানা রাতের ডিউটি বণ্টন, D/o ও N/o হিসাব এবং A3 প্রিন্ট সিস্টেম।',
    type: 'website',
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="bn"
      className={`${hindSiliguri.variable} ${notoSansBengali.variable} ${jetbrainsMono.variable}`}
    >
      <body
        suppressHydrationWarning
        className="font-sans bg-[#F8FAFC] text-[#0F172A] antialiased selection:bg-[#0F766E] selection:text-white"
      >
        {children}
      </body>
    </html>
  );
}
