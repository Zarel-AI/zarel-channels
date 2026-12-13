# @zarel-ai/channels-edge

The channels edge: a DB-less process that admits a provider's webhooks for the channels a tenant connected a bot to, drives
each conversation through the Zarel SDK's single governed ingress, and sends the replies the runtime hands it as directives. Its transports are Telegram (`telegram-bot`) and
WhatsApp (`whatsapp-cloud`: the tenant's own Meta app; Meta's verification handshake is a GET at the webhook address).

It holds no database credential and no key. Its only secret is `EDGE_CUSTODY_CHANNELS_EDGE_SECRET`; each secret it needs for a case
(the webhook secret that verifies a delivery, the bot token that calls Telegram) it asks edge-custody for, and a party's pseudonym is
custody's to derive. Calls to Telegram leave through the egress proxy.

The rules are the engine's channels policy, §9 (the tenant's bot and its credential) and §10 (this process). Configuration is read once by `loadChannelsEdgeConfig` (`src/edge-config.ts`); the shared edge pieces are
[`@zarel-ai/edge-kit`](https://www.npmjs.com/package/@zarel-ai/edge-kit).

```bash
npm run build
npm test
```
