import 'dotenv/config';
import { z } from 'zod';

const preprocessEmptyString = (value: unknown) => {
  if (typeof value === 'string' && value.trim() === '') {
    return undefined;
  }
  return value;
};

const preprocessBoolean = (value: unknown) => {
  if (value === undefined || value === '') {
    return undefined;
  }

  if (typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') {
      return true;
    }
    if (normalized === 'false') {
      return false;
    }
  }

  return value;
};

const isHttpUrl = (value: string): boolean => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
};

const httpUrlSchema = z
  .string()
  .url()
  .refine(isHttpUrl, 'URL must use HTTP or HTTPS');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']),
  PORT: z.string().default('3000'),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  MONGODB_URI: z.preprocess(preprocessEmptyString, z.string().url()),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_ACCESS_EXPIRY: z.string().default('15m'),
  JWT_REFRESH_EXPIRY: z.string().default('7d'),
  ACCESS_TOKEN_COOKIE_NAME: z
    .string()
    .regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/, 'Invalid cookie name')
    .default('eb_access_token'),
  REFRESH_TOKEN_COOKIE_NAME: z
    .string()
    .regex(/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/, 'Invalid cookie name')
    .default('eb_refresh_token'),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  ARCJET_KEY: z.string().optional(),
  ARCJET_ENV: z.enum(['development', 'production']).default('development'),
  AYET_ADSLOT_ID: z.string().optional(),
  AYET_REWARDED_VIDEO_ADSLOT_ID: z.string().optional(),
  AYET_CALLBACK_SECRET: z.string().optional(),
  AYET_CALLBACK_IP_WHITELIST: z.string().optional(),
  // Active offerwall provider. 'ayet' is the long-term provider; switch back
  // once ayeT-Studios approves the account.
  OFFERWALL_PROVIDER: z.enum(['ayet', 'offerwallad']).default('ayet'),
  // Hosted wall URL from the offerwall.ad dashboard, e.g.
  // https://offerwall.ad/wall/<wall-id> — uid is appended per user.
  OFFERWALLAD_WALL_URL: z.preprocess(
    preprocessEmptyString,
    httpUrlSchema.optional()
  ),
  // Shared callback password configured on the offerwall.ad postback. Sent
  // back as the `password` field inside the signed body.
  OFFERWALLAD_CALLBACK_SECRET: z.preprocess(
    preprocessEmptyString,
    z.string().min(1).max(256).optional()
  ),
  // Separate signing key from the postback config ("rotate signing key").
  // Keys the HMAC-SHA256 in X-Offerwall-Ad-Signature over the raw body.
  OFFERWALLAD_SIGNING_SECRET: z.preprocess(
    preprocessEmptyString,
    z.string().min(1).max(256).optional()
  ),
  REWARD_SHARE_BPS: z.coerce.number().int().min(0).max(10000).default(7000),
  CURRENCY_CODE: z.string().default('USD'),
  MIN_WITHDRAWAL_AMOUNT: z.coerce.number().int().min(0).default(1000),
  MAX_WITHDRAWAL_AMOUNT: z.coerce.number().int().min(0).default(100000),
  WITHDRAWAL_HOLD_DAYS: z.coerce.number().int().min(0).default(7),
  AI_PROVIDER: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().optional(),
  FRONTEND_ORIGIN: z
    .string()
    .trim()
    .min(1)
    .refine(
      (value) =>
        value
          .split(',')
          .every((origin) => isHttpUrl(origin.trim().replace(/\/+$/, ''))),
      'FRONTEND_ORIGIN must be comma-separated HTTP(S) origins'
    )
    .default('http://localhost:5173'),
  EMAIL_PROVIDER: z.enum(['smtp', 'brevo']).default('smtp'),
  BREVO_API_KEY: z.preprocess(
    preprocessEmptyString,
    z.string().min(1).optional()
  ),
  EMAIL_LOGO_URL: z.preprocess(
    preprocessEmptyString,
    httpUrlSchema.optional()
  ),
  EMAIL_HOST: z.string().trim().min(1).max(253).default('smtp.gmail.com'),
  EMAIL_PORT: z.coerce.number().int().min(1).max(65535).default(465),
  EMAIL_SECURE: z.preprocess(preprocessBoolean, z.boolean().default(true)),
  EMAIL_USER: z.preprocess(
    preprocessEmptyString,
    z.string().trim().email().optional()
  ),
  EMAIL_PASSWORD: z.preprocess(
    preprocessEmptyString,
    z.string().min(1).optional()
  ),
  EMAIL_FROM: z.string().trim().email(),
  EMAIL_FROM_NAME: z.preprocess(
    preprocessEmptyString,
    z
      .string()
      .trim()
      .min(1)
      .max(80)
      .regex(/^[^<>"\\,\r\n]+$/, 'Invalid from name')
      .optional()
  ),
  EMAIL_APP_NAME: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^<>"\\,\r\n]+$/, 'Invalid app name'),
  CLIENT_URL: httpUrlSchema,
  SENTRY_DSN: z.preprocess(preprocessEmptyString, z.string().url().optional()),
  SENTRY_ENVIRONMENT: z.string().default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  // DNS (comma-separated list of DNS servers for development)
  DNS_SERVERS: z.string().optional(),
}).superRefine((data, ctx) => {
  if (data.NODE_ENV === 'production' && data.MONGODB_URI === 'mongodb://localhost:27017/test-earnbridge') {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'MONGODB_URI must be explicitly provided in production',
      path: ['MONGODB_URI'],
    });
  }

  if (data.EMAIL_PROVIDER === 'brevo' && !data.BREVO_API_KEY) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'BREVO_API_KEY is required when EMAIL_PROVIDER is brevo',
      path: ['BREVO_API_KEY'],
    });
  }

  if (data.EMAIL_PROVIDER === 'smtp') {
    if (!data.EMAIL_USER) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'EMAIL_USER is required when EMAIL_PROVIDER is smtp',
        path: ['EMAIL_USER'],
      });
    }
    if (!data.EMAIL_PASSWORD) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'EMAIL_PASSWORD is required when EMAIL_PROVIDER is smtp',
        path: ['EMAIL_PASSWORD'],
      });
    }
  }

  if (data.ACCESS_TOKEN_COOKIE_NAME === data.REFRESH_TOKEN_COOKIE_NAME) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Access and refresh token cookie names must differ',
      path: ['REFRESH_TOKEN_COOKIE_NAME'],
    });
  }
});

const validateEnv = () => {
  const env = envSchema.safeParse(process.env);

  if (!env.success) {
    console.error('❌ Invalid environment variables:');
    console.error(env.error.issues);
    process.exit(1);
  }

  return env.data;
};

export const env = validateEnv();
