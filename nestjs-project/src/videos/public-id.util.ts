import { randomBytes } from 'node:crypto';

const PUBLIC_ID_BYTES = 8;

/** Returns 11 base64url characters, safe to use in a URL. */
export function generatePublicId(): string {
  return randomBytes(PUBLIC_ID_BYTES).toString('base64url');
}
