# OpenCode voice worker

An isolated OpenCode CLI service intended to power the phone flow:

`Yemot audio -> Gemini STT -> my-kav-ai -> OpenCode CLI -> Gemini TTS -> Yemot`

The worker runs the official OpenCode CLI and its own local OpenCode HTTP server. It is not a replacement model proxy and does not call a provider API directly. This matters because OpenCode's included free models are intended to be used from within OpenCode itself.

## Runtime

- Image: `Dockerfile.opencode`
- CLI package: `@opencode/cli`
- Internal OpenCode server binds only to loopback.
- The worker exposes a small authenticated HTTP API.
- Set `OPENCODE_WORKER_TOKEN` to a long random secret.
- Set `OPENCODE_SERVER_PASSWORD` to a separate long random secret.
- Keep this service private on Render. Do not expose the OpenCode server port (4096) publicly.

## API

All routes except `GET /health` require `Authorization: Bearer <OPENCODE_WORKER_TOKEN>`.

- `GET /health`: worker and OpenCode readiness.
- `GET /v1/models`: models visible to the OpenCode installation.
- `POST /v1/sessions` with `{"title":"..." }`: create a persistent OpenCode session.
- `POST /v1/sessions/:id/messages` with `{"text":"..." }`: send a prompt, wait for completion, and return the assistant text.
- `POST /v1/sessions/:id/interrupt`: interrupt a running turn.

## Free-model expectations

OpenCode documents that free models are available only within OpenCode, not through arbitrary third-party clients or direct provider API calls. This worker uses OpenCode's own CLI/server runtime, but the no-login free-model path must be verified against the live Render deployment. The free lineup and usage limits may change; do not assume a fixed daily quota or unlimited access.

## Persistence and safety

Mount a Render persistent disk at `/var/lib/opencode` to retain CLI state, sessions, and workspaces across deploys. The phone-facing server must still enforce its own Bash/command approval policy; the worker's private network and bearer token are not substitutes for command-level permissions.
