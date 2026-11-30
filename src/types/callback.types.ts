import { z } from 'zod';

// Optional event callbacks share the endpoint but carry no reward, so they
// may omit payout_usd. payout_usd is deliberately a plain string here:
// verified callbacks must be persisted even when the payout is missing or
// malformed, so format validation happens in the service where the raw
// value can still be recorded.
export const AYET_NON_FINANCIAL_CALLBACK_TYPES = [
  'installation',
  'optional',
  'iap',
  'iaa',
] as const;

// Strict: the callback URL macros are fixed in the ayeT dashboard, so any
// unexpected parameter means the integration config drifted. Every param is
// already authenticated by the HMAC on the raw query.
export const ayetCallbackSchema = z.strictObject({
  transaction_id: z.string().min(1).max(128),
  external_identifier: z.string().min(3).max(128),
  payout_usd: z.string().max(64).optional(),
  currency_amount: z.string().max(64).optional(),
  is_chargeback: z.enum(['0', '1']).optional(),
  callback_type: z.string().max(64).optional(),
  is_sandbox: z.enum(['0', '1']).optional(),
  adslot_id: z.string().max(64).optional(),
  offer_id: z.string().max(64).optional(),
  offer_name: z.string().max(200).optional(),
  event_name: z.string().max(200).optional(),
});

export type AyetCallbackInput = z.infer<typeof ayetCallbackSchema>;

// offerwall.ad JSON publisher postback. The payload shape is defined by the
// provider's macro set, but it can grow fields, so unknown keys are stripped
// rather than rejected — every field we act on is still type-checked, and the
// HMAC over the raw body authenticates whatever they send.
export const offerwallAdCallbackSchema = z.object({
  transaction_id: z.string().min(1).max(128),
  event_id: z.string().max(128).optional(),
  event: z.string().max(128).optional(),
  status: z.string().max(32).optional(),
  subid: z.string().max(128).optional(),
  visitor_subid: z.string().max(128).optional(),
  conversion_id: z.union([z.number(), z.string()]).optional(),
  offer_id: z.union([z.number(), z.string()]).optional(),
  offer_name: z.string().max(300).optional(),
  click_id: z.union([z.number(), z.string()]).optional(),
  payout: z.union([z.number(), z.string()]).optional(),
  currency: z.string().max(16).optional(),
  reward: z.union([z.number(), z.string()]).optional(),
  reward_name: z.string().max(64).optional(),
  network: z.string().max(64).optional(),
  campaign_id: z.union([z.number(), z.string()]).optional(),
  unix_timestamp: z.union([z.number(), z.string()]).optional(),
  test: z.boolean().optional(),
  password: z.string().max(256).optional(),
});

export type OfferwallAdCallbackInput = z.infer<typeof offerwallAdCallbackSchema>;
