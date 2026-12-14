# x401-mpp

x401-mpp lets your [mppx](https://github.com/wevm/mppx) route require proof of identity from the agent that pays it.

When an agent requests the route, the server answers `402` with the MPP payment Challenge and an
[x401](https://x401.proof.com/spec/latest/) proof request bound to that Challenge. The agent presents
a digital credential, pays, and the server verifies the proof before it settles the payment. Your
credential library composes the request and verifies the presentation for any digital credential
request.

> [!NOTE]
> Proof supports x401 through Proof Digital IDs, see [Use Proof Digital IDs](#use-proof-digital-ids).

- [Installation](#installation)
- [Quickstart](#quickstart)
- [Usage](#usage)
  - [Pay a route with a proof](#pay-a-route-with-a-proof)
  - [Read a rejection](#read-a-rejection)
- [Use Proof Digital IDs](#use-proof-digital-ids)
  - [Request and verify a Proof Digital ID](#request-and-verify-a-proof-digital-id)
  - [Pay with the Proof Cloud Wallet](#pay-with-the-proof-cloud-wallet)
- [Options](#options)
- [Responses](#responses)
- [Links](#links)
- [Contributing](#contributing)
- [License](#license)

## Installation

```sh
npm install @proof.com/x401-mpp mppx
```

`mppx` 0.22.6 or later is required.

## Quickstart

Add the payment check to an `mppx` charge route. `request` returns the digital credential request
for one payment Challenge, with the Challenge `id` as nonce. `verify` checks the presentation and
returns the nonce it is bound to.

```ts
import * as X401 from "@proof.com/x401-mpp";
import { Mppx, tempo } from "mppx/server";

const proof = X401.Server.paymentCheck({
  request: ({ challenge }) => ({
    protocol: "openid4vp-v1-unsigned",
    data: {
      response_type: "vp_token",
      response_mode: "dc_api",
      nonce: challenge.id,
      dcql_query: { credentials: [{ id: "id", format: "dc+sd-jwt" }] },
    },
  }),
  verify: ({ proofResponse }) => verifyPresentation(proofResponse),
});

const mppx = Mppx.create({ secretKey, methods: [tempo({ recipient })] });

export async function route(request: Request): Promise<Response> {
  const result = await mppx.charge({
    amount: "1",
    expires: new Date(Date.now() + 15 * 60_000).toISOString(),
    identity: { payment: proof },
  })(request);
  if (result.status === 402) return result.challenge;
  return result.withReceipt(
    Response.json({ holder: result.identity?.get(proof) }),
  );
}
```

The route answers an unpaid request with `402`, `WWW-Authenticate: Payment`, `Identity-Required: x401`
and a `PROOF-REQUEST`. The paid retry carries `Authorization: Payment` and a `PROOF-RESPONSE`, and
the route answers `200` with a `Payment-Receipt`:

```json
{ "holder": { "given_name": "Ada", "family_name": "Lovelace" } }
```

`verifyPresentation` is the verification of your credential library. `verify` accepts a
presentation once. Set `expires` on each request to the time a user needs to approve it. A
Challenge lasts 5 minutes by default.

## Usage

### Pay a route with a proof

On the agent side, add the prover to the `mppx` client. `present` receives the request whose nonce
is the Challenge the client pays, and returns the presented credential:

```ts
import * as X401 from "@proof.com/x401-mpp";
import { Mppx, tempo } from "mppx/client";

const mppx = Mppx.create({
  methods: [tempo({ account })],
  identity: [
    X401.Client.prover({
      scope: ["https://api.example"],
      present: async ({ requirement }) => ({
        result: await wallet.present(requirement),
      }),
    }),
  ],
});

const response = await mppx.fetch("https://api.example/paid");
console.log(response.status);
// => 200
```

`wallet.present` is the presentation of your credential library. In a browser, pass
`{ digital: { requests: [requirement] } }` to `navigator.credentials.get()` and return the `protocol`
and `data` of the credential. When the credential is at an HTTPS URL that the server can fetch,
return `{ resultUri, expiresAt }` in place of `{ result }`.

The prover presents before the client creates the payment Credential. When the user approves after
the Challenge expired, the client throws and pays nothing.

### Read a rejection

A missing, rejected or wrongly bound proof answers `401` with a `PROOF-RESULT`, and the payment
stays unsettled. On the agent side, decode the header with
[x401-node](https://github.com/proof/x401-node):

```js
import { agent } from "@proof.com/x401-node";

const response = await mppx.fetch("https://api.example/paid");
if (response.status === 401) {
  const result = response.headers.get("PROOF-RESULT");
  if (result) console.log(agent.decodeErrorObject(result).error);
  // => "invalid_nonce"
}
```

## Use Proof Digital IDs

### Request and verify a Proof Digital ID

[proof-vc-server](https://github.com/proof/proof-vc-common) signs the request for a Proof Digital ID
and verifies the Digital ID that the user presents. It needs the client ID and signing key of an
[enrolled Verifier](https://github.com/proof/proof-vc-common#enroll-an-x401-verifier).

```sh
npm install @proof.com/proof-vc-server
```

Bind the request to the payment with transaction data, and check that the presented Digital ID
names the paid Challenge. Proof sends the Digital ID by reference, and the result is read once:

```ts
import * as X401 from "@proof.com/x401-mpp";
import { DC_API_PROTOCOL, verifier as x401 } from "@proof.com/x401-node";
import {
  agentsTrustListUrl,
  createClient,
  createVerifier,
  transactionData,
  TX_DATA_TYPE,
} from "@proof.com/proof-vc-server";

const client = createClient({
  environment: "sandbox",
  clientId,
  useSecuredAuthorizationRequest: true,
  privateKeyFactory,
});
const verifier = createVerifier({
  environment: "sandbox",
  clientId,
  privateKeyFactory,
});

const proof = X401.Server.paymentCheck({
  async request({ challenge }) {
    const request = await client.signedDcApiRequest({
      scope: "urn:proof:params:scope:verifiable-credentials:basic",
      nonce: challenge.id,
      expectedOrigins: [agentsTrustListUrl("sandbox")],
      transactionData: transactionData.mppPaymentChallenge({
        challenge_id: challenge.id,
        realm: challenge.realm,
        method: challenge.method,
        intent: challenge.intent,
        amount: "1.00",
        currency: "USD",
        recipient,
      }),
    });
    return { protocol: DC_API_PROTOCOL.SIGNED, data: { request } };
  },
  async verify({ challenge, proofResponse }) {
    const { credential_result_uri } = x401.decodeResultArtifact(proofResponse);
    if (
      credential_result_uri === undefined ||
      new URL(credential_result_uri).origin !== "https://api.fairfax.proof.com"
    ) {
      return { error: "invalid_response" };
    }
    const result = await fetch(credential_result_uri, {
      redirect: "error",
    }).then((r) => r.json());
    const presentation = await verifier.verifyVPToken({
      encodedVPToken: result.data.vp_token,
      aud: clientId,
    });
    const [credential] = presentation.proof_id_default ?? [];
    const nonce = credential?.getNonce();
    const paid = credential?.getTransactionData(
      TX_DATA_TYPE.MPP_PAYMENT_CHALLENGE,
    );
    if (
      credential === undefined ||
      nonce === undefined ||
      paid?.challenge_id !== challenge.id
    ) {
      return { error: "invalid_nonce" };
    }
    return { nonce, value: credential.toJSON() };
  },
});
```

`proof` goes in the charge route of the [Quickstart](#quickstart).

### Pay with the Proof Cloud Wallet

[x401-agent](https://github.com/proof/x401-agent) sends the request to the user's Proof Cloud
Wallet, where the user approves it, and returns where the server reads the Digital ID:

```sh
npm install @proof.com/x401-agent
```

```ts
import { awaitPresentation, createPresentation } from "@proof.com/x401-agent";
import * as X401 from "@proof.com/x401-mpp";
import { Mppx, tempo } from "mppx/client";
import { privateKeyToAccount } from "viem/accounts";

const proof = {
  environment: "sandbox",
  accessToken: process.env.PROOF_ACCESS_TOKEN!,
} as const;
const account = privateKeyToAccount(
  process.env.MPPX_PRIVATE_KEY as `0x${string}`,
);

const mppx = Mppx.create({
  methods: [tempo({ account })],
  identity: [
    X401.Client.prover({
      scope: ["https://api.example"],
      present: async ({ requirement }) =>
        awaitPresentation(proof, await createPresentation(proof, requirement)),
    }),
  ],
});

const response = await mppx.fetch("https://api.example/paid");
console.log(response.status);
// => 200
```

`PROOF_ACCESS_TOKEN` comes from `npx @proof.com/x401-cli token --sandbox`.

## Options

`X401.Server.paymentCheck(config)`:

| Option    | Type                                                                                              | Description                                                                                                                              |
| --------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `request` | `({ challenge }) => CredentialRequest`                                                            | Returns the digital credential request for one Challenge, with `challenge.id` as nonce.                                                  |
| `verify`  | `({ challenge, credential, proofResponse }) => { nonce, value } \| { error, error_description? }` | Verifies the `PROOF-RESPONSE` once. Returns the nonce the presentation is bound to and the value the route reads, or an x401 error code. |

The check returns an `mppx` payment check. `mppx` adds its `PROOF-REQUEST` to each `402` of the route,
also through the framework middlewares, `compose` and the proxy. `result.identity.get(proof)` returns
the `value` of `verify`.

`X401.Client.prover(config)`:

| Option    | Type                                                                      | Description                                                                                                          |
| --------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `scope`   | `string[]`                                                                | Origins that may receive a proof.                                                                                    |
| `present` | `({ challenge, requirement }) => { result } \| { resultUri, expiresAt? }` | Presents the credential `requirement` asks for. Returns the credential inline, or the URI where the server reads it. |

The prover selects the request whose nonce is the Challenge `id`: the `nonce` parameter of an
unsigned request, or the `nonce` claim of a signed request. It throws `X401.Client.ProofRequestError`
before it pays when the `402` carries no request for the selected Challenge.

## Responses

| Status | Headers                                                                 | Meaning                                                                                    |
| ------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `402`  | `WWW-Authenticate: Payment`, `Identity-Required: x401`, `PROOF-REQUEST` | Pay one of the Challenges and present the request that carries its `id`.                   |
| `200`  | `Payment-Receipt`                                                       | The proof verified and the payment settled.                                                |
| `401`  | `PROOF-RESULT`                                                          | The proof is missing, rejected or bound to another Challenge. The payment stays unsettled. |

## Links

- [Read the x401 specification](https://x401.proof.com/spec/latest/)
- [Read the mppx identity documentation](https://mpp.dev/extensions/identity)
- [Build and read x401 messages with x401-node](https://github.com/proof/x401-node)
- [Request and verify Proof Digital IDs with proof-vc-server](https://github.com/proof/proof-vc-common)
- [Present Proof Digital IDs from an agent with x401-agent](https://github.com/proof/x401-agent)
- [Protect a Cloudflare Worker with x401-workers](https://github.com/proof/x401-workers)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[Apache-2.0](LICENSE)
