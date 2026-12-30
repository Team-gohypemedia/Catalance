// One format for every phone number the WhatsApp admin tables store: country code + number, digits
// only ("919876543210"). Meta already sends numbers this way; a 10-digit Indian number typed by an
// admin or saved on a user gets 91 in front; a leading 0 or 00 is dropped. Pure, no imports.

export const toStoredPhone = (value) => {
  const digits = String(value ?? "").replace(/\D/g, "").replace(/^0+/, "");
  if (/^[6-9]\d{9}$/.test(digits)) return `91${digits}`;
  return digits.length >= 8 && digits.length <= 15 ? digits : "";
};

/** True when two numbers are the same phone (compared on the stored format). */
export const samePhone = (a, b) => {
  const left = toStoredPhone(a);
  return Boolean(left) && left === toStoredPhone(b);
};
