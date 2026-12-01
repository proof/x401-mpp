# @proof.com/x401-mpp - AI Assistant Guide

ESM TypeScript library: the x401 identity extension for mppx (https://github.com/wevm/mppx). A
server payment check adds one `PROOF-REQUEST` to a `402`, with one request for each payment
Challenge, and verifies the `PROOF-RESPONSE` of the paid retry before settlement. A client prover
answers the request of the Challenge it pays. The x401 wire format comes from
`@proof.com/x401-node`; the mppx identity hooks (`Identity.PaymentCheck`, `Identity.Prover`) come
from `mppx/identity`.

## Hard Rules

1. **Spec-minimal.** No defaults, no checks beyond the x401 spec and the mppx identity hooks. The
   proof is bound to the Challenge `id`, used as the OpenID4VP nonce, and nothing else.
2. **Credentials stay out.** Composing or signing OpenID4VP requests and verifying presentations
   belong to the consumer's `request` and `verify`. Do not add `@proof.com/proof-vc-server`,
   `jose` or `@sd-jwt/*`. `src/` works with any digital credential request: signed and unsigned
   OpenID4VP requests, credentials inline and by reference. Proof Digital IDs and the Proof Cloud
   Wallet appear in the README's "Use Proof Digital IDs" section only.
3. **Import mppx through its public entries only** (`mppx`, `mppx/identity`). Never copy mppx
   internals.
4. **Web standard only in `src/`.** `Request`, `Response`, `Headers`, `atob`, `TextDecoder`. No
   `node:*` imports.
5. **Prompt before publishing.** Never bump version, push tags, create a Release, or trigger the
   publish workflow without explicit confirmation.
6. **Run `yarn check-all` before any commit or push.**
7. **Never use `eslint-disable`, `@ts-ignore`, or `@ts-expect-error` as a workaround.**

## TypeScript Conventions

- `verbatimModuleSyntax: true` — use `import type` / `export type`.
- `exactOptionalPropertyTypes: true` — set optional fields with conditional spread.
- Local imports use the `.ts` extension (`rewriteRelativeImportExtensions` rewrites to `.js`).
- Option types are exported types (`PaymentCheckConfig`, `ProverConfig`), not namespaces: the
  lint config forbids `declare namespace`.

## Source Map

- `src/constants.ts` — the `x401` identity type and the three x401 headers.
- `src/types.ts` — `CredentialRequest` and `CredentialResult`, from x401-node.
- `src/server.ts` — `paymentCheck`: `requires`, `headers`, `verify` and `challenge`.
- `src/client.ts` — `prover`: `prepare` presents before the Credential is created, `prove` sends
  the `PROOF-RESPONSE` on the paid retry; `ProofRequestError`.
- `src/index.ts` — `Server`, `Client`, `Constants` and the types; nothing else is public.
- `tests/x401.test.ts` — end to end through the mppx server and client with a mock payment
  method and the real x401 wire format.

## Publishing

Same flow as `@proof.com/x401-node`: bump on a `release-X.Y.Z` branch, merge, then
`gh release create vX.Y.Z --target <merged sha> --generate-notes`. The Release triggers
`publish.yml` (npm Trusted Publishing, `npm publish --provenance --access public`).
