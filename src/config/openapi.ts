import { AUTH_COOKIES } from './constants.js';

const errorResponse = {
  description: 'Error',
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
            },
            required: ['code', 'message'],
          },
        },
        required: ['error'],
      },
    },
  },
} as const;

const dataResponse = (data: Record<string, unknown>, description = 'OK') => ({
  description,
  content: {
    'application/json': {
      schema: {
        type: 'object',
        properties: { data },
        required: ['data'],
      },
    },
  },
});

const publicUserSchema = {
  type: 'object',
  properties: {
    id: { type: 'string' },
    publicId: { type: 'string' },
    email: { type: 'string', format: 'email' },
    displayName: { type: 'string' },
    avatarUrl: { type: 'string', format: 'uri' },
    role: { type: 'string', enum: ['user', 'admin'] },
    emailVerified: { type: 'boolean' },
  },
  required: ['id', 'publicId', 'email', 'role', 'emailVerified'],
} as const;

const messageSchema = {
  type: 'object',
  properties: { message: { type: 'string' } },
  required: ['message'],
} as const;

const emailSchema = { type: 'string', format: 'email', maxLength: 320 } as const;
const passwordSchema = { type: 'string', minLength: 8, maxLength: 128 } as const;

const jsonBody = (schema: Record<string, unknown>) => ({
  required: true,
  content: {
    'application/json': {
      schema: { type: 'object', ...schema, additionalProperties: false },
    },
  },
});

const cookieAuth = [{ cookieAuth: [] }];
const refreshCookieAuth = [{ refreshCookieAuth: [] }];

