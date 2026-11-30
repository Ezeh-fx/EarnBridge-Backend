import { createHmac, timingSafeEqual } from 'node:crypto';

// Verification of offerwall.ad publisher postbacks (JSON webhook).
// Docs: https://offerwall.ad/help/verify-publisher-webhook-signatures
// The signature header is `X-Offerwall-Ad-Signature: sha256=<hex>` where the
// hex is HMAC-SHA256 over the exact raw request body, keyed with the shared
// callback password configured on the postback.

const SIGNATURE_HEADER = 'x-offerwall-ad-signature';
const SIGNATURE_PATTERN = /^sha256=([0-9a-f]{64})$/;

export const OFFERWALLAD_HEADERS = {
  signature: SIGNATURE_HEADER,
  event: 'x-offerwall-ad-event',
  eventId: 'x-offerwall-ad-event-id',
} as const;

export const extractOfferwallAdSignature = (
  headerValue: string | undefined
): string | null => {
  if (typeof headerValue !== 'string') {
    return null;
  }
  const match = SIGNATURE_PATTERN.exec(headerValue.trim());
  return match ? match[1] : null;
};

export const verifyOfferwallAdSignature = (
  rawBody: Buffer,
  signature: string | null,
  secret: string
): boolean => {
  if (!secret || signature === null) {
    return false;
  }

  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const provided = Buffer.from(signature, 'hex');

  return (
    provided.length === expected.length &&
    timingSafeEqual(expected, provided)
  );
};

// The postback also carries the shared callback password as a body field.
// Comparing it in addition to the HMAC means a leaked signature alone is not
// enough, and it catches misconfigured endpoints that sign with a different
// secret than the password field.
export const verifyOfferwallAdPassword = (
  password: unknown,
  secret: string
): boolean => {
  if (typeof password !== 'string' || !secret) {
    return false;
  }

  const provided = Buffer.from(password, 'utf8');
  const expected = Buffer.from(secret, 'utf8');

  return (
    provided.length === expected.length &&
    timingSafeEqual(provided, expected)
  );
};
