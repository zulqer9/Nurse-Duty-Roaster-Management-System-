'use client';

import React, { useState } from 'react';
import { HelpCircle, ChevronDown, ChevronUp } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';

interface MiniManualProps {
  title?: string;
  whatIsIt: string;
  howToUse: string;
  compact?: boolean;
  className?: string;
}

/**
 * Collapsible Inline Bengali Mini-Manual (? সাহায্য)
 * Keeps every screen clean and uncluttered while offering 1-2 simple Bengali sentences
 * explaining "এটি কী" and "কীভাবে ব্যবহার করবেন" whenever a user taps it.
 */
export default function MiniManual({
  title = 'সাহায্য',
  whatIsIt,
  howToUse,
  compact = false,
  className = '',
}: MiniManualProps) {
  const [open, setOpen] = useState(false);

  return (
    <div className={`inline-block max-w-full ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 ${
          compact ? 'min-h-[36px] px-2.5 py-1 text-xs' : 'min-h-[44px] px-3 py-2 text-xs sm:text-sm'
        }`}
      >
        <HelpCircle className="w-4 h-4 text-teal-700 shrink-0" />
        <span className="font-medium">{title}</span>
        {open ? (
          <ChevronUp className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        )}
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="mt-2 rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 text-left text-sm leading-relaxed text-slate-800"
          >
            <p className="mb-1.5">
              <span className="font-bold text-teal-900">এটি কী: </span>
              {whatIsIt}
            </p>
            <p>
              <span className="font-bold text-teal-900">কীভাবে ব্যবহার করবেন: </span>
              {howToUse}
            </p>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
