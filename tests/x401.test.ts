import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { agent, HEADER, verifier } from "@proof.com/x401-node";
import { Challenge, Credential, Errors, Method, z } from "mppx";
import { Mppx as ClientMppx } from "mppx/client";
import { Mppx } from "mppx/server";

import * as X401 from "../src/index.ts";

const secretKey = "test-secret-key-test-secret-key-32";
const url = "https://api.example.com/identified";

const definition = <const name extends string>(name: name) =>
  Method.from({
    name,
    intent: "charge",
    schema: {
      credential: { payload: z.object({ token: z.string() }) },
      request: z.object({ amount: z.string() }),
    },
  });

type Present = X401.Client.ProverConfig["present"];

/** A signed OpenID4VP request stand-in: a JWT whose claims carry the nonce. */
const signedRequest = (nonce: string) =>
  `e30.${Buffer.from(JSON.stringify({ nonce })).toString("base64url")}.sig`;
const nonceOfRequest = (request: unknown) =>
  JSON.parse(
    Buffer.from(String(request).split(".")[1]!, "base64url").toString(),
  ).nonce as string;
const unsignedRequest = (nonce: string): X401.CredentialRequest => ({
  protocol: "openid4vp-v1-unsigned",
  data: {
    response_type: "vp_token",
    response_mode: "dc_api",
    nonce,
    dcql_query: { credentials: [{ id: "id", format: "dc+sd-jwt" }] },
  },
});

/** A wallet whose results are read once, like Proof's `credential_result_uri`. */
function wallet(nonceOf: (nonce: string) => string = (nonce) => nonce) {
  const results = new Map<string, string>();
  const present: Present = async ({ requirement }) => {
    const nonce = nonceOfRequest(requirement.data.request);
    const resultUri = `https://wallet.example/results/${results.size}`;
    results.set(resultUri, nonceOf(nonce));
    return { resultUri };
  };
  return { present, read: (uri: string) => results.delete(uri), results };
}

/** A 402 that lost its `PROOF-REQUEST` on the way, such as through a proxy. */
function withoutProofRequest(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.delete(X401.Constants.requestHeader);
  return new Response(response.body, { headers, status: response.status });
}

function setup(
  options: {
    composed?: boolean;
    dropProofRequest?: boolean;
    expires?: string;
    present?: Present | false;
    slowCredential?: boolean;
    unsigned?: boolean;
    wallet?: ReturnType<typeof wallet>;
  } = {},
) {
  const held = options.wallet ?? wallet();
  const settled: string[] = [];
  const reads: string[] = [];
  const serverMethod = <const name extends string>(name: name) =>
    Method.toServer(definition(name), {
      async verify({ credential }) {
        settled.push(credential.challenge.id);
        return {
          method: name,
          reference: "ref-1",
          status: "success",
          timestamp: "2025-01-01T00:00:00.000Z",
        } as const;
      },
    });
  const proof = X401.Server.paymentCheck({
    request: ({ challenge }) =>
      options.unsigned
        ? unsignedRequest(challenge.id)
        : {
            protocol: "openid4vp-v1-signed",
            data: { request: signedRequest(challenge.id) },
          },
    verify({ proofResponse }) {
      const artifact = verifier.decodeResultArtifact(proofResponse);
      if (artifact.credential_result)
        return {
          nonce: String(artifact.credential_result.data.vp_token),
          value: { name: "Grace" },
        };
      const uri = artifact.credential_result_uri!;
      reads.push(uri);
      const nonce = held.results.get(uri);
      if (!held.read(uri) || nonce === undefined)
        return {
          error: "invalid_result",
          error_description: "The result was already read",
        };
      if (nonce === "rejected") return { error: "invalid_result" };
      return { nonce, value: { name: "Ada" } };
    },
  });
  const chargeOptions = {
    amount: "1",
    identity: { payment: proof },
    ...(options.expires !== undefined && { expires: options.expires }),
  };
  const mppx = Mppx.create({
    realm: "api.example.com",
    secretKey,
    methods: [serverMethod("mock"), serverMethod("other")],
  });
  const charge = options.composed
    ? mppx.compose(
        [mppx.mock.charge, chargeOptions],
        [mppx.other.charge, chargeOptions],
      )
    : mppx.mock.charge(chargeOptions);
  const requests: Request[] = [];
  const responses: Response[] = [];
  async function route(request: Request) {
    requests.push(request.clone());
    const result = await charge(request);
    const response =
      result.status === 402
        ? options.dropProofRequest
          ? withoutProofRequest(result.challenge)
          : result.challenge
        : result.withReceipt(
            Response.json({ holder: result.identity?.get(proof) ?? null }),
          );
    responses.push(response.clone());
    return response;
  }
  const client = ClientMppx.create({
    fetch: async (input, init) => route(new Request(input, init)),
    ...(options.present !== false && {
      identity: [
        X401.Client.prover({
          present: options.present ?? held.present,
          scope: ["https://api.example.com"],
        }),
      ],
    }),
    methods: [
      Method.toClient(definition("mock"), {
        async createCredential({ challenge }) {
          if (options.slowCredential)
            await new Promise((resolve) => setTimeout(resolve, 20));
          return Credential.serialize({
            challenge,
            payload: { token: "paid" },
          });
        },
      }),
    ],
    polyfill: false,
  });
  return { client, reads, requests, responses, route, settled };
}

const statuses = (responses: Response[]) => responses.map((r) => r.status);

