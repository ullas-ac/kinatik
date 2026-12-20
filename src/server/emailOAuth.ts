import crypto from 'node:crypto';
import { KinatikStore } from './db.js';

export type EmailOAuthProvider = 'google' | 'microsoft';

interface PendingOAuthSession {
  provider: EmailOAuthProvider;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
  createdAt: number;
}

export interface MicrosoftDeviceSession {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  message: string;
  expiresIn: number;
  intervalSec: number;
  clientId: string;
}

const CONSUMER_MS_DOMAINS = new Set(['outlook.com', 'hotmail.com', 'live.com', 'msn.com']);

const GOOGLE_SCOPES = ['https://mail.google.com/', 'openid', 'email'].join(' ');
const MICROSOFT_SCOPES = [
  'offline_access',
  'openid',
  'email',
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'https://outlook.office.com/SMTP.Send',
].join(' ');

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

/**
 * Decode an OpenID Connect `id_token` payload (claims only) to extract verified user email.
 */
export function extractEmailFromIdToken(idToken?: string): string | null {
  if (!idToken || !idToken.includes('.')) return null;
  try {
    const parts = idToken.split('.');
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8')) as {
      email?: string;
      preferred_username?: string;
      upn?: string;
    };
    const candidate = (payload.email || payload.preferred_username || payload.upn || '').trim();
    return candidate.includes('@') ? candidate : null;
  } catch {
    return null;
  }
}

/**
 * Resolve correct SMTP/IMAP hosts for an OAuth-authenticated Google or Microsoft mailbox.
 * Consumer Outlook (`@outlook.com`, `@hotmail.com`, `@live.com`) requires `smtp-mail.outlook.com`
 * while Microsoft 365 work/school accounts use `smtp.office365.com`.
 */
export function resolveEmailHostsForOAuth(
  provider: EmailOAuthProvider,
  emailAddress: string
): {
  host: string;
  port: string;
  secure: string;
  imapHost: string;
  imapPort: string;
  imapSecure: string;
} {
  if (provider === 'google') {
    return {
      host: 'smtp.gmail.com',
      port: '587',
      secure: 'false',
      imapHost: 'imap.gmail.com',
      imapPort: '993',
      imapSecure: 'true',
    };
  }
  const domain = emailAddress.split('@')[1]?.trim().toLowerCase() ?? '';
  const isConsumer = CONSUMER_MS_DOMAINS.has(domain);
  return {
    host: isConsumer ? 'smtp-mail.outlook.com' : 'smtp.office365.com',
    port: '587',
    secure: 'false',
    imapHost: 'outlook.office365.com',
    imapPort: '993',
    imapSecure: 'true',
  };
}

/**
 * Translate cryptic SMTP/IMAP 535 provider rejections into actionable human instructions.
 */
export function formatFriendlyEmailAuthError(err: unknown, host?: string): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  const normalizedHost = (host || '').toLowerCase();

  if (lower.includes('5.7.139') || lower.includes('basic authentication is disabled')) {
    return 'Microsoft blocked password sign-in (535 5.7.139: Basic Auth is permanently disabled on Outlook/Hotmail/Microsoft 365). Use "Sign in with Microsoft (OAuth 2.0)" above instead of a password.';
  }
  if (
    lower.includes('5.7.8') ||
    lower.includes('badcredentials') ||
    normalizedHost.includes('gmail.com') && lower.includes('535')
  ) {
    return 'Gmail rejected your password (535 5.7.8). Regular Google passwords cannot be used for SMTP/IMAP — click "Sign in with Google (OAuth 2.0)" or enter a 16-character Google App Password (myaccount.google.com/apppasswords).';
  }
  return raw;
}

/**
 * Resolve configured OAuth2 Client ID & optional Client Secret for Google or Microsoft email login.
 * Priority: per-workspace saved setting -> publisher environment variable.
 */
