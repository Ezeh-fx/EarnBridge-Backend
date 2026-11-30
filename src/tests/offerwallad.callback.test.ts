import { createHmac } from 'node:crypto';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../app.js';
import { AUTH_COOKIES } from '../config/constants.js';
import { env } from '../config/env.js';
import { CallbackEvent } from '../models/callbackEvent.model.js';
import { LedgerEntry } from '../models/ledgerEntry.model.js';
import { RefreshToken } from '../models/refreshToken.model.js';
import { User } from '../models/user.model.js';
import { Wallet } from '../models/wallet.model.js';

const mocks = vi.hoisted(() => ({
  sendVerificationOTPEmail: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  verifyGoogleIdToken: vi.fn(),
}));

vi.mock('../services/email.service', () => ({
  sendVerificationOTPEmail: mocks.sendVerificationOTPEmail,
  sendPasswordResetEmail: mocks.sendPasswordResetEmail,
}));

vi.mock('../lib/google', () => ({
  verifyGoogleIdToken: mocks.verifyGoogleIdToken,
}));

let replSet: MongoMemoryReplSet;
let sentOtp: string | undefined;

const PASSWORD = env.OFFERWALLAD_CALLBACK_SECRET as string;
const SIGNING_SECRET = env.OFFERWALLAD_SIGNING_SECRET as string;

