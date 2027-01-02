import type { Metadata } from 'next';
import Navbar from '../../components/Navbar';
import Footer from '../../components/Footer';
import SupportContributionCard from '../../components/SupportContributionCard';
import { siteUrl } from '../../lib/branding';

export const metadata: Metadata = {
  title: 'Support GPTtoPDF',
  description:
    'Optional contributions to help cover hosting, server-side PDF rendering, and ongoing maintenance for GPTtoPDF.',
  alternates: {
    canonical: `${siteUrl}/support`
  },
  openGraph: {
    title: 'Support GPTtoPDF',
    description:
      'Optional contributions to help cover hosting, server-side PDF rendering, and ongoing maintenance for GPTtoPDF.',
    url: `${siteUrl}/support`,
    type: 'website',
    images: [
      {
        url: `${siteUrl}/og-image.png`,
        width: 1200,
        height: 630
      }
    ]
  }
};

const COST_ITEMS = [
  {
    title: 'Hosting & Infrastructure',
    description: 'Keeping the web app fast, available, and reliable across regions.'
  },
  {
    title: 'Server-side PDF Generation',
    description: 'Compute resources for headless Chromium rendering and MathJax equation layout.'
  },
  {
    title: 'Database & Bandwidth',
    description: 'Aggregate usage counters, operational telemetry, and global asset delivery.'
  },
  {
    title: 'Security, Maintenance & Development',
    description: 'Dependency updates, parser fixes for ChatGPT changes, and keeping the tool free.'
  }
];

const githubSponsorsUrl = process.env.NEXT_PUBLIC_GITHUB_SPONSORS_URL;
let validGithubSponsorsUrl: string | null = null;
if (githubSponsorsUrl) {
  try {
    const parsedUrl = new URL(githubSponsorsUrl);
    if (parsedUrl.protocol === 'https:') validGithubSponsorsUrl = parsedUrl.toString();
  } catch {
    validGithubSponsorsUrl = null;
  }
}

export default function SupportPage() {
  return (
    <div>
      <Navbar />
      <main className="px-4 py-12">
        <div className="mx-auto max-w-3xl space-y-10">
          <header className="space-y-4">
            <h1 className="text-3xl font-extrabold tracking-tight text-[var(--color-text-primary)] sm:text-4xl">
              Support GPTtoPDF
            </h1>
            <p className="text-base leading-relaxed text-[var(--color-text-secondary)] sm:text-lg">
              GPTtoPDF is free and open-source. Every feature, including math rendering, code blocks,
              and tables, remains completely free without limits or signups. Contributions are 100%
              optional and help cover the real cost of running the service.
            </p>
          </header>

          <SupportContributionCard />

          <section
            aria-labelledby="github-sponsors-heading"
            className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 shadow-[var(--shadow-sm)] sm:p-8"
          >
            <h2
              id="github-sponsors-heading"
              className="text-lg font-semibold text-[var(--color-text-primary)]"
            >
              Outside India? Support with GitHub Sponsors
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--color-text-secondary)]">
              International supporters can contribute securely through GitHub Sponsors.
            </p>
            {validGithubSponsorsUrl ? (
              <a
                href={validGithubSponsorsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-5 inline-flex rounded-xl bg-[var(--color-accent)] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[var(--color-accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
              >
                Visit GitHub Sponsors
              </a>
            ) : (
              <p role="status" className="mt-4 text-sm text-[var(--color-text-tertiary)]">
                GitHub Sponsors is not configured yet.
              </p>
            )}
          </section>

          <section aria-labelledby="where-contributions-go" className="space-y-5">
            <h2
              id="where-contributions-go"
              className="text-2xl font-bold tracking-tight text-[var(--color-text-primary)]"
            >
              Where Contributions Go
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {COST_ITEMS.map((item) => (
                <div
                  key={item.title}
                  className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5"
                >
                  <h3 className="text-base font-semibold text-[var(--color-text-primary)]">
                    {item.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
                    {item.description}
                  </p>
                </div>
              ))}
            </div>
          </section>

          <section
            aria-labelledby="contribute-on-github"
            className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-6 space-y-4"
          >
            <h2
              id="contribute-on-github"
              className="text-xl font-bold tracking-tight text-[var(--color-text-primary)]"
            >
              Contribute on GitHub
            </h2>
            <p className="text-sm leading-relaxed text-[var(--color-text-secondary)]">
              You can also support GPTtoPDF without donating by starring the repository, reporting
              bugs, suggesting features, or submitting pull requests.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <a
                href="https://github.com/PrafulCodes/GPT-to-PDF"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-4 py-2.5 text-sm font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-neutral-100)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
              >
                View Repository
              </a>
              <a
                href="https://github.com/PrafulCodes/GPT-to-PDF/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-raised)] px-4 py-2.5 text-sm font-medium text-[var(--color-text-primary)] transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-neutral-100)] focus:outline-none focus:ring-2 focus:ring-[var(--color-accent)]"
              >
                Report a Bug / Request Feature
              </a>
            </div>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