export function resolveEmailOAuthCredentials(
  store: KinatikStore,
  provider: EmailOAuthProvider
): { clientId: string; clientSecret?: string } {
  const raw = store.getRawAppIntegration('email');
  if (provider === 'google') {
    const clientId = (
      raw?.config.googleClientId ||
      (raw?.config.oauthProvider === 'google' ? raw?.config.oauthClientId : '') ||
      process.env.KINATIK_GOOGLE_OAUTH_CLIENT_ID ||
      process.env.KUROFLOW_GOOGLE_OAUTH_CLIENT_ID ||
      ''
    ).trim();
    const clientSecret = (
      raw?.secrets.googleClientSecret ||
      raw?.secrets.oauthClientSecret ||
      process.env.KINATIK_GOOGLE_OAUTH_CLIENT_SECRET ||
      process.env.KUROFLOW_GOOGLE_OAUTH_CLIENT_SECRET ||
      ''
    ).trim();
    return { clientId, ...(clientSecret ? { clientSecret } : {}) };
  }

  const clientId = (
    raw?.config.microsoftClientId ||
    (raw?.config.oauthProvider === 'microsoft' ? raw?.config.oauthClientId : '') ||
    process.env.KINATIK_MICROSOFT_OAUTH_CLIENT_ID ||
    process.env.KUROFLOW_MICROSOFT_OAUTH_CLIENT_ID ||
    ''
  ).trim();
  const clientSecret = (
    raw?.secrets.microsoftClientSecret ||
    raw?.secrets.oauthClientSecret ||
    process.env.KINATIK_MICROSOFT_OAUTH_CLIENT_SECRET ||
    process.env.KUROFLOW_MICROSOFT_OAUTH_CLIENT_SECRET ||
    ''
  ).trim();
  return { clientId, ...(clientSecret ? { clientSecret } : {}) };
}

/**
 * Manages browser PKCE OAuth 2.0 flows, Microsoft Device Code flows, and transparent
 * access-token refreshing for Gmail and Outlook/Microsoft 365 email connectors.
 */
export class EmailOAuthManager {
  private readonly pending = new Map<string, PendingOAuthSession>();
  private readonly deviceSessions = new Map<string, { codeVerifier?: string; clientId: string; expiresAt: number }>();

  constructor(
    private readonly googleTokenUrl = 'https://oauth2.googleapis.com/token',
    private readonly microsoftTokenUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    private readonly microsoftDeviceUrl = 'https://login.microsoftonline.com/common/oauth2/v2.0/devicecode'
  ) {}

