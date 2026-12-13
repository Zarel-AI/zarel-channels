// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
/**
 * Address namespaces — first-class, IMMUTABLE registry objects (ADR-0133 §B.2,
 * second review): `(namespace id, canonical address form, canonicalization
 * test vectors)`. Descriptors REFERENCE a namespace, never declare one
 * privately — two transports naming the same namespace validate against the
 * same object by construction (what makes same-namespace rebind
 * identity-preserving). A canonicalization change is a NEW namespace, never a
 * version bump.
 */

import { z } from 'zod';

export const NamespaceIdSchema = z
    .string()
    .regex(/^[a-z][a-z0-9-]*$/)
    .brand<'NamespaceId'>();

export const CanonicalizationVectorSchema = z
    .object({
        input: z.string().min(1),
        canonical: z.string().min(1),
    })
    .strict();
export type CanonicalizationVector = z.infer<typeof CanonicalizationVectorSchema>;

export const AddressNamespaceSchema = z
    .object({
        namespace: NamespaceIdSchema,
        /** Human-readable statement of the one canonical address form. */
        canonical_form: z.string().min(1),
        /** Same human, one ref: inputs that MUST canonicalize identically. */
        vectors: z.array(CanonicalizationVectorSchema).min(1),
    })
    .strict();
export type AddressNamespace = z.infer<typeof AddressNamespaceSchema>;

export interface VectorFailure {
    readonly input: string;
    readonly expected: string;
    readonly actual: string;
}

export interface VectorResult {
    readonly ok: boolean;
    readonly failures: ReadonlyArray<VectorFailure>;
}

/**
 * Verify a canonicalizer against a namespace's vectors (QI-001). Adapters run
 * this as a conformance test; a failure means the same human would fragment
 * into N refs — the exact failure mode the design forbids.
 */
export function assertNamespaceVectors(
    vectors: ReadonlyArray<CanonicalizationVector>,
    canonicalize: (raw: string) => string,
): VectorResult {
    const failures: VectorFailure[] = [];
    for (const vector of vectors) {
        const actual = canonicalize(vector.input);
        if (actual !== vector.canonical) {
            failures.push({ input: vector.input, expected: vector.canonical, actual });
        }
    }
    return { ok: failures.length === 0, failures };
}
