'use client';

import React, { useEffect, useRef, useState } from 'react';
import { creatorName, creatorUrl, siteHost, siteUrl } from '../lib/branding';

type StatsState =
  | { status: 'loading' }
  | { status: 'ready'; count: number; megabytes: number }
  | { status: 'error' };

const MAX_STATS_RETRIES = 2;
const INITIAL_RETRY_DELAY_MS = 1000;

export default function Footer() {
  const [statsState, setStatsState] = useState<StatsState>({ status: 'loading' });
  const [isVisible, setIsVisible] = useState(false);
  const counterRef = useRef<HTMLDivElement | null>(null);
  const targetCount = statsState.status === 'ready' ? statsState.count : null;
  const animatedCount = useAnimatedCount(targetCount, isVisible);

  useEffect(() => {
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const controller = new AbortController();

    async function loadStats(attempt = 0) {
      try {
        const res = await fetch('/api/stats', { signal: controller.signal });
        if (!res.ok) {
          if (res.status >= 500 && attempt < MAX_STATS_RETRIES && !cancelled) {
            retryTimer = setTimeout(() => {
              void loadStats(attempt + 1);
            }, INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt));
            return;
          }
          if (!cancelled) setStatsState({ status: 'error' });
          return;
        }
        const data = await res.json();
        const count = data?.pdfGeneratedCount;
        const megabytes = data?.pdfGeneratedMegabytes;
        if (
          !cancelled &&
          typeof count === 'number' &&
          Number.isFinite(count) &&
          count >= 0 &&
          typeof megabytes === 'number' &&
          Number.isFinite(megabytes) &&
          megabytes >= 0
        ) {
          setStatsState({ status: 'ready', count, megabytes });
        } else if (!cancelled) {
          setStatsState({ status: 'error' });
        }
      } catch {
        if (cancelled || controller.signal.aborted) return;
        if (attempt < MAX_STATS_RETRIES) {
          retryTimer = setTimeout(() => {
            void loadStats(attempt + 1);
          }, INITIAL_RETRY_DELAY_MS * Math.pow(2, attempt));
          return;
        }
        setStatsState({ status: 'error' });
      }
    }

    void loadStats();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const element = counterRef.current;
    if (!element) return;

    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const countText =
    statsState.status === 'ready'
      ? formatNumber(animatedCount)
      : statsState.status === 'error'
        ? '—'
        : '...';
  const megabytesText =
    statsState.status === 'ready'
      ? `${formatMegabytes(statsState.megabytes)} MB generated (decimal MB)`
      : statsState.status === 'error'
        ? 'Stats temporarily unavailable'
        : 'Loading stats...';

  return (
    <footer role="contentinfo" className="site-footer">
      <div className="footer-shell">
        <div className="footer-main">
          <div className="footer-brand-col">
            <div className="footer-brand">
              <div className="footer-brand-name">
                <a href={siteUrl} className="link footer-brand-link">
                  GPT to PDF
                </a>
              </div>
              <div className="footer-brand-subtitle">Clean exports from your ChatGPT conversations</div>
            </div>

            <div className="footer-proof-card" ref={counterRef} aria-live="polite">
              <div className="footer-proof-label">Trusted for</div>
              <div className="footer-proof-value">
                <span className={`footer-proof-dot ${isVisible ? 'is-visible' : ''}`} aria-hidden />
                <span className="footer-proof-count">{countText}</span>
                <span className="footer-proof-suffix">successful PDFs</span>
              </div>
              <div className="footer-proof-bytes">{megabytesText}</div>
            </div>
          </div>

          <div className="footer-columns">
            <div className="footer-col">
              <h3 className="footer-col-heading">Product</h3>
              <nav className="footer-col-links" aria-label="Product links">
                <a href="/" className="link footer-link">Home</a>
                <a href="/chatgpt-shared-link-to-pdf" className="link footer-link">Shared Links</a>
                <a href="/how-to-use" className="link footer-link">How to use</a>
                <a href="/video/how-to-convert-chatgpt-to-pdf" className="link footer-link">Video guide</a>
              </nav>
            </div>

            <div className="footer-col">
              <h3 className="footer-col-heading">Resources</h3>
              <nav className="footer-col-links" aria-label="Resources links">
                <a href="/#faq" className="link footer-link">FAQ</a>
                <a href="/about" className="link footer-link">About</a>
                <a href="/blog" className="link footer-link">Guides</a>
                <a href="/support" className="link footer-link">Support</a>
                <a href="/contact" className="link footer-link">Contact</a>
              </nav>
            </div>

            <div className="footer-col">
              <h3 className="footer-col-heading">Legal</h3>
              <nav className="footer-col-links" aria-label="Legal links">
                <a href="/privacy-policy" className="link footer-link">Privacy Policy</a>
                <a href="/terms" className="link footer-link">Terms</a>
              </nav>
            </div>
          </div>
        </div>

        <div className="footer-bottom-bar">
          <div className="footer-meta-row">
            <a href={creatorUrl} className="link footer-meta-link">
              {creatorName}
            </a>
            <span aria-hidden="true">•</span>
            <a href={siteUrl} className="link footer-meta-link">
              {siteHost}
            </a>
            <span aria-hidden="true">•</span>
            <a
              href="https://github.com/PrafulCodes/GPT-to-PDF"
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub repository"
              className="link footer-meta-link footer-github-link"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0 0 24 12c0-6.63-5.37-12-12-12z" />
              </svg>
            </a>
            <a
              href="mailto:prafulmohite2006@gmail.com"
              aria-label="Email Praful Mohite"
              className="link footer-meta-link footer-github-link"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect width="20" height="16" x="2" y="4" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
            </a>
          </div>

          <div className="footer-disclaimer">
            © 2026 GPTtoPDF. Not affiliated with or endorsed by OpenAI. ChatGPT is a trademark of OpenAI.
          </div>
        </div>
      </div>

      <style>{`
        .site-footer {
          background-color: #0b1120;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
          color: #cbd5e1;
        }

        .footer-brand-col {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 20px;
        }

        .footer-brand {
          display: flex;
          flex-direction: column;
          gap: 6px;
        }

        .footer-shell {
          display: block;
          width: 100%;
          max-width: 1120px;
          padding: 0 20px;
          box-sizing: border-box;
          margin-inline: auto;
        }

        .footer-main {
          display: grid;
          grid-template-columns: minmax(0, 1.1fr) minmax(0, 1.5fr);
          align-items: start;
          gap: 48px;
        }

        .footer-columns {
          display: grid;
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 32px;
        }

        .footer-col {
          display: flex;
          flex-direction: column;
          gap: 12px;
        }

        .footer-col-heading {
          margin: 0;
          font-size: 12px;
          font-weight: 600;
          text-transform: uppercase;
          letter-spacing: 0.08em;
          color: #94a3b8;
        }

        .footer-col-links {
          display: flex;
          flex-direction: column;
          gap: 10px;
        }

        .footer-bottom-bar {
          margin-top: 36px;
          padding-top: 20px;
          border-top: 1px solid rgba(255, 255, 255, 0.1);
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 16px;
          flex-wrap: wrap;
        }

        .footer-disclaimer {
          margin: 0;
          font-size: 12px;
          line-height: 1.5;
          color: #94a3b8;
        }

        .footer-brand-name {
          font-family: var(--font-mono);
          font-size: 15px;
          font-weight: 600;
          letter-spacing: -0.02em;
        }

        .footer-brand-link {
          color: #f8fafc;
        }

        .footer-brand-subtitle {
          font-size: 13px;
          color: #94a3b8;
          line-height: 1.5;
        }

        .footer-proof-card {
          width: 100%;
          max-width: 280px;
          padding: 14px 16px;
          border: 1px solid rgba(255, 255, 255, 0.1);
          border-radius: 14px;
          background: rgba(255, 255, 255, 0.05);
          box-sizing: border-box;
        }

        .footer-proof-label {
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.12em;
          color: #94a3b8;
          margin-bottom: 6px;
        }

        .footer-proof-value {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-size: 15px;
          font-weight: 600;
          color: #f8fafc;
          white-space: normal;
          flex-wrap: wrap;
          line-height: 1.4;
        }

        .footer-proof-count {
          font-family: var(--font-mono);
          font-size: 18px;
          font-variant-numeric: tabular-nums;
          letter-spacing: -0.02em;
        }

        .footer-proof-suffix {
          color: #cbd5e1;
        }

        .footer-proof-bytes {
          margin-top: 7px;
          color: #94a3b8;
          font-size: 12px;
        }

        .footer-link,
        .footer-meta-link {
          font-size: 13px;
          color: #cbd5e1;
          text-decoration: none;
        }

        .footer-link:hover,
        .footer-meta-link:hover {
          color: #ffffff;
          text-decoration: underline;
        }

        .footer-github-link {
          display: inline-flex;
          align-items: center;
          transition: color var(--transition-fast);
        }

        .footer-meta-row {
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
          align-items: center;
          font-size: 12px;
          color: #94a3b8;
        }

        @media (max-width: 760px) {
          .footer-main {
            grid-template-columns: 1fr;
            gap: 32px;
          }

          .footer-columns {
            grid-template-columns: repeat(3, minmax(0, 1fr));
            gap: 24px;
          }
        }

        @media (max-width: 640px) {
          .footer-columns {
            grid-template-columns: repeat(2, minmax(0, 1fr));
            gap: 24px;
          }

          .footer-proof-card {
            max-width: 100%;
          }

          .footer-proof-value {
            font-size: 14px;
          }

          .footer-proof-count {
            font-size: 17px;
          }

          .footer-bottom-bar {
            margin-top: 28px;
            flex-direction: column;
            align-items: flex-start;
            gap: 8px;
          }
        }

        @media (max-width: 414px) {
          .footer-shell { padding-inline: 16px; }
        }

        @media (max-width: 320px) {
          .footer-shell { padding-inline: 12px; }
        }
      `}</style>
    </footer>
  );
}

function formatNumber(value: number) {
  return new Intl.NumberFormat('en-US').format(value);
}

function formatMegabytes(value: number) {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(value);
}

function useAnimatedCount(target: number | null, shouldAnimate: boolean) {
  const [value, setValue] = useState(0);
  const previousTargetRef = useRef(0);

  useEffect(() => {
    if (target === null) {
      previousTargetRef.current = 0;
      setValue(0);
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!shouldAnimate || prefersReducedMotion) {
      previousTargetRef.current = target;
      setValue(target);
      return;
    }

    const from = previousTargetRef.current;
    if (from === target) {
      setValue(target);
      return;
    }

    const duration = 1200;
    const start = performance.now();
    let frame = 0;

    const step = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextValue = Math.round(from + (target - from) * eased);

      setValue(nextValue);

      if (progress < 1) {
        frame = requestAnimationFrame(step);
      } else {
        previousTargetRef.current = target;
      }
    };

    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [shouldAnimate, target]);

  return target === null ? 0 : value;
}
