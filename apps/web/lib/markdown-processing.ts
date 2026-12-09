export function normalizeMarkdownSource(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function protectMarkdownCode(source: string): { source: string; restore: (value: string) => string } {
  const protectedValues: string[] = [];
  const token = (index: number) => `CHATGPT_PDF_CODE_${index}_TOKEN`;
  const protectedSource = source.replace(/(`{3,}|~{3,})[\s\S]*?\1|`[^`\n]+`/g, (value) => {
    const index = protectedValues.push(value) - 1;
    return token(index);
  });

  return {
    source: protectedSource,
    restore: (value) => value.replace(/CHATGPT_PDF_CODE_(\d+)_TOKEN/g, (_match, index: string) =>
      protectedValues[Number(index)] || '')
  };
}

function normalizeLatexEnvironments(source: string): string {
  return source.replace(/(\$\$|(?<!\$)\$)([\s\S]*?)\1/g, (_match, delimiter: string, content: string) => {
    const normalized = content
      .replace(/\\begin\{(?:equation|equation\*)\}/g, '')
      .replace(/\\end\{(?:equation|equation\*)\}/g, '')
      .replace(/\\begin\{gather\*?\}/g, '\\begin{gathered}')
      .replace(/\\end\{gather\*?\}/g, '\\end{gathered}');
    return delimiter === '$$'
      ? `$$\n${normalized.trim()}\n$$`
      : `$${normalized}$`;
  });
}

export function normalizeLatexDelimiters(source: string): string {
  const protectedCode = protectMarkdownCode(source);
  let normalized = protectedCode.source;
  normalized = normalized.replace(/\\\[([\s\S]*?)\\\]/g, (_match, inner) => `$$\n${inner.trim()}\n$$`);
  normalized = normalized.replace(/\\\(([\s\S]*?)\\\)/g, (_match, inner) => `$${inner}$`);
  return protectedCode.restore(normalizeLatexEnvironments(normalized));
}
