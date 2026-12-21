// Redaction for audit logs: emails and sensitive keys never reach tool_call_logs.
const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const SENSITIVE_KEY = /email|password|token|secret|api_?key|notes|brand_?id/i;

export function sanitizeText(text, max = 500) {
  const clean = String(text ?? '').replace(EMAIL_RE, '[redacted-email]');
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

export function sanitize(value, depth = 0) {
  if (typeof value === 'string') return sanitizeText(value, 300);
  if (value === null || typeof value !== 'object') return value;
  if (depth > 4) return '[truncated]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitize(v, depth + 1));
  const out = {};
  for (const [key, v] of Object.entries(value)) {
    out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : sanitize(v, depth + 1);
  }
  return out;
}
