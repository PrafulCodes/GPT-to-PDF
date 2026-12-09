'use client';

import React, { useEffect, useRef, useState } from 'react';
import { creatorName, creatorUrl, siteHost, siteUrl } from '../lib/branding';

export default function Footer() {
  const [stats, setStats] = useState<{ count: number; megabytes: number } | null>(null);
  const [isVisible, setIsVisible] = useState(false);
  const counterRef = useRef<HTMLDivElement | null>(null);
  const animatedCount = useAnimatedCount(stats?.count ?? null, isVisible);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function loadStats() {
      try {
        const res = await fetch('/api/stats', { signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data?.pdfGeneratedCount === 'number' && typeof data?.pdfGeneratedMegabytes === 'number') {
          setStats({ count: data.pdfGeneratedCount, megabytes: data.pdfGeneratedMegabytes });
        }
      } catch {
        // Keep footer resilient if stats call fails.
      }
    }

    loadStats();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    const element = counterRef.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.35 }
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const countText = stats === null ? '...' : formatNumber(animatedCount);
  const megabytesText = stats === null ? '...' : `${formatMegabytes(stats.megabytes)} MB`;

  return (
    <footer role="contentinfo" className="site-footer">
      <div className="footer-shell">
        <div className="footer-main">
          <div className="footer-brand">
            <div className="footer-brand-name">
              <a href={siteUrl} className="link footer-brand-link">
                GPT to PDF
              </a>
            </div>
            <div className="footer-brand-subtitle">Clean exports from your ChatGPT conversations</div>
          </div>

          <div className="footer-right">
            <div className="footer-proof-card" ref={counterRef} aria-live="polite">
              <div className="footer-proof-label">Trusted for</div>
              <div className="footer-proof-value">
                <span className={`footer-proof-dot ${isVisible ? 'is-visible' : ''}`} aria-hidden />
                <span className="footer-proof-count">{countText}</span>
                <span className="footer-proof-suffix">successful PDFs</span>
              </div>
              <div className="footer-proof-bytes">{megabytesText} generated (decimal MB)</div>
            </div>

            <div className="footer-nav-groups">
              <nav className="footer-links" aria-label="Main links">
                <a href="/" className="link footer-link">Home</a>
                <a href="/chatgpt-shared-link-to-pdf" className="link footer-link">Shared Links</a>
                <a href="/how-to-use" className="link footer-link">How to use</a>
                <a href="/video/how-to-convert-chatgpt-to-pdf" className="link footer-link">Video guide</a>
                <a href="/#faq" className="link footer-link">FAQ</a>
                <a href="/about" className="link footer-link">About</a>
                <a href="/blog" className="link footer-link">Guides</a>
                <a href="/contact" className="link footer-link">Contact</a>
              </nav>
              <nav className="footer-links footer-legal" aria-label="Legal links">
                <a href="/privacy-policy" className="link footer-link">Privacy Policy</a>
                <a href="/terms" className="link footer-link">Terms</a>
              </nav>
            </div>
          </div>
        </div>
        <div className="footer-meta-row">
          <a href={creatorUrl} className="link footer-meta-link">
            {creatorName}
          </a>
          <span aria-hidden="true">•</span>
          <a href={siteUrl} className="link footer-meta-link">
            {siteHost}
          </a>
        </div>

        <div className="footer-disclaimer">
          © 2026 GPTtoPDF. Not affiliated with or endorsed by OpenAI. ChatGPT is a trademark of OpenAI.
        </div>
      </div>

      <style>{`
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
          grid-template-columns: minmax(0, 0.8fr) minmax(0, 2fr);
          align-items: start;
          gap: 32px;
        }

        .footer-right {
          display: grid;
          grid-template-columns: minmax(220px, 0.8fr) minmax(0, 1.2fr);
          align-items: start;
          gap: 24px;
        }

        .footer-disclaimer {
          margin-top: 8px;
          font-size: 12px;
          line-height: 1.5;
          color: var(--color-text-tertiary);
        }

        .footer-brand-name {
          font-family: var(--font-mono);
          font-size: 15px;
          font-weight: 600;
          letter-spacing: -0.02em;
        }

        .footer-brand-link {
          color: var(--color-text-primary);
        }

        .footer-brand-subtitle {
          font-size: 13px;
          color: var(--color-text-tertiary);
          line-height: 1.5;
        }

        .footer-proof-card {
          min-width: 240px;
          padding: 14px 16px;
          border: 1px solid rgba(15, 23, 42, 0.08);
          border-radius: 18px;
          background: linear-gradient(180deg, rgba(255,255,255,0.92), rgba(248,250,252,0.98));
          box-shadow: 0 12px 32px rgba(15,23,42,0.06);
        }

        .footer-proof-label {
          font-size: 11px;
          text-transform: uppercase;
          letter-spacing: 0.12em;
          color: var(--color-text-tertiary);
          margin-bottom: 6px;
        }

        .footer-proof-value {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          font-size: 15px;
          font-weight: 600;
          color: var(--color-text-primary);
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
          color: var(--color-text-secondary);
        }

        .footer-proof-bytes {
          margin-top: 7px;
          color: var(--color-text-tertiary);
          font-size: 12px;
        }

        .footer-nav-groups {
          display: flex;
          flex-direction: column;
          align-items: flex-end;
          gap: 12px;
          min-width: 0;
        }

        .footer-links {
          display: flex;
          gap: 16px;
          flex-wrap: wrap;
          justify-content: flex-end;
        }

        .footer-legal {
          opacity: 0.85;
          gap: 12px;
        }

        .footer-link,
        .footer-meta-link {
          font-size: 13px;
          color: var(--color-text-tertiary);
          text-decoration: none;
        }

        .footer-link:hover,
        .footer-meta-link:hover {
          color: var(--color-text-primary);
          text-decoration: underline;
        }

        .footer-meta-row {
          margin-top: 24px;
          padding-top: 16px;
          border-top: 1px solid var(--color-border);
          display: flex;
          gap: 8px;
          flex-wrap: wrap;
          align-items: center;
          font-size: 12px;
          color: var(--color-text-tertiary);
        }

        @media (max-width: 760px) {
          .footer-main {
            grid-template-columns: 1fr;
            gap: 20px;
          }

          .footer-right {
            grid-template-columns: minmax(200px, 0.8fr) minmax(0, 1.2fr);
          }

          .footer-nav-groups {
            align-items: flex-start;
          }

          .footer-links {
            justify-content: flex-start;
          }
        }

        @media (max-width: 640px) {
          .footer-right {
            grid-template-columns: 1fr;
            gap: 18px;
          }

          .footer-proof-card {
            width: 100%;
            min-width: 0;
            box-sizing: border-box;
          }

          .footer-proof-value {
            font-size: 14px;
          }

          .footer-proof-count {
            font-size: 17px;
          }

          .footer-meta-row { margin-top: 20px; }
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

function varWeight(name: 'regular'|'medium') {
  return name === 'medium' ? 500 : 400;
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
    if (!shouldAnimate || target === null) return;

    const from = previousTargetRef.current;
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

  useEffect(() => {
    if (target === null) {
      previousTargetRef.current = 0;
      setValue(0);
    }
  }, [target]);

  return target === null ? 0 : value;
}
