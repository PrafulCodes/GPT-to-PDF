'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

const CONSENT_KEY = 'gpttopdf-cookie-consent';
const CONSENT_CHANGED_EVENT = 'gpttopdf:consent-changed';
const CONSENT_REOPEN_EVENT = 'gpttopdf:reopen-consent';

export default function CookieConsent() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    let shouldShow = true;
    try {
      const decision = window.localStorage.getItem(CONSENT_KEY);
      shouldShow = decision !== 'accepted' && decision !== 'essential';
    } catch {
      shouldShow = true;
    }

    const timer = shouldShow
      ? window.setTimeout(() => {
          setVisible(true);
        }, 5000)
      : undefined;

    const reopen = () => setVisible(true);
    window.addEventListener(CONSENT_REOPEN_EVENT, reopen);
    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener(CONSENT_REOPEN_EVENT, reopen);
    };
  }, []);

  if (!visible) return null;

  function decide(choice: 'accepted' | 'essential') {
    try {
      window.localStorage.setItem(CONSENT_KEY, choice);
      window.dispatchEvent(new Event(CONSENT_CHANGED_EVENT));
    } catch {
      // Storage may be unavailable; the banner still closes for this visit.
    }
    setVisible(false);
  }

  return (
    <aside
      role="dialog"
      aria-label="Cookie notice"
      className="fixed inset-x-4 bottom-4 z-[60] mx-auto max-w-2xl rounded-2xl border border-slate-200 bg-white p-4 shadow-xl sm:flex sm:items-center sm:gap-5"
    >
      <p className="text-sm leading-relaxed text-slate-600">
        GPTtoPDF uses essential browser storage for site preferences, plus optional
        analytics (Microsoft Clarity) and, when advertising is later enabled,
        Google advertising cookies. Optional scripts only load if you accept; you can
        change this later on the{' '}
        <Link href="/privacy-policy" className="font-medium text-blue-700 underline">
          Privacy Policy
        </Link>{' '}
        page.
      </p>
      <div className="mt-3 flex shrink-0 gap-2 sm:mt-0">
        <button
          type="button"
          onClick={() => decide('accepted')}
          className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-700"
        >
          Accept
        </button>
        <button
          type="button"
          onClick={() => decide('essential')}
          className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-100"
        >
          Essential only
        </button>
      </div>
    </aside>
  );
}
