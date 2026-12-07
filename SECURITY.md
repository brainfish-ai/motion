# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.

Report it privately through GitHub: go to the repository's **Security** tab, choose **Report a vulnerability**, and fill in the advisory form (<https://github.com/brainfish-ai/motion/security/advisories/new>). Only the maintainers can see it.

Include what you can:

- what is affected (crate, npm package, the remote MCP server at `motionsdk.dev/mcp`, or the docs site) and the version or commit
- steps or a minimal scene that reproduce it
- the impact you expect

We will acknowledge your report, keep you updated, and work with you on a fix and a coordinated disclosure. We credit you in the advisory unless you prefer not to be named.

## Supported versions

Motion SDK is pre-1.0. Security fixes go to the latest release and to `main`.

## Scope

In scope: the Rust crates, the `@motion-sdk/*` npm packages, the wasm bundles, the CLI, and the remote MCP server and docs site at motionsdk.dev (including its OAuth sign-in).

Out of scope: findings that need a malicious local machine or an already-compromised account, denial of service by rendering an enormous scene on your own hardware, and issues in third-party dependencies with no effect on Motion SDK (report those upstream).

Please don't test against other people's accounts or data, and don't run load or spam tests against motionsdk.dev.
