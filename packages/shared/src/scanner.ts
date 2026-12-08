export interface ValidationIssue {
  code: string;
  severity: 'error' | 'warning';
  file?: string;
  message: string;
}

const TEXT_ASSET_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.htm',
  '.svg',
]);

const JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.html', '.htm']);

const ALLOWED_XML_NAMESPACES = new Set([
  'http://www.w3.org/2000/svg',
  'https://www.w3.org/2000/svg',
  'http://www.w3.org/1999/xlink',
  'https://www.w3.org/1999/xlink',
  'http://www.w3.org/1999/xhtml',
  'https://www.w3.org/1999/xhtml',
  'http://www.w3.org/XML/1998/namespace',
  'http://www.w3.org/2000/xmlns/',
]);

const HTTP_URL_REGEX = /https?:\/\/[^\s"'`<>()\\]+/gi;
const PROTOCOL_RELATIVE_HTML_REGEX =
  /(?:src|href|poster|action)\s*=\s*["']\/\/[^\s"'<>]+/gi;
const PROTOCOL_RELATIVE_CSS_REGEX =
  /(?:url\(\s*["']?\/\/|@import\s+["']\/\/)/gi;
const FORBIDDEN_NETWORK_REGEX =
  /(?:wss?:\/\/|\bnew\s+WebSocket\b|\bnew\s+EventSource\b|\bnavigator\.sendBeacon\b)/gi;

const SUSPECTED_SECRET_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'OpenAI/Anthropic style key', regex: /\bsk-(?:ant-|proj-)?[a-zA-Z0-9_-]{20,}\b/g },
  { label: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { label: 'GitHub token', regex: /\b(?:ghp_[A-Za-z0-9]{36}|github_pat_[A-Za-z0-9_]{20,})\b/g },
  { label: 'AWS access key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { label: 'Slack token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { label: 'Resend API key', regex: /\bre_[A-Za-z0-9_]{20,}\b/g },
];

const VIEWPORT_META_REGEX = /<meta\b[^>]*\bname\s*=\s*["']viewport["'][^>]*>/i;
const HTML_ATTR_REF_REGEX = /\b(?:src|href|poster)\s*=\s*["']([^"']+)["']/gi;
const TOUCH_SIGNAL_REGEX =
  /\b(?:pointerdown|pointermove|pointerup|touchstart|touchmove|touchend|ontouchstart|onpointerdown|TouchEvent|PointerEvent)\b/;

function getExtension(path: string): string {
  const dot = path.lastIndexOf('.');
  return dot === -1 ? '' : path.slice(dot).toLowerCase();
}

function isTextScannable(path: string): boolean {
  if (path === 'index.html') return true;
  if (!path.startsWith('assets/')) return false;
  return TEXT_ASSET_EXTENSIONS.has(getExtension(path));
}

function normalizeXmlUrl(rawUrl: string): string {
  return rawUrl.replace(/[;,.)]+$/, '');
}

function validateHtmlEntry(html: string, issues: ValidationIssue[]): void {
  if (!VIEWPORT_META_REGEX.test(html)) {
    issues.push({
      code: 'MISSING_VIEWPORT',
      severity: 'error',
      file: 'index.html',
      message: 'index.html must include a <meta name="viewport" ...> tag for mobile support',
    });
  }

  HTML_ATTR_REF_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTML_ATTR_REF_REGEX.exec(html)) !== null) {
    const rawRef = match[1]?.trim() ?? '';
    if (!rawRef) continue;
    const lower = rawRef.toLowerCase();
    if (
      lower.startsWith('data:') ||
      lower.startsWith('blob:') ||
      lower.startsWith('#') ||
      lower.startsWith('javascript:') ||
      lower.startsWith('http://') ||
      lower.startsWith('https://') ||
      lower.startsWith('//')
    ) {
      // http/https and // are handled by the network/external URL checks
      continue;
    }

    const cleanRef = rawRef.split('#')[0]!.split('?')[0]!;
    if (cleanRef.startsWith('/')) {
      issues.push({
        code: 'INVALID_ASSET_PATH',
        severity: 'error',
        file: 'index.html',
        message: `index.html reference "${rawRef}" must be relative (./assets/...), not root-absolute`,
      });
      continue;
    }
    if (cleanRef.includes('..')) {
      issues.push({
        code: 'INVALID_ASSET_PATH',
        severity: 'error',
        file: 'index.html',
        message: `index.html reference "${rawRef}" must not contain parent directory traversal (..)`,
      });
      continue;
    }

    const normalized = cleanRef.startsWith('./') ? cleanRef.slice(2) : cleanRef;
    const isAllowed =
      normalized.startsWith('assets/') ||
      normalized === 'sw-assets.json' ||
      normalized === 'index.html' ||
      normalized === 'cover.webp';
    if (!isAllowed) {
      issues.push({
        code: 'INVALID_ASSET_PATH',
        severity: 'error',
        file: 'index.html',
        message: `index.html local reference "${rawRef}" must point inside ./assets/`,
      });
    }
  }
}

/**
 * Scan bundle text files for external URLs, forbidden network APIs, leaked keys,
 * viewport meta, and mobile touch/pointer support.
 */
export function scanBundleFiles(files: ReadonlyMap<string, Uint8Array>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let hasTouchSupport = false;

  for (const [path, bytes] of files.entries()) {
    if (!isTextScannable(path)) continue;
    const text = decoder.decode(bytes);

    if (JS_EXTENSIONS.has(getExtension(path)) && TOUCH_SIGNAL_REGEX.test(text)) {
      hasTouchSupport = true;
    }

    HTTP_URL_REGEX.lastIndex = 0;
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = HTTP_URL_REGEX.exec(text)) !== null) {
      const candidate = normalizeXmlUrl(urlMatch[0]);
      if (ALLOWED_XML_NAMESPACES.has(candidate)) {
        continue;
      }
      issues.push({
        code: 'EXTERNAL_URL',
        severity: 'error',
        file: path,
        message: `Forbidden external URL detected: ${candidate}`,
      });
      break;
    }

    PROTOCOL_RELATIVE_HTML_REGEX.lastIndex = 0;
    PROTOCOL_RELATIVE_CSS_REGEX.lastIndex = 0;
    if (
      PROTOCOL_RELATIVE_HTML_REGEX.test(text) ||
      PROTOCOL_RELATIVE_CSS_REGEX.test(text)
    ) {
      issues.push({
        code: 'PROTOCOL_RELATIVE_URL',
        severity: 'error',
        file: path,
        message: 'Forbidden protocol-relative (//...) external URL detected',
      });
    }

    FORBIDDEN_NETWORK_REGEX.lastIndex = 0;
    const netMatch = FORBIDDEN_NETWORK_REGEX.exec(text);
    if (netMatch) {
      issues.push({
        code: 'FORBIDDEN_NETWORK_API',
        severity: 'error',
        file: path,
        message: `Forbidden runtime network API/protocol detected: ${netMatch[0]}`,
      });
    }

    for (const pattern of SUSPECTED_SECRET_PATTERNS) {
      pattern.regex.lastIndex = 0;
      if (pattern.regex.test(text)) {
        issues.push({
          code: 'SUSPECTED_SECRET',
          severity: 'error',
          file: path,
          message: `Suspected embedded secret or API key detected (${pattern.label})`,
        });
      }
    }

    if (path === 'index.html') {
      validateHtmlEntry(text, issues);
    }
  }

  if (files.has('index.html') && !hasTouchSupport) {
    issues.push({
      code: 'MISSING_TOUCH_SUPPORT',
      severity: 'error',
      file: 'index.html',
      message:
        'No touch or pointer event listeners found (expected pointerdown/touchstart/PointerEvent/TouchEvent for mobile-first support)',
    });
  }

  return issues;
}