  private purgeExpired(): void {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [k, v] of this.pending.entries()) {
      if (v.createdAt < cutoff) this.pending.delete(k);
    }
    const now = Date.now();
    for (const [k, v] of this.deviceSessions.entries()) {
      if (v.expiresAt < now) this.deviceSessions.delete(k);
    }
  }

  public startBrowserFlow(opts: {
    provider: EmailOAuthProvider;
    clientId: string;
    clientSecret?: string;
    redirectUri: string;
    emailHint?: string;
  }): { state: string; authUrl: string } {
    this.purgeExpired();
    if (!opts.clientId.trim()) {
      const label = opts.provider === 'google' ? 'Google OAuth Client ID' : 'Microsoft Azure App Client ID';
      throw new Error(`${label} is required. Open OAuth App Setup below to configure it once.`);
    }

    const state = base64Url(crypto.randomBytes(24));
    const { codeVerifier, codeChallenge } = createPkcePair();
    this.pending.set(state, {
      provider: opts.provider,
      codeVerifier,
      redirectUri: opts.redirectUri,
      clientId: opts.clientId.trim(),
      clientSecret: opts.clientSecret?.trim() || undefined,
      createdAt: Date.now(),
    });

    const params = new URLSearchParams({
      client_id: opts.clientId.trim(),
      redirect_uri: opts.redirectUri,
      response_type: 'code',
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    if (opts.provider === 'google') {
      params.set('scope', GOOGLE_SCOPES);
      params.set('access_type', 'offline');
      params.set('prompt', 'consent');
      if (opts.emailHint?.includes('@')) params.set('login_hint', opts.emailHint.trim());
      return {
        state,
        authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      };
    }

    params.set('scope', MICROSOFT_SCOPES);
    params.set('prompt', 'select_account');
    if (opts.emailHint?.includes('@')) params.set('login_hint', opts.emailHint.trim());
    return {
      state,
      authUrl: `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${params.toString()}`,
    };
  }

  public async handleCallback(
    store: KinatikStore,
    state: string,
    code: string
  ): Promise<{ provider: EmailOAuthProvider; email: string }> {
    this.purgeExpired();
    const session = this.pending.get(state);
    if (!session) {
      throw new Error('OAuth session expired or invalid. Please click Sign in again.');
    }
    this.pending.delete(state);

    const tokenUrl = session.provider === 'google' ? this.googleTokenUrl : this.microsoftTokenUrl;
    const form = new URLSearchParams({
      client_id: session.clientId,
      grant_type: 'authorization_code',
      code,
      redirect_uri: session.redirectUri,
      code_verifier: session.codeVerifier,
    });
    if (session.clientSecret) {
      form.set('client_secret', session.clientSecret);
    }

    const resp = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      id_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `OAuth token exchange failed (${resp.status})`);
    }

    const email = await this.resolveUserEmail(session.provider, data.access_token, data.id_token, store);
    this.persistOAuthIntegration(store, {
      provider: session.provider,
      email,
      clientId: session.clientId,
      clientSecret: session.clientSecret,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in ?? 3600,
    });

    return { provider: session.provider, email };
  }

  public async startMicrosoftDeviceCode(clientId: string): Promise<MicrosoftDeviceSession> {
    this.purgeExpired();
    const trimmed = clientId.trim();
    if (!trimmed) {
      throw new Error('Microsoft Azure App Client ID is required for Device Code sign-in.');
    }
    const resp = await fetch(this.microsoftDeviceUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: trimmed,
        scope: MICROSOFT_SCOPES,
      }).toString(),
    });
    const data = (await resp.json()) as {
      device_code?: string;
      user_code?: string;
      verification_uri?: string;
      message?: string;
      expires_in?: number;
      interval?: number;
      error_description?: string;
      error?: string;
    };
    if (!resp.ok || !data.device_code || !data.user_code || !data.verification_uri) {
      throw new Error(data.error_description || data.error || `Failed to start Microsoft device code (${resp.status})`);
    }

    this.deviceSessions.set(data.device_code, {
      clientId: trimmed,
      expiresAt: Date.now() + (data.expires_in ?? 900) * 1000,
    });

    return {
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri,
      message: data.message || `Open ${data.verification_uri} and enter code ${data.user_code}.`,
      expiresIn: data.expires_in ?? 900,
      intervalSec: data.interval ?? 5,
      clientId: trimmed,
    };
  }

  public async pollMicrosoftDeviceCode(
    store: KinatikStore,
    deviceCode: string
  ): Promise<{ status: 'pending' | 'connected'; email?: string; error?: string }> {
    const sess = this.deviceSessions.get(deviceCode);
    if (!sess) {
      return { status: 'pending', error: 'Device code expired; start a new sign-in.' };
    }
    const resp = await fetch(this.microsoftTokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: sess.clientId,
        device_code: deviceCode,
      }).toString(),
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      id_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      if (data.error === 'authorization_pending' || data.error === 'slow_down') {
        return { status: 'pending' };
      }
      this.deviceSessions.delete(deviceCode);
      throw new Error(data.error_description || data.error || `Microsoft sign-in failed (${resp.status})`);
    }

    this.deviceSessions.delete(deviceCode);
    const email = await this.resolveUserEmail('microsoft', data.access_token, data.id_token, store);
    this.persistOAuthIntegration(store, {
      provider: 'microsoft',
      email,
      clientId: sess.clientId,
      accessToken: data.access_token,
      refreshToken: data.refresh_token,
      expiresIn: data.expires_in ?? 3600,
    });
    return { status: 'connected', email };
  }

  /**
   * Ensure a fresh OAuth2 access token is available for SMTP/IMAP, silently refreshing
   * via `refresh_token` whenever the cached token is missing or close to expiration.
   */
  public async getValidAccessToken(store: KinatikStore): Promise<{ user: string; accessToken: string }> {
    const raw = store.getRawAppIntegration('email');
    if (!raw || raw.config.authType !== 'oauth2') {
      throw new Error('Email integration is not configured for OAuth 2.0.');
    }

    const user = (raw.config.user || raw.config.imapUser || '').trim();
    const cachedToken = (raw.secrets.accessToken || '').trim();
    const expiresAt = Number(raw.config.tokenExpiresAt || '0');
    if (cachedToken && expiresAt > Date.now() + 90_000 && user) {
      return { user, accessToken: cachedToken };
    }

    const refreshToken = (raw.secrets.refreshToken || '').trim();
    const oauthProvider = (raw.config.oauthProvider === 'google' ? 'google' : 'microsoft') as EmailOAuthProvider;
    const creds = resolveEmailOAuthCredentials(store, oauthProvider);
    if (!refreshToken || !creds.clientId) {
      throw new Error(
        `Email OAuth session expired. Click Sign in with ${oauthProvider === 'google' ? 'Google' : 'Microsoft'} in Connections.`
      );
    }

    const tokenUrl = oauthProvider === 'google' ? this.googleTokenUrl : this.microsoftTokenUrl;
    const form = new URLSearchParams({
      client_id: creds.clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    if (creds.clientSecret) {
      form.set('client_secret', creds.clientSecret);
    }
    if (oauthProvider === 'microsoft') {
      form.set('scope', MICROSOFT_SCOPES);
    }

    const resp = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    const data = (await resp.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      id_token?: string;
      error?: string;
      error_description?: string;
    };
    if (!resp.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || `OAuth token refresh failed (${resp.status})`);
    }

    const resolvedUser = user || (await this.resolveUserEmail(oauthProvider, data.access_token, data.id_token, store));
    const nextExpiry = Date.now() + (data.expires_in ?? 3600) * 1000;
    store.upsertAppIntegration({
      kind: 'email',
      name: raw.name,
      enabled: raw.enabled,
      config: {
        ...raw.config,
        user: resolvedUser,
        tokenExpiresAt: String(nextExpiry),
      },
      secrets: {
        accessToken: data.access_token,
        ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
      },
      status: raw.status,
      lastTestedAt: raw.lastTestedAt,
      lastError: '',
    });

    return { user: resolvedUser, accessToken: data.access_token };
  }

  private async resolveUserEmail(
    provider: EmailOAuthProvider,
    accessToken: string,
    idToken: string | undefined,
    store: KinatikStore
  ): Promise<string> {
    const fromJwt = extractEmailFromIdToken(idToken);
    if (fromJwt) return fromJwt;

    if (provider === 'google') {
      try {
        const resp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (resp.ok) {
          const info = (await resp.json()) as { email?: string };
          if (info.email) return info.email.trim();
        }
      } catch {
        // Fallback to saved user email below.
      }
    }

    const existing = store.getRawAppIntegration('email')?.config.user?.trim();
    if (existing) return existing;
    throw new Error('Could not determine email address from OAuth response; ensure "openid email" scopes are granted.');
  }

  private persistOAuthIntegration(
    store: KinatikStore,
    opts: {
      provider: EmailOAuthProvider;
      email: string;
      clientId: string;
      clientSecret?: string;
      accessToken: string;
      refreshToken?: string;
      expiresIn: number;
    }
  ): void {
    const existing = store.getRawAppIntegration('email');
    const hosts = resolveEmailHostsForOAuth(opts.provider, opts.email);
    const nextExpiry = Date.now() + opts.expiresIn * 1000;

    store.upsertAppIntegration({
      kind: 'email',
      name: existing?.name || 'Email (SMTP / IMAP)',
      enabled: true,
      config: {
        ...(existing?.config ?? {}),
        ...hosts,
        user: opts.email,
        from: opts.email,
        imapUser: opts.email,
        authType: 'oauth2',
        oauthProvider: opts.provider,
        oauthClientId: opts.clientId,
        ...(opts.provider === 'google'
          ? { googleClientId: opts.clientId }
          : { microsoftClientId: opts.clientId }),
        tokenExpiresAt: String(nextExpiry),
        pollIntervalSec: existing?.config.pollIntervalSec || '30',
      },
      secrets: {
        accessToken: opts.accessToken,
        ...(opts.refreshToken ? { refreshToken: opts.refreshToken } : {}),
        ...(opts.clientSecret
          ? opts.provider === 'google'
            ? { googleClientSecret: opts.clientSecret, oauthClientSecret: opts.clientSecret }
            : { microsoftClientSecret: opts.clientSecret, oauthClientSecret: opts.clientSecret }
          : {}),
      },
      status: 'connected',
      lastTestedAt: new Date().toISOString(),
      lastError: '',
    });
  }
}

