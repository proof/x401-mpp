import { HEADER } from "@proof.com/x401-node";

/** x401 values. */
export const Constants = {
  /** Identity type advertised in the 402's `Identity-Required` header. */
  type: "x401",
  /** Response header of a 402 that carries the proof request. */
  requestHeader: HEADER.PROOF_REQUEST,
  /** Request header of the paid retry that carries the proof. */
  responseHeader: HEADER.PROOF_RESPONSE,
  /** Response header of a rejection that carries the x401 error. */
  resultHeader: HEADER.PROOF_RESULT,
} as const;
