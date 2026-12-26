import { NextRequest, NextResponse } from 'next/server';

const CANONICAL_HOST = 'www.gpttopdf.site';
const STAGING_HOST = 'gpt-to-pdf-rdijda.quicktane.app';

export function middleware(request: NextRequest) {
  if (request.nextUrl.pathname === '/api/health') {
    return NextResponse.next();
  }

  if (process.env.NODE_ENV !== 'production') {
    return NextResponse.next();
  }

  const url = request.nextUrl.clone();
  const host = (request.headers.get('x-forwarded-host') || request.headers.get('host') || url.host)
    .split(',')[0]
    .trim()
    .toLowerCase();
  const protocol = (request.headers.get('x-forwarded-proto') || url.protocol.replace(':', ''))
    .split(',')[0]
    .trim()
    .toLowerCase();

  const isStaging = host === STAGING_HOST;
  const targetHost = isStaging ? STAGING_HOST : CANONICAL_HOST;

  let changed = false;

  if (host !== targetHost || protocol !== 'https') {
    url.protocol = 'https:';
    url.hostname = targetHost;
    url.port = '';
    changed = true;
  }

  for (const key of Array.from(url.searchParams.keys())) {
    const normalizedKey = key.toLowerCase();
    if (
      normalizedKey === 'ref' ||
      normalizedKey === 'fbclid' ||
      normalizedKey === 'gclid' ||
      normalizedKey === 'msclkid' ||
      normalizedKey.startsWith('utm_')
    ) {
      url.searchParams.delete(key);
      changed = true;
    }
  }

  if (changed) {
    url.hostname = targetHost;
    url.protocol = 'https:';
    url.port = '';
    return NextResponse.redirect(url, 308);
  }

  const response = NextResponse.next();

  if (isStaging) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  }

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)']
};
