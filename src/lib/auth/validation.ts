const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

export const PASSWORD_MIN_LENGTH = 8;
// bcrypt only uses the first 72 bytes of a password, so longer input is rejected, not silently cut.
export const PASSWORD_MAX_BYTES = 72;

export function normalizeEmail(raw: FormDataEntryValue | null | undefined): string {
  return typeof raw === "string" ? raw.trim().toLowerCase() : "";
}

export function normalizeName(raw: FormDataEntryValue | null | undefined): string {
  return typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
}

export function readPassword(raw: FormDataEntryValue | null | undefined): string {
  return typeof raw === "string" ? raw : "";
}

export function validateEmail(email: string): string | null {
  if (!email) return "Enter your email address.";
  if (email.length > 254 || !EMAIL_RE.test(email)) return "Enter a valid email address.";
  return null;
}

export function validateName(name: string): string | null {
  if (!name) return "Enter your name.";
  if (name.length > 80) return "Use 80 characters or fewer.";
  if (CONTROL_CHARS.test(name)) return "Remove special control characters.";
  return null;
}

export function validateNewPassword(password: string): string | null {
  if (!password) return "Choose a password.";
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (Buffer.byteLength(password, "utf8") > PASSWORD_MAX_BYTES) {
    return "That password is too long. Use 72 bytes or fewer.";
  }
  return null;
}
