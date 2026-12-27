/** A standalone theory has one population. Every link has current endpoints
 * and individuals declared in the axioms belong to that population. */
export const PROOF_SCOPE = 'standalone';
export type ProofScope = typeof PROOF_SCOPE;

/** Bump when the assumptions change, even if the generated statements look the same. */
export const PROOF_SEMANTICS = 1;

export class UnsupportedProofScope extends Error {
    constructor(scope: unknown) {
        super(`Unsupported scope "${scope}". Proofs, examples and logic exports cover only standalone states. Use tonto evaluate to check a supplied history.`);
    }
}

/** Only the caller can omit the scope. A theory or cached problem must have one. */
export function checkProofRequest(request: { scope?: string }, files: readonly string[] = []): void {
    const { scope = PROOF_SCOPE } = request;
    requireStandalone(scope);
    if ('history' in request || 'position' in request || files.some(file => file.endsWith('.json'))) throw new UnsupportedProofScope('history');
}

export function requireStandalone(scope: unknown): void {
    if (scope !== PROOF_SCOPE) throw new UnsupportedProofScope(scope);
}