export const sharedEmailOAuth = new EmailOAuthManager();

/**
 * Resolve nodemailer auth credentials (`OAuth2` bearer token or Basic password) from the saved email integration.
 */
export async function resolveSmtpAuthConfig(
  store: KinatikStore,
  raw: NonNullable<ReturnType<KinatikStore['getRawAppIntegration']>>,
  oauthManager: EmailOAuthManager = sharedEmailOAuth
): Promise<
  | { type: 'OAuth2'; user: string; accessToken: string }
  | { user: string; pass: string }
  | undefined
> {
  if (raw.config.authType === 'oauth2') {
    const { user, accessToken } = await oauthManager.getValidAccessToken(store);
    return { type: 'OAuth2', user, accessToken };
  }
  const user = (raw.config.user || '').trim();
  if (!user) return undefined;
  return { user, pass: raw.secrets.password || '' };
}

/**
 * Resolve ImapFlow auth credentials (`accessToken` for XOAUTH2 or Basic password) from the saved email integration.
 */
export async function resolveImapAuthConfig(
  store: KinatikStore,
  raw: NonNullable<ReturnType<KinatikStore['getRawAppIntegration']>>,
  oauthManager: EmailOAuthManager = sharedEmailOAuth
): Promise<{ user: string; accessToken: string } | { user: string; pass: string } | null> {
  if (raw.config.authType === 'oauth2') {
    const { user, accessToken } = await oauthManager.getValidAccessToken(store);
    return user && accessToken ? { user, accessToken } : null;
  }
  const imapUser = (raw.config.imapUser || raw.config.user || '').trim();
  const imapPass = (raw.secrets.imapPassword || raw.secrets.password || '').trim();
  if (!imapUser || !imapPass) return null;
  return { user: imapUser, pass: imapPass };
}
