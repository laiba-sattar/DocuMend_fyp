/**
 * privacyScan.js — finds personal details in the text, before it is shared.
 *
 * Plain patterns that run on this device; nothing is sent anywhere or stored.
 * It looks for what has a recognisable shape (an email address, a phone, ID,
 * card or bank account number). It cannot know that a name or a street is
 * private, and the panel says so.
 */
const digits = (text) => text.replace(/\D/g, '');

/** The check digit every payment card number ends with. */
function isCardNumber(text) {
  const number = digits(text);
  if (number.length < 13 || number.length > 19 || /^(\d)\1+$/.test(number)) return false;
  const sum = [...number].reverse().reduce((total, digit, index) => {
    const value = Number(digit) * (index % 2 ? 2 : 1);
    return total + (value > 9 ? value - 9 : value);
  }, 0);
  return sum % 10 === 0;
}

/** The check every IBAN passes: moved, spelled out in digits, it leaves 1 when divided by 97. */
function isIban(text) {
  const iban = text.replace(/\s/g, '').toUpperCase();
  if (iban.length < 15 || iban.length > 34) return false;
  const number = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (letter) => letter.charCodeAt(0) - 55);
  return [...number].reduce((rest, digit) => (rest * 10 + Number(digit)) % 97, 0) === 1;
}

const isPhone = (text) => {
  const count = digits(text).length;
  return count >= 10 && count <= 15 && !/^\d{4}-\d{4}$/.test(text);
};

// Most certain first: a card number must not be reported as a phone number too.
const KINDS = [
  { label: 'Email address', pattern: /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)*\.\p{L}{2,}/gu },
  { label: 'ID card number (CNIC)', pattern: /(?<![\d-])\d{5}-\d{7}-\d(?![\d-])/g },
  { label: 'Bank account (IBAN)', pattern: /(?<![\p{L}\d])[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){2,7}(?: ?[A-Z\d]{1,4})?(?![\p{L}\d])/gu, check: isIban },
  { label: 'Payment card number', pattern: /(?<![\d./-])\d(?:[ -]?\d){12,18}(?![\d/-])/g, check: isCardNumber },
  { label: 'Phone number', pattern: /(?<![\w./-])(?:\+\d|\(0\d|0\d)[\d ()-]{7,17}\d(?![\w/-])/g, check: isPhone },
];

/** What was found, in the order it appears: [{ label, text, start, end }]. */
export function findPersonalDetails(text) {
  const found = [];
  KINDS.forEach(({ label, pattern, check }) => {
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      const taken = found.some((other) => start < other.end && end > other.start);
      if (!taken && (!check || check(match[0]))) found.push({ label, text: match[0], start, end });
    }
  });
  return found.sort((a, b) => a.start - b.start);
}
