/**
 * Request bodies the HTTP layer checks itself (the services check their own).
 * Kept apart from app.ts so the OpenAPI document can describe them too.
 */
import { z } from 'zod';
import { MODERATION_STATUSES, REPORT_REASONS, type ModerationStatus, type ReportReason } from '../../core/types';
import { MAX_CARD_TEXT } from '../services/decks';

export const credentialsSchema = z.object({
  username: z.string().max(64).describe('3 to 24 letters, digits or _; stored in lower case.'),
  password: z.string().max(200).describe('At least 8 characters.'),
  displayName: z.string().max(60).optional().describe('Name shown to students (sign-up only).'),
});

export const reportSchema = z.object({
  targetType: z.enum(['deck', 'card']),
  targetId: z.string(),
  reason: z.enum(REPORT_REASONS as [ReportReason, ...ReportReason[]]),
  note: z.string().max(500).optional(),
});

export const statusSchema = z.object({
  targetType: z.enum(['deck', 'card']),
  targetId: z.string(),
  status: z.enum(MODERATION_STATUSES as [ModerationStatus, ...ModerationStatus[]]),
});

export const cardTextSchema = z.object({
  text: z.string().max(MAX_CARD_TEXT).describe('One card per line: term | meaning | reading | example | example translation | meaning 2 | writing prompt'),
});

export const cardMediaSchema = z.object({ mediaId: z.string().nullable().describe('A media id from POST /api/media, or null to remove the file.') });

export const passwordChangeSchema = z.object({
  currentPassword: z.string().max(200),
  newPassword: z.string().max(200).describe('At least 8 characters; common passwords and ones built from the username, the name or the site are refused.'),
});

export const renameSchema = z.object({ displayName: z.string().max(200).describe('1 to 60 characters, shown on decks and the creator page header.') });

export const resetLinkSchema = z.object({ username: z.string().max(64).describe('The account that forgot its password.') });

export const resetCheckSchema = z.object({ token: z.string().max(200).describe('The secret after # in the reset link.') });

export const resetPasswordSchema = resetCheckSchema.extend({
  password: z.string().max(200).describe('The new password: the same rules as at sign-up.'),
});
