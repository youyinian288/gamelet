export interface ApiEnv {
  DB: D1Database;
  GAMES_BUCKET: R2Bucket;
  MAIN_ORIGIN?: string;
  SANDBOX_DOMAIN?: string;
  SANDBOX_SUBDOMAIN_PREFIX?: string;
  TERMS_VERSION?: string;
  DEVELOPER_SHARE?: string;
  PLATFORM_PUBKEY_ID?: string;
  PLATFORM_ED25519_PRIVATE_KEY: string;
  PLATFORM_ED25519_PUBLIC_KEY: string;
  INTERNAL_WEBHOOK_SECRET: string;
  ADMIN_SECRET: string;
  PREVIEW_HMAC_SECRET: string;
  RESEND_API_KEY?: string;
  RESEND_FROM?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_TOKEN?: string;
  GITHUB_REPO?: string;
  R2_ACCOUNT_ID?: string;
  R2_BUCKET_NAME?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  PAGES_DEPLOY_HOOK_URL?: string;
  API_BASE_URL?: string;
  INLINE_VALIDATE?: string;
}

export interface DeveloperRow {
  id: string;
  github_id: number | null;
  github_login: string | null;
  email: string;
  email_sha256: string;
  created_at: string;
}
