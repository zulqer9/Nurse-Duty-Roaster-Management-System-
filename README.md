# Nursing Duty Roster Management System | নার্সিং ডিউটি রোস্টার সিস্টেম

![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=flat&logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat&logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=flat&logo=tailwindcss)
![SQLite](https://img.shields.io/badge/Storage-Node_SQLite-003B57?style=flat&logo=sqlite)
![Vitest](https://img.shields.io/badge/Tests-Vitest-6E9F18?style=flat&logo=vitest)

A production-ready, mobile-first **Monthly Nursing Duty Roster Management System** with a **100% Bengali zero-tech-literacy UI** for nurses and a rule-driven scheduling engine for Nursing Supervisors.

হাসপাতালের **নার্সিং বিভাগের** জন্য তৈরি মোবাইল-বান্ধব ও সম্পূর্ণ বাংলা **মাসিক ডিউটি রোস্টার সিস্টেম**—যেখানে নার্সরা কোনো পিন বা লগইন ছাড়াই ফেসবুক ফিডের মতো সহজে নিজের ডিউটি দেখতে পারবেন এবং সুপারভাইজার স্বয়ংক্রিয় নিয়মে রোস্টার তৈরি ও প্রিন্ট করতে পারবেন।

LIVE LINK -  https://nurseduty.ai.studio/

---

## Key Features | মূল ফিচারসমূহ

### English
- **100% Public Mobile-First Feed (No PIN/Login):** Nurses open the app or scan their personal QR code (`/?nurse=NUR-101`) to view today's ward duties, personal schedule, plain-Bengali duty balance, and free colleagues.
- **Consecutive Single-Block Night Allocation:** Automatically distributes nights via `N = (D × S) / E` as one unbroken block per nurse, balances extra nights (`-1` next month), and carries month-end `N/o → D/o` into the next month.
- **Interactive Night Staffing (`S`) Setup:** Supervisor compares night staffing options (e.g., 3 vs 4 nurses/night) before generating a Draft Roster.
- **Master vs. Running Versioning & Smart Shuffle:** Approved Master rosters are immutable; mid-month exchanges create versioned Running rosters with full diff tracking.
- **Holiday & Separate D/o Ledgers:** Same-date Friday + Govt Holiday = `1 D/o`; different dates = `2 D/o`. Personal Reserved D/o (`R-D/o`) is tracked separately.
- **Supervisor Password Override:** Any rule violation triggers a warning and requires server-verified Supervisor password + audit reason.
- **Official A3 Landscape PDF, Excel & Bulk Ward QR Sheet:** 2-page A3 Landscape Bengali PDF (Page 1: exact 1–31 grid, 35 rows, red Night Duty `রা`; Page 2: Duty Balance Summary), matching Excel workbook, and printable A4 Ward Wall QR Sheet.

### বাংলা
- **পিন ছাড়াই উন্মুক্ত মোবাইল ভিউ ও QR:** নার্সরা লগইন ছাড়াই নিজের নামের QR কোড বা লিংকে (`/?nurse=NUR-101`) ঢুকে প্রতিদিনের ডিউটি, লাল রঙে টানা রাতের তারিখ এবং সহজ বাংলায় রাত ও D/o ব্যালেন্স দেখতে পারবেন।
- **স্বয়ংক্রিয় টানা রাতের ডিউটি ও ব্যালেন্স:** `N = (D × S) / E` সূত্রে প্রত্যেকের জন্য একটানা রাতের ব্লক, আগের মাসের অতিরিক্ত রাত পরের মাসে `-১` সমন্বয় এবং মাসের শেষের `N/o → D/o` পরের মাসে ক্যারি-ওভার।
- **রাতের স্টাফিং (S) নির্বাচন ও স্মার্ট শাফল:** রোস্টার তৈরির আগে সুপারভাইজার প্রতি রাতে ৩ জন না ৪ জন থাকবেন তা দেখে নিতে পারবেন; লক করা ঘর অক্ষত রেখে শাফল করা যাবে।
- **মাস্টার বনাম রানিং ও পাসওয়ার্ড ওভাররাইড:** অনুমোদিত মাস্টার রোস্টার অপরিবর্তনীয় থাকে; মাসের মাঝের বদলি রানিং রোস্টারে সংরক্ষিত হয়। জরুরি নিয়ম ওভাররাইডে সুপারভাইজার পাসওয়ার্ড ও কারণ বাধ্যতামূলক।
- **অফিশিয়াল A3 প্রিন্ট, Excel ও ওয়ার্ড QR শিট:** হুবহু ১–৩১ তারিখের A3 আড়াআড়ি বাংলা PDF (২য় পৃষ্ঠায় সারাংশ), Excel ফাইল এবং দেয়ালে লাগানোর জন্য সব নার্সের QR শিট।

---

## High-Level Design (HLD) | আর্কিটেকচার ওভারভিউ

```text
+-----------------------------------------------------------------------+
|                       CLIENT LAYER (Next.js App)                      |
|  Public Nurse Feed (No Auth)          Nursing Supervisor Panel (Auth) |
|  ├── Today Feed & Nurse Search        ├── Night (S) Preview & Draft   |
|  ├── Personal Profile + Duty Balance  ├── Live-Balance Grid & Shuffle |
|  ├── Full 1–31 Grid & Diff Feed       ├── Exchange, Staff/Leave CRUD  |
|  └── Personal QR + A3 PDF / Excel     └── Override Modal & Bulk QR    |
+-----------------------------------+-----------------------------------+
                                    | HTTPS (JSON + In-Memory Bearer Token)
+-----------------------------------v-----------------------------------+
|                   API LAYER (Next.js Route Handlers)                  |
|  /api/public/*   -> Read-only Roster, Nurse Profile, Availability     |
|  /api/auth/*     -> First-run Setup, scrypt Login, Logout, Password   |
|  /api/admin/*    -> Zod-Validated Mutations, Override Password Check  |
+-----------------------------------+-----------------------------------+
                                    |
+-----------------------------------v-----------------------------------+
|               DOMAIN ENGINE (Pure Deterministic Logic)                |
|  calendar.ts          -> Leap years, Bangla dates, Holiday=1/2 D/o    |
|  night-duty.ts        -> Consecutive block lanes, S options, CarryOver|
|  day-off.ts           -> Post-night N/o -> D/o, Separate R-D/o Ledger |
|  general-duty.ts      -> Balanced Morning/Evening staffing            |
|  shuffle.ts           -> Constraint-preserving Smart Shuffle          |
|  validation.ts        -> Hard/soft conflict detector (+ cross-month)  |
|  roster-comparison.ts -> Master vs Running diff & safe replacement    |
+-----------------------------------+-----------------------------------+
                                    | Parameterized SQL + Transactions
+-----------------------------------v-----------------------------------+
|               PERSISTENCE & SECURITY (Node SQLite WAL)                |
|  data/roster.sqlite  -> Employees, Holidays, Leaves, Versioned        |
|                         Rosters, Reserved D/o, Exchanges, Audit Logs  |
|  Backup/Restore      -> SHA-256 checksummed JSON export & atomic load |
+-----------------------------------------------------------------------+
```

---

## Project Structure | প্রজেক্ট ফোল্ডার ট্রি

```text
.
├── app/
│   ├── layout.tsx                 # Root layout (Hind Siliguri + Noto Sans Bengali)
│   ├── page.tsx                   # Entry shell (?nurse= QR routing + Supervisor auth state)
│   ├── globals.css                # Tailwind v4 & print rules
│   ├── not-found.tsx              # Bengali 404 page
│   └── api/
│       ├── auth/                  # setup, login, logout, status, change-password
│       ├── public/                # roster, employees/[id], availability
│       └── admin/                 # rosters/*, employees/*, holidays/*, leaves/*,
│                                  # reserved-do, config, audit, backup/*
├── components/
│   ├── PublicRosterView.tsx       # 100% Bengali mobile-first 4-tab public nurse UI
│   ├── AdminWorkspace.tsx         # Nursing Supervisor responsive shell & dashboard
│   ├── AdminAuthModal.tsx         # Supervisor first-run setup & login modal
│   ├── MiniManual.tsx             # Collapsible inline "? সাহায্য" Bengali help guide
│   ├── QrCodeModal.tsx            # Single Nurse QR card & Bulk Ward Wall QR sheet
│   ├── status-helpers.ts          # Red Night Duty styling & plain-Bengali balance helper
│   └── admin/
│       ├── RosterWorkbench.tsx    # Night (S) picker, live-balance editor, shuffle, approve
│       ├── ManagementPanels.tsx   # Staff, Holidays, Leaves CRUD + Exchange & Diff
│       ├── GovernancePanels.tsx   # A3 PDF/Excel reports, Rules, Password, Audit & Backup
│       └── SupervisorOverrideModal.tsx # Warning + password + reason override gate
├── lib/
│   ├── auth.ts                    # scrypt hashing, HMAC-SHA256 Bearer tokens, override check
│   ├── exports.ts                 # Native Bengali Canvas-to-A3 PDF & Excel export engine
│   ├── db/database.ts             # Node SQLite schema, migrations & Bengali seed data
│   ├── services/roster-repository.ts # Transactional CRUD, carry-over wiring, audit & backup
│   └── domain/                    # Pure scheduling, validation, shuffle & ledger modules
├── tests/
│   └── duty-roster.test.ts        # 13 Vitest unit & integration suites
├── next.config.ts                 # Standalone output & dev/prod distDir isolation
└── package.json
```

---

## Tech Stack | ব্যবহৃত প্রযুক্তি

- **Framework:** Next.js 15 (App Router, TypeScript)
- **UI & Motion:** Tailwind CSS v4, `lucide-react`, `motion/react`, Hind Siliguri & Noto Sans Bengali
- **Database:** Embedded `node:sqlite` (WAL mode, transactional, parameterized queries)
- **Validation & Security:** `zod`, Node `crypto` (`scrypt` + HMAC-SHA256 in-memory Bearer sessions)
- **Exports & QR:** `jspdf` (native browser Bengali shaping on high-DPI canvas), `xlsx`, `qrcode`
- **Testing:** `vitest`

---

## Quick Start | কীভাবে চালাবেন

```bash
# 1. Install dependencies | ডিপেন্ডেন্সি ইনস্টল করুন
npm install

# 2. Run development server (port 3000) | ডেভ সার্ভার চালু করুন
npm run dev

# 3. Run automated test suite | টেস্ট চালান
npm test

# 4. Lint & build for production | প্রোডাকশন বিল্ড করুন
npm run lint
npm run build
npm start
```

### First-Time Supervisor Login | প্রথমবার সুপারভাইজার সেটআপ
1. Open the app — the public nurse view loads immediately without any login.
2. Click **সুপারভাইজার** in the top bar.
3. On first run, set a strong password (min 8 characters) to claim Supervisor access; the setup route locks automatically afterward.

---

## Security Highlights | নিরাপত্তা বৈশিষ্ট্য

- **Zero Client Secret Storage:** Supervisor Bearer tokens live strictly in React memory (never `localStorage`/`sessionStorage`).
- **Server-Verified Overrides:** Rule overrides require re-entering the Supervisor password, verified on the server and recorded in `audit_logs`.
- **SQL Injection & XSS Safe:** 100% parameterized SQLite queries, Zod request schemas, and escaped React rendering.
- **Integrity-Checked Backups:** Exported JSON backups include a SHA-256 checksum validated before atomic restore.
