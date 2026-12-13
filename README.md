# zarel-channels

The channels of [Zarel](https://zarel.ai), a platform for building AI agents.
What the agent can do and who authorizes it is in a contract, and an engine checks each action against it before it runs: code, not AI.
These packages are open so that anyone can read how a message from a provider reaches a conversation, and what is sent back.

| package | what it is |
|---|---|
| [`@zarel-ai/channel-port`](packages/channel-port) | The port: transport descriptors, address namespaces, the party-reference pseudonymizer and the wire DTOs an adapter author implements against. |
| [`@zarel-ai/channels`](packages/channels) | The edge machinery and the first-party channel adapters: a headless conversation client over the SDK's single governed ingress. |
| [`@zarel-ai/channels-edge`](packages/channels-edge) | The edge process: it admits a provider's webhooks, drives each conversation through the SDK and sends the replies the runtime hands it. It holds no database credential and no key. |

Each package's README shows how to use it where it has one.

## Building and testing

Each package builds and tests on its own, on Node 22.12 or later:

```bash
cd packages/channel-port   # or packages/channels, packages/channels-edge
npm install
npm test
npm run build
```

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Every commit needs a `Signed-off-by:` line, under the
[Developer Certificate of Origin](DCO).

## License

Apache-2.0 © 2026 Nicolas Moreno. See [LICENSE](LICENSE).
