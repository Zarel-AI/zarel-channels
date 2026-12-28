// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * An approver's actions on a notice: the two decisions a notice offers on its request, each as an opaque token
 * the person's press carries back. The token is random and names nothing: the runtime keeps only its digest, minted when
 * the channels edge claims the message, so a token is good for the one message that carried it. An adapter renders each
 * action in its provider's form (Telegram's inline keyboard) with the token as the data its press returns.
 */
import { z } from 'zod';

/** What an approver's action decides: the request approved, or rejected. */
export const ApprovalVerdictSchema = z.enum(['approved', 'rejected']);
export type ApprovalVerdict = z.infer<typeof ApprovalVerdictSchema>;

/** How many random bytes an action token holds: 128 bits, which no press can guess. */
export const APPROVAL_ACTION_TOKEN_BYTES = 16;

/** An action token as it travels: its bytes in base64url, 22 characters, which fit any provider's button data. */
export const ApprovalActionTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{22}$/, 'an approval action token is 22 base64url characters');

/** One action a notice offers: the decision, its words in the reader's language, and the token its press returns. */
export const ApprovalNoticeActionSchema = z.object({
    verdict: ApprovalVerdictSchema,
    label: z.string().min(1),
    data: ApprovalActionTokenSchema,
}).strict();
export type ApprovalNoticeAction = z.infer<typeof ApprovalNoticeActionSchema>;