describe("x401 bound to the payment Challenge", () => {
  test("one 402 and one paid retry: the proof is read once and the payment settles once", async () => {
    const { client, reads, responses, settled } = setup();
    const response = await client.fetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { holder: { name: "Ada" } });
    assert.deepEqual(statuses(responses), [402, 200]);
    assert.equal(responses[0]!.headers.get("Identity-Required"), "x401");
    const payload = agent.decodePayload(
      responses[0]!.headers.get(HEADER.PROOF_REQUEST)!,
    );
    assert.deepEqual(payload.payment, { required: true });
    assert.deepEqual(
      payload.credential_requirements.digital.requests.map((entry) =>
        nonceOfRequest(entry.data.request),
      ),
      settled,
    );
    assert.equal(reads.length, 1);
    assert.equal(settled.length, 1);
  });

  test("an inline result from a local wallet is sent in the PROOF-RESPONSE", async () => {
    const { client, requests, settled } = setup({
      present: async ({ requirement }) => ({
        result: {
          protocol: requirement.protocol,
          data: { vp_token: nonceOfRequest(requirement.data.request) },
        },
      }),
    });
    const response = await client.fetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { holder: { name: "Grace" } });
    const artifact = verifier.decodeResultArtifact(
      requests.at(-1)!.headers.get(HEADER.PROOF_RESPONSE)!,
    );
    assert.equal(artifact.credential_result?.data.vp_token, settled[0]);
    assert.equal(settled.length, 1);
  });

  test("an unsigned request carries the nonce as a parameter", async () => {
    const { client, responses, settled } = setup({
      present: async ({ requirement }) => ({
        result: {
          protocol: requirement.protocol,
          data: { vp_token: String(requirement.data.nonce) },
        },
      }),
      unsigned: true,
    });
    const response = await client.fetch(url);
    assert.equal(response.status, 200);
    const [entry] = agent.decodePayload(
      responses[0]!.headers.get(HEADER.PROOF_REQUEST)!,
    ).credential_requirements.digital.requests;
    assert.equal(entry?.protocol, "openid4vp-v1-unsigned");
    assert.equal(entry?.data.nonce, settled[0]);
  });

  test("composed offers: one PROOF-REQUEST with a request for each Challenge", async () => {
    const { client, route, settled } = setup({ composed: true });
    const offered = await route(new Request(url));
    // One x401 object in the header, as the x401 specification requires.
    const payload = agent.detectProofRequirement({
      headers: offered.headers,
    })!.payload;
    const nonces = payload.credential_requirements.digital.requests.map(
      (entry) => nonceOfRequest(entry.data.request),
    );
    assert.deepEqual(
      nonces,
      Challenge.fromResponseList(offered).map((challenge) => challenge.id),
    );
    assert.equal(nonces.length, 2);
    const response = await client.fetch(url);
    assert.equal(response.status, 200);
    assert.equal(settled.length, 1);
  });

  test("concurrent payments on one client each carry their own proof", async () => {
    const { client, settled } = setup({ slowCredential: true });
    const responses = await Promise.all(
      Array.from({ length: 20 }, () => client.fetch(url)),
    );
    assert.deepEqual(statuses(responses), Array(20).fill(200));
    assert.equal(new Set(settled).size, 20);
  });

  test("a captured PROOF-RESPONSE cannot be used again", async () => {
    const { client, requests, route, settled } = setup();
    assert.equal((await client.fetch(url)).status, 200);
    const replayed = await route(requests.at(-1)!);
    assert.equal(replayed.status, 401);
    assert.equal(settled.length, 1);
  });

  test("a proof bound to another nonce is rejected and nothing settles", async () => {
    const { client, responses, settled } = setup({
      wallet: wallet(() => "another-challenge"),
    });
    const response = await client.fetch(url);
    assert.equal(response.status, 401);
    assert.equal(
      agent.decodeErrorObject(response.headers.get(HEADER.PROOF_RESULT)!).error,
      "invalid_nonce",
    );
    assert.deepEqual(statuses(responses), [402, 401]);
    assert.deepEqual(settled, []);
  });

  test("a rejected presentation answers 401 with its PROOF-RESULT and nothing settles", async () => {
    const { client, settled } = setup({ wallet: wallet(() => "rejected") });
    const response = await client.fetch(url);
    assert.equal(response.status, 401);
    assert.equal(
      agent.decodeErrorObject(response.headers.get(HEADER.PROOF_RESULT)!).error,
      "invalid_result",
    );
    assert.deepEqual(settled, []);
  });

  test("a client without the prover is rejected and nothing settles", async () => {
    const { client, responses, settled } = setup({ present: false });
    const response = await client.fetch(url);
    assert.equal(response.status, 401);
    assert.deepEqual(statuses(responses), [402, 401]);
    assert.deepEqual(settled, []);
  });

  test("a 402 without its PROOF-REQUEST stops the client before it pays", async () => {
    const { client, responses, settled } = setup({ dropProofRequest: true });
    await assert.rejects(client.fetch(url), X401.Client.ProofRequestError);
    assert.deepEqual(statuses(responses), [402]);
    assert.deepEqual(settled, []);
  });

  test("a presentation approved after the Challenge expired stops before it pays", async () => {
    const held = wallet();
    const { client, responses, settled } = setup({
      expires: new Date(Date.now() + 200).toISOString(),
      present: async (parameters) => {
        await new Promise((resolve) => setTimeout(resolve, 400));
        return held.present(parameters);
      },
      wallet: held,
    });
    await assert.rejects(client.fetch(url), Errors.PaymentExpiredError);
    assert.deepEqual(statuses(responses), [402]);
    assert.deepEqual(settled, []);
  });
});
