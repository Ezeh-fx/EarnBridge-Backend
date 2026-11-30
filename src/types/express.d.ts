import type { AuthenticatedUser } from './auth.types.js';

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      // Raw request body captured by express.json's verify hook. Needed for
      // HMAC verification of provider webhooks (offerwall.ad signs the exact
      // bytes, so re-serializing req.body would not match).
      rawBody?: Buffer;
    }
  }
}

export {};
