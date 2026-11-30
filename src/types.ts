import type {
  CredentialResult,
  DigitalCredentialRequestEntry,
} from "@proof.com/x401-node";

/** One Digital Credentials API request of a `PROOF-REQUEST`. */
export type CredentialRequest = DigitalCredentialRequestEntry;

/** A credential result sent inline in a `PROOF-RESPONSE`. */
export type { CredentialResult };

export type MaybePromise<value> = value | Promise<value>;
