// Parses a numeric URL id; returns null if invalid (route then answers 404).
export function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function parseBool(value) {
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}
