# Contributing

## Requirements

- `node` >= 22.0.0 (published floor, `engines.node`). Develop on Node 24 (active LTS), pinned in [.node-version](.node-version).
- `yarn` 4 - run `corepack enable`; the version is pinned via `packageManager` in `package.json`.

## Design Principles

`@proof.com/x401-mppx` is the thinnest possible x401 extension for mppx:

- **Spec-minimal.** It adds the `PROOF-REQUEST` to the `402`, binds the proof to the paid Challenge
  and verifies the `PROOF-RESPONSE` before settlement. No defaults, no checks beyond the x401 spec
  and the mppx identity hooks.
- **Credentials stay out.** Composing the OpenID4VP request and verifying the presentation belong to
  the credential library the consumer passes in `request` and `verify`.
- **Web standard only.** `Request`, `Response`, `Headers`. No Node built-ins.

## Commands

- `yarn build`
- `yarn format`
- `yarn lint`
- `yarn typecheck`
- `yarn test`
- `yarn publint`

## Pull Requests

- Branch off `main`, keep changes focused, explain what changed and why.
- CI runs `format`, `lint`, `typecheck`, `test` (Node 22 and 24), `build` and `publint`; all are required on `main`.

## Code of conduct

This project follows the [Contributor Covenant Code of Conduct](https://www.contributor-covenant.org/version/2/1/code_of_conduct/). By participating, you are expected to uphold this standard.
