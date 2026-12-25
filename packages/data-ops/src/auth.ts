import { betterAuth } from 'better-auth'
import type { BetterAuthOptions } from 'better-auth'
import { dash } from '@better-auth/infra'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import * as schema from './auth-schema'
import { getDb } from './db/database'

export interface AuthRuntimeConfig {
  secret: string
  baseURL: string
  googleClientId: string
  googleClientSecret: string
  dashboardApiKey?: string
}

type SecretBinding = string | { get(): Promise<string> }

export interface AuthEnvShape {
  BETTER_AUTH_SECRET: SecretBinding
  BETTER_AUTH_API_KEY?: SecretBinding
  BETTER_AUTH_URL?: string
  GOOGLE_CLIENT_ID: SecretBinding
  GOOGLE_CLIENT_SECRET: SecretBinding
}

const LOCAL_ORIGINS = ['http://localhost:4321', 'http://127.0.0.1:4321']
export const AUTH_ERROR_PATH = '/auth/error/'

function normalizeBaseURL(baseURL: string) {
  return baseURL.endsWith('/') ? baseURL.slice(0, -1) : baseURL
}

// Signup charts count existing users by createdAt. Keep Dash's signed read
// endpoints without enabling user administration or per-user event exports.
function signupDashboard(apiKey: string) {
  const { id, version, endpoints } = dash({ apiKey })
  return {
    id,
    version,
    endpoints: {
      getDashValidate: endpoints.getDashValidate,
      getDashConfig: endpoints.getDashConfig,
      dashGetUserStats: endpoints.dashGetUserStats,
      dashGetUserGraphData: endpoints.dashGetUserGraphData,
      dashGetUserRetentionData: endpoints.dashGetUserRetentionData,
    },
  }
}

export function createBetterAuth(
  database: NonNullable<BetterAuthOptions['database']>,
  config: AuthRuntimeConfig,
) {
  const baseURL = normalizeBaseURL(config.baseURL)
  const trustedOrigins = LOCAL_ORIGINS.includes(baseURL) ? LOCAL_ORIGINS : [baseURL]
  const useSecureCookies = baseURL.startsWith('https://')

  return betterAuth({
    database,
    secret: config.secret,
    appName: 'Sardrobe',
    baseURL,
    basePath: '/api/auth',
    onAPIError: { errorURL: AUTH_ERROR_PATH },
    plugins: config.dashboardApiKey ? [signupDashboard(config.dashboardApiKey)] : [],
    trustedOrigins,
    emailAndPassword: {
      enabled: false,
    },
    socialProviders: {
      google: {
        clientId: config.googleClientId,
        clientSecret: config.googleClientSecret,
      },
    },
    // The existing account schema scopes Google identities by issuer. Declare
    // this field so Better Auth validates it and supplies it on new accounts.
    account: {
      additionalFields: {
        issuer: {
          type: 'string',
          required: true,
          input: false,
          defaultValue: 'https://accounts.google.com',
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    advanced: {
      database: { joins: true },
      useSecureCookies,
      ipAddress: {
        ipAddressHeaders: ['cf-connecting-ip'],
      },
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: useSecureCookies,
      },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 60,
      customRules: {
        '/sign-in/social': { window: 60, max: 10 },
        '/callback/*': { window: 60, max: 10 },
        '/get-session': { window: 60, max: 120 },
      },
    },
  })
}

async function resolveSecretValue(secret: SecretBinding) {
  return typeof secret === 'string' ? secret : secret.get()
}

export async function getAuthConfigFromEnv(env: AuthEnvShape): Promise<AuthRuntimeConfig> {
  const [secret, googleClientId, googleClientSecret] = await Promise.all([
    resolveSecretValue(env.BETTER_AUTH_SECRET),
    resolveSecretValue(env.GOOGLE_CLIENT_ID),
    resolveSecretValue(env.GOOGLE_CLIENT_SECRET),
  ])

  return {
    secret,
    baseURL: env.BETTER_AUTH_URL ?? 'http://localhost:4321',
    googleClientId,
    googleClientSecret,
  }
}

export async function getAuth(
  env: AuthEnvShape,
  overrides?: { baseURL?: string; dashboard?: boolean },
) {
  const config = await getAuthConfigFromEnv(env)
  // A missing or unavailable dashboard secret must never block sign-in.
  if (overrides?.dashboard && env.BETTER_AUTH_API_KEY) {
    config.dashboardApiKey = (await resolveSecretValue(env.BETTER_AUTH_API_KEY)).trim()
  }

  return createBetterAuth(
    drizzleAdapter(getDb(), {
      provider: 'sqlite',
      schema,
    }),
    {
      ...config,
      baseURL: overrides?.baseURL ?? config.baseURL,
    },
  )
}
