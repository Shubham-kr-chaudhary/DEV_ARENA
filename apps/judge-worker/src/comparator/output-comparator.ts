import type { ComparisonMode } from '../types.js';

export interface OutputComparisonResult {
  readonly matched: boolean;
  readonly reason: string;
}

/**
 * Normalizes Windows (`\r\n`) and legacy Mac (`\r`) line endings to `\n`.
 */
export function normalizeLineEndings(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function normalizeTrimWhitespace(raw: string): string {
  const normalized = normalizeLineEndings(raw);
  const lines = normalized.split('\n').map((line) => line.replace(/[ \t]+$/g, ''));
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.join('\n');
}

function tokenizeWhitespace(raw: string): string[] {
  const trimmed = normalizeLineEndings(raw).trim();
  if (trimmed.length === 0) {
    return [];
  }
  return trimmed.split(/\s+/);
}

/**
 * Deterministic, explicit output comparison module.
 *
 * Policies:
 * - `EXACT`: Line-ending normalization (`\r\n` -> `\n`) only; exact byte-for-byte comparison.
 *   Trailing newlines, leading/trailing spaces, and internal whitespace are all significant.
 * - `TRIM_WHITESPACE`: Line-ending normalization + trims trailing horizontal whitespace per line
 *   and trailing empty lines at EOF. Preserves leading indentation and internal spacing.
 * - `TOKEN_WHITESPACE`: Compares whitespace-delimited token sequences strictly in order.
 * - `FLOAT_TOLERANCE`: Token-by-token numeric comparison verifying
 *   `|actual - expected| / max(1, |expected|) <= tolerance` (rejects `NaN` / `Infinity`).
 * - `CUSTOM_CHECKER`: Fails closed until custom checker sandboxing is explicitly implemented.
 */
export function compareOutputs(
  actualOutput: string,
  expectedOutput: string,
  mode: ComparisonMode,
  floatTolerance?: number | null,
): OutputComparisonResult {
  if (mode === 'EXACT') {
    const normActual = normalizeLineEndings(actualOutput);
    const normExpected = normalizeLineEndings(expectedOutput);
    if (normActual === normExpected) {
      return { matched: true, reason: 'Exact match after line-ending normalization.' };
    }
    return { matched: false, reason: 'Output differed under EXACT comparison.' };
  }

  if (mode === 'TRIM_WHITESPACE') {
    const normActual = normalizeTrimWhitespace(actualOutput);
    const normExpected = normalizeTrimWhitespace(expectedOutput);
    if (normActual === normExpected) {
      return { matched: true, reason: 'Matched under TRIM_WHITESPACE comparison.' };
    }
    return { matched: false, reason: 'Output differed under TRIM_WHITESPACE comparison.' };
  }

  if (mode === 'TOKEN_WHITESPACE') {
    const actualTokens = tokenizeWhitespace(actualOutput);
    const expectedTokens = tokenizeWhitespace(expectedOutput);
    if (actualTokens.length !== expectedTokens.length) {
      return {
        matched: false,
        reason: `Token count mismatch: expected ${expectedTokens.length}, got ${actualTokens.length}.`,
      };
    }
    for (let i = 0; i < expectedTokens.length; i += 1) {
      if (actualTokens[i] !== expectedTokens[i]) {
        return { matched: false, reason: `Token mismatch at index ${i}.` };
      }
    }
    return { matched: true, reason: 'All whitespace-delimited tokens matched.' };
  }

  if (mode === 'FLOAT_TOLERANCE') {
    const tolerance =
      floatTolerance !== null && floatTolerance !== undefined && floatTolerance > 0
        ? floatTolerance
        : 1e-6;
    const actualTokens = tokenizeWhitespace(actualOutput);
    const expectedTokens = tokenizeWhitespace(expectedOutput);
    if (actualTokens.length !== expectedTokens.length) {
      return {
        matched: false,
        reason: `Numeric token count mismatch: expected ${expectedTokens.length}, got ${actualTokens.length}.`,
      };
    }
    for (let i = 0; i < expectedTokens.length; i += 1) {
      const aStr = actualTokens[i] ?? '';
      const eStr = expectedTokens[i] ?? '';
      const aNum = Number(aStr);
      const eNum = Number(eStr);
      if (!Number.isFinite(aNum) || !Number.isFinite(eNum)) {
        if (aStr !== eStr) {
          return { matched: false, reason: `Non-finite or text token mismatch at index ${i}.` };
        }
        continue;
      }
      const denom = Math.max(1, Math.abs(eNum));
      const relError = Math.abs(aNum - eNum) / denom;
      if (relError > tolerance) {
        return {
          matched: false,
          reason: `Numeric token at index ${i} exceeded tolerance (${tolerance}).`,
        };
      }
    }
    return { matched: true, reason: `Matched within float tolerance (${tolerance}).` };
  }

  return {
    matched: false,
    reason: 'CUSTOM_CHECKER mode is not enabled in the current sandbox runtime.',
  };
}