const signBody = (body: string, secret: string = SIGNING_SECRET): string =>
  `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;

const postEvent = (
  payload: Record<string, unknown>,
  options: {
    signature?: string | null;
    rawBody?: string;
    signBody?: string;
  } = {}
) => {
  const rawBody = options.rawBody ?? JSON.stringify(payload);
  const req = request(app)
    .post('/v1/callbacks/offerwall-ad')
    .set('Content-Type', 'application/json');
  const signature =
    options.signature === undefined
      ? signBody(options.signBody ?? rawBody)
      : options.signature;
  if (signature !== null) {
    req.set('X-Offerwall-Ad-Signature', signature);
  }
  // Send the exact string so req.rawBody matches what was signed.
  return req.send(rawBody);
};

const eventPayload = (
  subid: string,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> => ({
  transaction_id: 'oad-tx-1',
  event_id: 'evt-1',
  event: 'conversion.approved',
  status: 'approved',
  subid,
  visitor_subid: subid,
  conversion_id: 987654,
  offer_id: 12345,
  offer_name: 'Test Offer',
  click_id: 456789,
  payout: 1.25,
  currency: 'USD',
  reward: 1.25,
  reward_name: 'USD',
  network: 'adscend',
  unix_timestamp: 1796035169,
  test: false,
  password: PASSWORD,
  ...overrides,
});

const CREDIT_125 = 875_000; // 1.25 USD * 1_000_000 * 7000 bps / 10000

const createVerifiedUser = async (email: string) => {
  await request(app)
    .post('/v1/auth/register')
    .send({ email, password: 'password123' })
    .expect(201);

  await request(app)
    .post('/v1/auth/verify-otp')
    .send({ email, otp: sentOtp })
    .expect(200);

  const user = await User.findOne({ email });
  return user!;
};

const cookieValue = (
  res: request.Response,
  name: string
): string | undefined => {
  const cookies = res.headers['set-cookie'];
  if (!cookies) {
    return undefined;
  }
  const header = Array.isArray(cookies) ? cookies : [cookies];
  const match = header.find((cookie) => cookie.startsWith(`${name}=`));
  return match?.split(';')[0];
};

describe('offerwall.ad callback routes', { timeout: 30000 }, () => {
  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replSet.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    sentOtp = undefined;
    await Promise.all([
      User.deleteMany({}),
      RefreshToken.deleteMany({}),
      CallbackEvent.deleteMany({}),
      LedgerEntry.collection.deleteMany({}),
      Wallet.deleteMany({}),
    ]);

    mocks.sendVerificationOTPEmail.mockImplementation(
      async (_email: string, otp: string) => {
        sentOtp = otp;
        return { messageId: 'test-message-id' };
      }
    );
  });

  it('rejects a postback with a missing or invalid signature', async () => {
    const payload = eventPayload('someone');

    await postEvent(payload, { signature: null }).expect(403)
      .expect((res) => {
        expect(res.body.error.code).toBe('INVALID_SIGNATURE');
      });

    await postEvent(payload, {
      signature: signBody(JSON.stringify(payload), 'wrong-secret'),
    }).expect(403);

    // A body that does not match the signed bytes must fail: sign the
    // original payload but send a tampered one.
    await postEvent(payload, {
      signBody: JSON.stringify(payload),
      rawBody: JSON.stringify({ ...payload, payout: 999 }),
    }).expect(403);
  });

  it('rejects a valid signature with the wrong callback password', async () => {
    const payload = eventPayload('someone', { password: 'wrong-password' });
    await postEvent(payload).expect(403);
  });

  it('credits the user share of an approved conversion', async () => {
    const user = await createVerifiedUser('oad-reward@example.com');

    const res = await postEvent(eventPayload(user.publicId)).expect(200);
    expect(res.body.data.status).toBe('processed');

    const entry = await LedgerEntry.findOne({});
    expect(entry?.type).toBe('reward');
    expect(entry?.amountMicroUsd).toBe(CREDIT_125);
    expect(entry?.networkPayoutMicroUsd).toBe(1_250_000);
    expect(entry?.externalTransactionId).toBe('offerwallad:oad-tx-1');
    expect(entry?.user.toString()).toBe(user._id.toString());

    const wallet = await Wallet.findOne({ user: user._id });
    expect(wallet?.availableMicroUsd).toBe(CREDIT_125);

    const event = await CallbackEvent.findOne({});
    expect(event?.provider).toBe('offerwallad');
    expect(event?.status).toBe('processed');
    // The shared callback password must never be persisted.
    expect(event?.rawQuery).not.toContain(PASSWORD);
    expect(event?.rawQuery).toContain('oad-tx-1');
  });

  it('never credits the same conversion twice across lifecycle events', async () => {
    const user = await createVerifiedUser('oad-dup@example.com');

    await postEvent(eventPayload(user.publicId)).expect(200);

    // A released/approved duplicate for the same transaction must not
    // credit again even though it is a distinct postback event.
    const res = await postEvent(
      eventPayload(user.publicId, {
        event: 'conversion.released',
        event_id: 'evt-2',
      })
    ).expect(200);
    expect(res.body.data.status).toBe('duplicate');

    // An identical resend of the approved event dedupes on the event key.
    const resend = await postEvent(eventPayload(user.publicId)).expect(200);
    expect(resend.body.data.status).toBe('duplicate');

    expect(await LedgerEntry.countDocuments({ type: 'reward' })).toBe(1);
    const wallet = await Wallet.findOne({ user: user._id });
    expect(wallet?.availableMicroUsd).toBe(CREDIT_125);
  });

  it('records but does not credit held and rejected events', async () => {
    const user = await createVerifiedUser('oad-held@example.com');

    const held = await postEvent(
      eventPayload(user.publicId, {
        event: 'conversion.held',
        status: 'held',
      })
    ).expect(200);
    expect(held.body.data.status).toBe('ignored');

    const rejected = await postEvent(
      eventPayload(user.publicId, {
        transaction_id: 'oad-tx-2',
        event: 'conversion.rejected',
        status: 'rejected',
      })
    ).expect(200);
    expect(rejected.body.data.status).toBe('ignored');

    expect(await LedgerEntry.countDocuments({})).toBe(0);
    expect(await CallbackEvent.countDocuments({})).toBe(2);
  });

  it('does not credit dashboard tester events', async () => {
    const user = await createVerifiedUser('oad-test@example.com');

    const res = await postEvent(
      eventPayload(user.publicId, { test: true, event_id: 'test-preview' })
    ).expect(200);
    expect(res.body.data.status).toBe('ignored');

    expect(await LedgerEntry.countDocuments({})).toBe(0);
  });

  it('records postbacks for unknown users without crediting', async () => {
    const res = await postEvent(eventPayload('nonexistent-uid')).expect(200);
    expect(res.body.data.status).toBe('unknown_user');

    expect(await LedgerEntry.countDocuments({})).toBe(0);
    const event = await CallbackEvent.findOne({});
    expect(event?.status).toBe('unknown_user');
  });

  it('records a reversed event as a ledger reversal', async () => {
    const user = await createVerifiedUser('oad-reverse@example.com');
    await postEvent(eventPayload(user.publicId)).expect(200);

    const res = await postEvent(
      eventPayload(user.publicId, {
        event: 'conversion.reversed',
        status: 'reversed',
        payout: -1.25,
        event_id: 'evt-rev',
      })
    ).expect(200);
    expect(res.body.data.status).toBe('reversal_processed');

    const reward = await LedgerEntry.findOne({ type: 'reward' });
    const reversal = await LedgerEntry.findOne({ type: 'reversal' });
    expect(reversal?.amountMicroUsd).toBe(-CREDIT_125);
    expect(reversal?.relatedEntryId?.toString()).toBe(reward!._id.toString());

    const wallet = await Wallet.findOne({ user: user._id });
    expect(wallet?.availableMicroUsd).toBe(0);
  });

  it('applies a reversal that arrived before its reward', async () => {
    const user = await createVerifiedUser('oad-earlyrev@example.com');

    const early = await postEvent(
      eventPayload(user.publicId, {
        transaction_id: 'oad-tx-early',
        event: 'conversion.reversed',
        status: 'reversed',
        payout: -1.25,
      })
    ).expect(200);
    expect(early.body.data.status).toBe('error');

    const pending = await CallbackEvent.findOne({});
    expect(pending?.status).toBe('error');
    expect(pending?.error).toBe('ORIGINAL_NOT_FOUND');

    const reward = await postEvent(
      eventPayload(user.publicId, { transaction_id: 'oad-tx-early' })
    ).expect(200);
    expect(reward.body.data.status).toBe('processed');

    const wallet = await Wallet.findOne({ user: user._id });
    expect(wallet?.availableMicroUsd).toBe(0);

    const reversalEntry = await LedgerEntry.findOne({ type: 'reversal' });
    expect(reversalEntry?.amountMicroUsd).toBe(-CREDIT_125);

    const reconciled = await CallbackEvent.findOne({
      transactionId: 'oad-tx-early:conversion.reversed',
    });
    expect(reconciled?.status).toBe('processed');
    expect(reconciled?.ledgerEntryId?.toString()).toBe(
      reversalEntry!._id.toString()
    );

    // A resent reversal must not debit a second time.
    const resend = await postEvent(
      eventPayload(user.publicId, {
        transaction_id: 'oad-tx-early',
        event: 'conversion.reversed',
        status: 'reversed',
        payout: -1.25,
      })
    ).expect(200);
    expect(resend.body.data.status).toBe('duplicate');
    const walletAfter = await Wallet.findOne({ user: user._id });
    expect(walletAfter?.availableMicroUsd).toBe(0);
    expect(await LedgerEntry.countDocuments({ type: 'reversal' })).toBe(1);
  });

  it('acknowledges malformed verified callbacks without crediting', async () => {
    const res = await postEvent({ hello: 'world', password: PASSWORD }).expect(
      200
    );
    expect(res.body.data.status).toBe('malformed');
    expect(await CallbackEvent.countDocuments({})).toBe(0);
  });

  it('returns the offerwall.ad wall URL when the provider is offerwallad', async () => {
    const previous = env.OFFERWALL_PROVIDER;
    env.OFFERWALL_PROVIDER = 'offerwallad';
    try {
      await request(app)
        .post('/v1/auth/register')
        .send({
          email: 'oad-link@example.com',
          password: 'password123',
        })
        .expect(201);
      await request(app)
        .post('/v1/auth/verify-otp')
        .send({ email: 'oad-link@example.com', otp: sentOtp })
        .expect(200);
      const loginRes = await request(app)
        .post('/v1/auth/login')
        .send({ email: 'oad-link@example.com', password: 'password123' })
        .expect(200);
      const accessCookie = cookieValue(loginRes, AUTH_COOKIES.accessToken);
      const user = await User.findOne({ email: 'oad-link@example.com' });

      const res = await request(app)
        .get('/v1/offerwall/link')
        .set('Cookie', accessCookie as string)
        .expect(200);

      const url = new URL(res.body.data.url);
      expect(url.origin + url.pathname).toBe(
        'https://offerwall.ad/wall/test-wall-id'
      );
      expect(url.searchParams.get('uid')).toBe(user!.publicId);
    } finally {
      env.OFFERWALL_PROVIDER = previous;
    }
  });
});
