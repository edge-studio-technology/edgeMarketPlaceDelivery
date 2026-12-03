# Publisher service beside Edge Studio

Run this Compose file on the seller's Raspberry Pi. It uses host networking so the publisher can call the existing
Edge Studio HTTPS endpoint on the same Pi while keeping its own port bound to loopback. Buyers reach it through the
outbound relay connection; no publisher port is opened on the LAN.

Copy `.env.publisher.example` to `.env.publisher` and `delivery-config.example.json` to the ignored
`delivery-config.local.json`. Set the development machine and Pi addresses. Three values must match exactly on both
sides, or buyers get `publisher_offline` and the listing never comes online:

| Publisher (`.env.publisher`) | Must equal |
|---|---|
| `PUBLISHER_ID` | The marketplace seller id of this Edge Studio installation (the relay is addressed as `/p/<seller id>/…`) and the key of this publisher's entry in the relay's publisher list (`RELAY_PUBLISHERS` file) |
| `RELAY_SECRET` | The value of that entry in the relay's publisher list |
| `EDGE_STUDIO_DELIVERY_SECRET` | Edge Studio's `MARKETPLACE_DELIVERY_SECRET` setting |

After starting, check `curl -fsS http://127.0.0.1:8443/health` on the Pi. With a relay configured it shows
`"relay": "connected"`; `"refused"` means the relay rejected `PUBLISHER_ID` or `RELAY_SECRET`, and the publisher log
says the same.

`publisher-cas.pem` is an ignored test-only trust bundle containing:

1. the central stack's Caddy root certificate; and
2. `/opt/edge-studio/data/certs/server.crt` from this Pi.

Both are public certificates, not private keys. Never copy Edge Studio's `server.key`. The Caddy root is only for the
local development stack and must not be reused as production trust.

```sh
docker compose --env-file .env.publisher -f compose.publisher.yaml config
docker compose --env-file .env.publisher -f compose.publisher.yaml up --build -d
docker compose --env-file .env.publisher -f compose.publisher.yaml ps
docker compose --env-file .env.publisher -f compose.publisher.yaml logs --tail 100 publisher
```

After Edge Studio has pushed a source to the marketplace, add its id to `sources`. For a stream listing, map its
listing id to that source id in `streams`. For a file listing, add its path and SHA3-256 fingerprint under `files`.
Restart the publisher after changing the configuration.

Put the files for file listings in the folder named by `PUBLISHER_FILES_DIR` (default `./published-files`). The
container sees only that folder, read-only at `/files`, so each `path` under `files` starts with `/files/`, for example
`/files/readings.json`. Keep only files you mean to sell there.

Accepted quest deliveries need no configuration here. Edge Studio keeps each delivery and an index,
`quest-deliveries.json`, in `/opt/edge-studio/data/marketplace-deliveries`; the publisher mounts that folder read-only
(`EDGE_STUDIO_DELIVERIES_DIR` if Edge Studio's data is elsewhere) and serves an entry `quest-<submission id>` as soon
as Edge Studio records it, without a restart.
