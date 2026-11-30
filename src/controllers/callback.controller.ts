import { Request, Response } from 'express';
import { env } from '../config/env.js';
import { HttpStatus } from '../config/httpStatus.js';
import { verifyAyetCallback } from '../lib/ayet.js';
import {
  extractOfferwallAdSignature,
  OFFERWALLAD_HEADERS,
  verifyOfferwallAdPassword,
  verifyOfferwallAdSignature,
} from '../lib/offerwallad.js';
import { sendData } from '../lib/response.js';
import { AppError } from '../lib/errors.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import {
  processAyetCallback,
  processOfferwallAdCallback,
} from '../services/callback.service.js';
import {
  ayetCallbackSchema,
  offerwallAdCallbackSchema,
} from '../types/callback.types.js';

const SECURITY_HASH_HEADER = 'x-ayetstudios-security-hash';

const isIpAllowed = (req: Request): boolean => {
  const whitelist = (env.AYET_CALLBACK_IP_WHITELIST ?? '')
    .split(',')
    .map((ip) => ip.trim())
    .filter(Boolean);

  if (whitelist.length === 0) {
    return true;
  }

  return whitelist.includes(req.ip ?? '');
};

// Public server-to-server endpoint called by ayeT. Not authenticated and
// excluded from Arcjet bot rules in app.ts; protection is the IP allowlist
// (when configured) plus the HMAC signature on the raw query string.
export const ayetCallback = asyncHandler(
  async (req: Request, res: Response) => {
    if (!isIpAllowed(req)) {
      throw AppError.forbidden(
        'CALLBACK_IP_DENIED',
        'Callback source is not allowed'
      );
    }

    if (!env.AYET_CALLBACK_SECRET) {
      throw AppError.serviceUnavailable(
        'CALLBACK_NOT_CONFIGURED',
        'Callback verification is not configured'
      );
    }

    const queryStart = req.originalUrl.indexOf('?');
    const rawQuery =
      queryStart === -1 ? '' : req.originalUrl.slice(queryStart + 1);
    const signature = req.get(SECURITY_HASH_HEADER);

    const values = verifyAyetCallback(
      rawQuery,
      signature,
      env.AYET_CALLBACK_SECRET
    );

    if (!values) {
      throw AppError.forbidden(
        'INVALID_SIGNATURE',
        'Invalid callback signature'
      );
    }

    const parsed = ayetCallbackSchema.safeParse(
      Object.fromEntries(values)
    );

    // ayeT requires HTTP 200 for every verified callback, including
    // valid-but-unprocessable ones, or it will retry.
    if (!parsed.success) {
      sendData(res, { status: 'malformed' }, HttpStatus.OK);
      return;
    }

    const outcome = await processAyetCallback(parsed.data, rawQuery);
    sendData(res, { status: outcome }, HttpStatus.OK);
  }
);

// Public server-to-server endpoint called by offerwall.ad. Not authenticated
// and excluded from Arcjet bot rules in app.ts; protection is the HMAC-SHA256
// signature over the raw JSON body plus the shared callback password field.
// Like ayeT, every verified callback gets HTTP 200 so the provider does not
// retry; only unverified requests are rejected.
export const offerwallAdCallback = asyncHandler(
  async (req: Request, res: Response) => {
    const password = env.OFFERWALLAD_CALLBACK_SECRET;
    const signingSecret = env.OFFERWALLAD_SIGNING_SECRET;
    if (!password || !signingSecret) {
      throw AppError.serviceUnavailable(
        'CALLBACK_NOT_CONFIGURED',
        'Callback verification is not configured'
      );
    }

    if (!req.rawBody) {
      throw AppError.badRequest(
        'INVALID_BODY',
        'Request body is required'
      );
    }

    const signature = extractOfferwallAdSignature(
      req.get(OFFERWALLAD_HEADERS.signature)
    );

    if (!verifyOfferwallAdSignature(req.rawBody, signature, signingSecret)) {
      throw AppError.forbidden(
        'INVALID_SIGNATURE',
        'Invalid callback signature'
      );
    }

    const parsed = offerwallAdCallbackSchema.safeParse(req.body);

    // ayeT-style rule: a verified callback that is malformed still gets 200
    // so the provider does not retry an event we can never process.
    if (!parsed.success) {
      sendData(res, { status: 'malformed' }, HttpStatus.OK);
      return;
    }

    // The shared password is a second factor inside the signed body: it is
    // covered by the HMAC, so checking it after signature verification cannot
    // be bypassed, and it catches a secret mismatch on the provider side.
    if (!verifyOfferwallAdPassword(parsed.data.password, password)) {
      throw AppError.forbidden(
        'INVALID_SIGNATURE',
        'Invalid callback credentials'
      );
    }

    const rawBody = req.rawBody.toString('utf8');
    const outcome = await processOfferwallAdCallback(parsed.data, rawBody);
    sendData(res, { status: outcome }, HttpStatus.OK);
  }
);
