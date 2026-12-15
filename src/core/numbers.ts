/**
 * Exchanger numbers, SLSH amounts, and the eDahab exchange USSD code.
 * Ported faithfully from the Kotlin core for Nuuge.
 */

export function normalizeExchanger(input: string): string | null {
  let digits = input.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('252')) {
    digits = digits.slice(3);
  }
  if (digits.length === 10 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length === 9 && digits[0] !== '0') {
    return digits;
  }
  return null;
}

export function prettyNumber(nineDigits: string): string {
  if (nineDigits.length !== 9) return nineDigits;
  return `0${nineDigits.slice(0, 3)} ${nineDigits.slice(3, 6)} ${nineDigits.slice(6)}`;
}

export function parseAmount(input: string): number | null {
  const digits = input.replace(/\D/g, '');
  if (!digits || digits.length > 12) return null;
  const parsed = Number(digits);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.floor(parsed);
}

export function formatThousands(value: number): string {
  return Math.floor(value).toLocaleString('en-US');
}

/** The eDahab exchange USSD code: `*119*{exchanger}*{shillings}#`. Never includes PIN. */
export function exchangeCode(exchanger: string, shillings: number): string {
  return `*119*${exchanger}*${Math.floor(shillings)}#`;
}