export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'EarnBridge API',
    version: '1.0.0',
    description:
      'EarnBridge backend API. Successful responses use the `{ data }` envelope; errors use `{ error: { code, message } }`. Authentication uses httpOnly cookies set by login/register/google/refresh endpoints.',
  },
  servers: [{ url: '/' }],
  tags: [
    { name: 'health', description: 'Service health checks' },
    { name: 'auth', description: 'Registration, login, sessions, and password flows' },
    { name: 'me', description: 'Authenticated user endpoints' },
    { name: 'offerwall', description: 'Offerwall provider integration' },
    { name: 'callbacks', description: 'Offerwall provider server-to-server callbacks' },
  ],
  components: {
    securitySchemes: {
      cookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: AUTH_COOKIES.accessToken,
      },
      refreshCookieAuth: {
        type: 'apiKey',
        in: 'cookie',
        name: AUTH_COOKIES.refreshToken,
      },
    },
    schemas: {
      PublicUser: publicUserSchema,
      Error: {
        type: 'object',
        properties: {
          error: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              message: { type: 'string' },
            },
            required: ['code', 'message'],
          },
        },
        required: ['error'],
      },
    },
  },
  paths: {
    '/': {
      get: {
        tags: ['health'],
        summary: 'Welcome message',
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { message: { type: 'string' } },
            required: ['message'],
          }),
        },
      },
    },
    '/health': {
      get: {
        tags: ['health'],
        summary: 'Health check',
        responses: {
          200: dataResponse({
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['ok', 'unhealthy'] },
              environment: { type: 'string' },
            },
          }),
          503: dataResponse({
            type: 'object',
            properties: {
              status: { type: 'string', enum: ['unhealthy'] },
              environment: { type: 'string' },
            },
          }),
        },
      },
    },
    '/v1/auth/register': {
      post: {
        tags: ['auth'],
        summary: 'Register a new account',
        description:
          'Creates an unverified account and emails a 6-digit verification OTP. Always returns the same response whether or not the email is already registered.',
        requestBody: jsonBody({
          properties: {
            email: emailSchema,
            password: passwordSchema,
            displayName: { type: 'string', minLength: 1, maxLength: 80 },
          },
          required: ['email', 'password'],
        }),
        responses: {
          201: dataResponse(messageSchema, 'Verification OTP sent'),
          403: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/auth/verify-otp': {
      post: {
        tags: ['auth'],
        summary: 'Verify registration email OTP',
        description:
          'Verifies the emailed OTP and marks the email as verified. Does not sign the user in; call login afterwards.',
        requestBody: jsonBody({
          properties: {
            email: emailSchema,
            otp: { type: 'string', pattern: '^\\d{6}$' },
          },
          required: ['email', 'otp'],
        }),
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { user: { $ref: '#/components/schemas/PublicUser' } },
          }),
          400: errorResponse,
          403: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/auth/login': {
      post: {
        tags: ['auth'],
        summary: 'Log in with email and password',
        description:
          'Requires a verified email. Sets the access and refresh token httpOnly cookies.',
        requestBody: jsonBody({
          properties: {
            email: emailSchema,
            password: { type: 'string', minLength: 1, maxLength: 128 },
          },
          required: ['email', 'password'],
        }),
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { user: { $ref: '#/components/schemas/PublicUser' } },
          }),
          401: errorResponse,
          403: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/auth/google': {
      post: {
        tags: ['auth'],
        summary: 'Log in or register with Google',
        description:
          'Verifies a Google ID token server-side and sets the standard auth cookies. Does not link to an existing password account by email.',
        requestBody: jsonBody({
          properties: {
            idToken: { type: 'string', minLength: 1, maxLength: 8192 },
          },
          required: ['idToken'],
        }),
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { user: { $ref: '#/components/schemas/PublicUser' } },
          }),
          401: errorResponse,
          403: errorResponse,
          409: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/auth/refresh': {
      post: {
        tags: ['auth'],
        summary: 'Rotate the refresh token',
        description:
          'Reads the refresh token cookie, rotates it, and sets new auth cookies. Reusing a rotated token revokes the whole token family.',
        security: refreshCookieAuth,
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { user: { $ref: '#/components/schemas/PublicUser' } },
          }),
          401: errorResponse,
          403: errorResponse,
          429: errorResponse,
        },
      },
    },
    '/v1/auth/logout': {
      post: {
        tags: ['auth'],
        summary: 'Log out',
        description:
          'Revokes the refresh token if its cookie is present (optional) and always clears both auth cookies.',
        responses: {
          200: dataResponse(messageSchema),
        },
      },
    },
    '/v1/auth/forgot-password': {
      post: {
        tags: ['auth'],
        summary: 'Request a password reset email',
        description:
          'Always returns the same response. If the account exists and is verified, a reset link is emailed.',
        requestBody: jsonBody({
          properties: { email: emailSchema },
          required: ['email'],
        }),
        responses: {
          200: dataResponse(messageSchema),
          403: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/auth/verify-reset-token': {
      post: {
        tags: ['auth'],
        summary: 'Check a password reset token',
        description: 'Validates that the token exists and has not expired. Does not consume it.',
        requestBody: jsonBody({
          properties: {
            token: {
              type: 'string',
              minLength: 32,
              maxLength: 128,
              pattern: '^[A-Za-z0-9_-]+$',
            },
          },
          required: ['token'],
        }),
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { valid: { type: 'boolean' } },
          }),
          400: errorResponse,
          403: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/auth/reset-password': {
      post: {
        tags: ['auth'],
        summary: 'Reset password with a token',
        description:
          'Consumes the reset token, sets the new password, and revokes all existing sessions.',
        requestBody: jsonBody({
          properties: {
            token: {
              type: 'string',
              minLength: 32,
              maxLength: 128,
              pattern: '^[A-Za-z0-9_-]+$',
            },
            newPassword: passwordSchema,
          },
          required: ['token', 'newPassword'],
        }),
        responses: {
          200: dataResponse(messageSchema),
          400: errorResponse,
          403: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/me': {
      get: {
        tags: ['me'],
        summary: 'Get the current user',
        security: cookieAuth,
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { user: { $ref: '#/components/schemas/PublicUser' } },
          }),
          401: errorResponse,
        },
      },
      patch: {
        tags: ['me'],
        summary: 'Update profile',
        description:
          'Update display name and/or email. Changing the email resets email verification and sends a new OTP to the new address; the user must verify it via /v1/auth/verify-otp.',
        security: cookieAuth,
        requestBody: jsonBody({
          properties: {
            email: { type: 'string', format: 'email' },
            displayName: { type: 'string', minLength: 1, maxLength: 80 },
          },
        }),
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { user: { $ref: '#/components/schemas/PublicUser' } },
          }),
          400: errorResponse,
          401: errorResponse,
          409: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
      delete: {
        tags: ['me'],
        summary: 'Delete the current user account',
        description:
          'Soft-deletes the account, revokes all sessions, clears auth cookies, and removes stored credentials and reset/verification secrets. Ledger, callback, and withdrawal records are retained.',
        security: cookieAuth,
        responses: {
          200: dataResponse(messageSchema),
          401: errorResponse,
          404: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/me/password': {
      post: {
        tags: ['me'],
        summary: 'Change password',
        description:
          'Requires the current password. Revokes all existing sessions and clears auth cookies on success.',
        security: cookieAuth,
        requestBody: jsonBody({
          properties: {
            oldPassword: passwordSchema,
            newPassword: passwordSchema,
          },
          required: ['oldPassword', 'newPassword'],
        }),
        responses: {
          200: dataResponse(messageSchema),
          400: errorResponse,
          401: errorResponse,
          403: errorResponse,
          422: errorResponse,
          429: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/offerwall/link': {
      get: {
        tags: ['offerwall'],
        summary: 'Get the offerwall URL',
        description:
          'Returns the offerwall URL for the signed-in user from the configured provider (OFFERWALL_PROVIDER). The user identifier is the user\'s opaque public ID, which the provider returns in callbacks.',
        security: cookieAuth,
        responses: {
          200: dataResponse({
            type: 'object',
            properties: { url: { type: 'string', format: 'uri' } },
            required: ['url'],
          }),
          401: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/callbacks/ayet': {
      get: {
        tags: ['callbacks'],
        summary: 'ayeT server-to-server callback',
        description:
          'Public endpoint called by ayeT servers for offerwall and rewarded video rewards. Protected by the X-Ayetstudios-Security-Hash HMAC signature and an optional IP allowlist; excluded from bot protection. Always returns 200 for verified callbacks, including duplicates and unprocessable ones, so ayeT does not retry. Configure the callback URL in the ayeT dashboard under Placements / Apps.',
        parameters: [
          {
            name: 'transaction_id',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            description: 'Unique transaction ID; reversals carry an r- prefix.',
          },
          {
            name: 'external_identifier',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            description: 'The user public ID passed in the offerwall link.',
          },
          {
            name: 'payout_usd',
            in: 'query',
            required: true,
            schema: { type: 'string' },
            description: 'Network payout in USD; negative for chargebacks.',
          },
          {
            name: 'is_chargeback',
            in: 'query',
            schema: { type: 'string', enum: ['0', '1'] },
          },
          {
            name: 'callback_type',
            in: 'query',
            schema: { type: 'string' },
            description: 'conversion, chargeback, or an optional event type.',
          },
          {
            name: 'is_sandbox',
            in: 'query',
            schema: { type: 'string', enum: ['0', '1'] },
            description: '1 for sandbox test callbacks; never credits a reward.',
          },
          {
            name: 'adslot_id',
            in: 'query',
            schema: { type: 'string' },
            description: 'Distinguishes offerwall and rewarded video adslots.',
          },
        ],
        responses: {
          200: dataResponse({
            type: 'object',
            properties: {
              status: {
                type: 'string',
                enum: [
                  'processed',
                  'reversal_processed',
                  'duplicate',
                  'unknown_user',
                  'ignored',
                  'malformed',
                  'error',
                ],
              },
            },
            required: ['status'],
          }),
          403: errorResponse,
          503: errorResponse,
        },
      },
    },
    '/v1/callbacks/offerwall-ad': {
      post: {
        tags: ['callbacks'],
        summary: 'offerwall.ad publisher postback',
        description:
          'Public endpoint called by offerwall.ad servers (JSON webhook) for conversion lifecycle events: approved, held, released, reversed, rejected. Protected by the X-Offerwall-Ad-Signature HMAC-SHA256 signature over the raw request body plus the shared callback password field; excluded from bot protection. HTTP 200 acknowledges an accepted callback — processed, duplicate, unknown user, ignored, or malformed — so offerwall.ad does not retry it. Transient failures such as a database outage return a non-200 (500) so the provider retries; idempotency makes retries safe. Configure the postback URL in the offerwall.ad dashboard under Publisher Postbacks.',
        parameters: [
          {
            name: 'X-Offerwall-Ad-Signature',
            in: 'header',
            required: true,
            schema: { type: 'string' },
            description:
              'HMAC-SHA256 of the exact raw request body keyed with the shared callback secret, formatted as sha256=<hex>.',
          },
        ],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['transaction_id', 'password'],
                properties: {
                  transaction_id: {
                    type: 'string',
                    description: 'Unique conversion transaction ID.',
                  },
                  event_id: { type: 'string' },
                  event: {
                    type: 'string',
                    description:
                      'Lifecycle event name, e.g. conversion.approved, conversion.reversed.',
                  },
                  status: {
                    type: 'string',
                    description: 'approved, held, reversed, or rejected.',
                  },
                  subid: {
                    type: 'string',
                    description: 'The user public ID passed as uid in the offerwall link.',
                  },
                  visitor_subid: { type: 'string' },
                  conversion_id: {},
                  offer_id: {},
                  offer_name: { type: 'string' },
                  click_id: {},
                  payout: {
                    description: 'Publisher payout amount in the payout currency.',
                  },
                  currency: { type: 'string' },
                  test: {
                    type: 'boolean',
                    description: 'True for dashboard tester events; never credits.',
                  },
                  password: {
                    type: 'string',
                    maxLength: 256,
                    description:
                      'Shared callback password configured on the postback (distinct from the HMAC signing key).',
                  },
                },
                additionalProperties: false,
              },
            },
          },
        },
        responses: {
          200: dataResponse({
            type: 'object',
            properties: {
              status: {
                type: 'string',
                enum: [
                  'processed',
                  'reversal_processed',
                  'duplicate',
                  'unknown_user',
                  'ignored',
                  'malformed',
                  'error',
                ],
              },
            },
            required: ['status'],
          }),
          400: errorResponse,
          403: errorResponse,
          503: errorResponse,
        },
      },
    },
  },
};
