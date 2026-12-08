import { z } from 'zod';
import {
  CATEGORIES,
  CONTROLS,
  ORIENTATIONS,
  RESERVED_SLUGS,
} from './constants.js';

export const SlugSchema = z
  .string()
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$/,
    'Slug must be 3-48 lowercase alphanumeric characters or hyphens, starting and ending with alphanumeric',
  )
  .refine((s) => !RESERVED_SLUGS.has(s), {
    message: 'Slug is reserved by the platform',
  });

export const SemverSchema = z
  .string()
  .regex(/^\d+\.\d+\.\d+$/, 'Version must follow strict semver (e.g. 1.0.0)');

export const LocaleCopySchema = z
  .object({
    title: z.string().trim().min(1).max(60),
    tagline: z.string().trim().min(1).max(140),
    what_is_it: z.string().trim().min(1).max(600),
    how_to_play: z.string().trim().min(1).max(800),
  })
  .strict();

export const I18nSchema = z
  .object({
    en: LocaleCopySchema,
    zh: LocaleCopySchema,
    ja: LocaleCopySchema,
    ko: LocaleCopySchema,
  })
  .strict();

export const GameManifestSchema = z
  .object({
    slug: SlugSchema,
    version: SemverSchema,
    entry: z.literal('index.html'),
    cover: z.literal('cover.webp'),
    offline: z.literal(true),
    orientation: z.enum(ORIENTATIONS),
    controls: z
      .array(z.enum(CONTROLS))
      .min(1)
      .refine((arr) => arr.includes('touch'), {
        message: 'controls must include "touch" for mobile-first compatibility',
      }),
    category: z.enum(CATEGORIES),
    built_with: z.string().trim().min(1).max(60),
    sdk_enabled: z.boolean(),
    i18n: I18nSchema,
  })
  .strict();

export const SwAssetsSchema = z
  .object({
    slug: SlugSchema,
    version: SemverSchema,
    files: z
      .array(
        z
          .object({
            path: z.string().min(1),
            size: z.number().int().nonnegative(),
            sha256: z
              .string()
              .regex(/^[a-f0-9]{64}$/)
              .optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const ReceiptPayloadSchema = z
  .object({
    receipt_id: z.string().min(1),
    game_slug: SlugSchema,
    version: SemverSchema,
    bundle_sha256: z.string().regex(/^[a-f0-9]{64}$/),
    developer: z
      .object({
        developer_id: z.string().min(1),
        github_id: z.number().int().positive().nullable(),
        github_login: z.string().min(1).nullable(),
        email_sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
    revenue_terms: z
      .object({
        version: z.string().min(1),
        developer_share: z.number().min(0).max(1),
        terms_sha256: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
    issued_at: z.string().datetime(),
    platform_pubkey_id: z.string().min(1),
  })
  .strict();

export const ReceiptSchema = ReceiptPayloadSchema.extend({
  platform_signature: z.string().min(1),
}).strict();

export type LocaleCopy = z.infer<typeof LocaleCopySchema>;
export type GameI18n = z.infer<typeof I18nSchema>;
export type GameManifest = z.infer<typeof GameManifestSchema>;
export type SwAssetsManifest = z.infer<typeof SwAssetsSchema>;
export type ReceiptPayload = z.infer<typeof ReceiptPayloadSchema>;
export type Receipt = z.infer<typeof ReceiptSchema>;
