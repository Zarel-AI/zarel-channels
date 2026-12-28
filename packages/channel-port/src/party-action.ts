// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * What the action door (`POST /runtime/channels/actions`) refuses a channel party's structured action with, when the
 * refusal is the runtime's final answer to it: its `code` is one of these, and its `message` is the sentence the
 * channels edge says back to the person, in their language. Any other refusal (a key whose write is still running, a
 * runtime that is down) is no answer: the edge lets it fail, and the provider delivers the action again.
 */
/**
 * Why a press of an approver's notice whose token matched a live notice decided nothing (channels §6). The party it was
 * sent to is known, so each of these is chained on the `channels` log as a `channel.action`: a person tried, and why it
 * did not count. A token that matches no live notice is `action_invalid`, which names no one and is never chained.
 */
export const CHAINED_PRESS_REFUSALS = [
    'not_linked', 'not_authorized', 'self_approval', 'already_approved', 'not_pending', 'expired', 'superseded', 'not_declared',
    // Refused inside the decision's own transaction, which rolled back: a check or limit of the record refused the decided
    // status, the record it would move is gone, or what the decision was judged against changed before it committed.
    'refused_by_check', 'record_gone', 'world_changed',
] as const;
export type ChainedPressRefusal = (typeof CHAINED_PRESS_REFUSALS)[number];

export const CHANNEL_ACTION_REFUSALS = [
    // A link code (channels §7).
    'link_code_invalid', 'party_already_linked',
    // A press of an approver's notice (channels §6).
    'action_invalid', ...CHAINED_PRESS_REFUSALS,
] as const;
export type ChannelActionRefusal = (typeof CHANNEL_ACTION_REFUSALS)[number];

const REFUSALS: ReadonlySet<string> = new Set(CHANNEL_ACTION_REFUSALS);

/** Whether a refusal's code is the runtime's final answer to a party's action. */
export function isChannelActionRefusal(code: string): code is ChannelActionRefusal {
    return REFUSALS.has(code);
}
