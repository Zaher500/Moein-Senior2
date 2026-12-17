// Arabic keyboards often type Arabic-Indic (٠–٩) or Extended/Persian (۰–۹) digits.
// Codes and phone numbers must be sent to the backend as 0–9.

const ARABIC_INDIC_ZERO = 0x0660;
const EXTENDED_ARABIC_INDIC_ZERO = 0x06f0;

export function toLatinDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const code = ch.charCodeAt(0);
    const base = code >= EXTENDED_ARABIC_INDIC_ZERO ? EXTENDED_ARABIC_INDIC_ZERO : ARABIC_INDIC_ZERO;
    return String(code - base);
  });
}

/** Converts to 0–9 and drops everything that is not a digit. */
export function onlyDigits(value: string): string {
  return toLatinDigits(value).replace(/[^0-9]/g, '');
}
