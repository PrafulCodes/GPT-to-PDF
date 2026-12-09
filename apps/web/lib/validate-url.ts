export const ALLOWED_CHAT_HOSTS = [
  'chat.openai.com',
  'chatgpt.com',
  'share.openai.com',
  'shareg.pt'
] as const;

export function isAllowedChatHost(hostname: string) {
  const host = hostname.toLowerCase();
  return (ALLOWED_CHAT_HOSTS as readonly string[]).includes(host);
}

export function parseAndValidateChatUrl(input: unknown): { ok: true; url: URL } | { ok: false; reason: string } {
  if (!input || typeof input !== 'string') {
    return { ok: false, reason: 'Empty or invalid input' };
  }

  const trimmed = input.trim();
  if (!trimmed) {
    return { ok: false, reason: 'Empty or invalid input' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Malformed URL' };
  }

  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'URL must use HTTPS' };
  }
  if (parsed.port && parsed.port !== '443') {
    return { ok: false, reason: 'URL port is not allowed' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'Embedded credentials are not allowed' };
  }
  if (parsed.search || parsed.hash) {
    return { ok: false, reason: 'URL query and fragment parameters are not allowed' };
  }

  if (!isAllowedChatHost(parsed.hostname)) {
    return { ok: false, reason: 'URL is not a supported ChatGPT share link' };
  }

  const sharePath = parsed.hostname === 'shareg.pt'
    ? /^\/(?:s\/)?[A-Za-z0-9_-]{8,128}$/
    : /^\/share\/[A-Za-z0-9_-]{8,128}$/;
  if (!sharePath.test(parsed.pathname)) {
    return { ok: false, reason: 'URL path looks malformed' };
  }

  return { ok: true, url: parsed };
}

export function validateChatGptShareUrl(input: unknown): { ok: true; url: string } | { ok: false; reason: string } {
  const result = parseAndValidateChatUrl(input);
  if (!result.ok) {
    return result;
  }

  return { ok: true, url: result.url.toString() };
}
