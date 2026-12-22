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

The main `my-kav-ai` service now exposes OpenCode as provider choice 3 in the existing model-provider menu. Voice recordings are transcribed by Gemini, then sent as text to an OpenCode session; typed questions go directly to OpenCode. The returned answer follows the existing Gemini TTS/Yemot playback path. Sessions are reused per caller in the phone service's memory; they are not yet restored after a phone-service restart.

## Free-model expectations

OpenCode documents that free models are available only within OpenCode, not through arbitrary third-party clients or direct provider API calls. This worker uses OpenCode's own CLI/server runtime, but the no-login free-model path must be verified against the live Render deployment. The free lineup and usage limits may change; do not assume a fixed daily quota or unlimited access.

## Render setup

Create a separate **Private Service** from this repository with Docker runtime, Dockerfile path `./Dockerfile.opencode`, and Docker context `.`. Attach a persistent disk at `/var/lib/opencode`. Configure `OPENCODE_WORKER_TOKEN` and `OPENCODE_SERVER_PASSWORD` as independent random secrets. On the existing phone-facing service, configure the private worker URL and matching worker token. Do not expose port 4096 publicly. Do not commit either secret.

## Persistence and safety

Mount a Render persistent disk at `/var/lib/opencode` to retain CLI state, sessions, and workspaces across deploys. The bundled OpenCode policy allows only basic workspace inspection commands without approval. Other shell commands request permission; the phone now relays these requests to the caller: 1 = allow once, 2 = reject, 3 = allow the proposed activity always, 4 = interrupt. `sudo` is hard-denied, `.env` reads are denied, and external directories are denied. Review the exact OpenCode permission patterns before relying on an 'always' approval.


## Continuous integration

The OpenCode worker CI workflow is defined in the base branch and runs the repository tests, JavaScript syntax checks (including this worker), and a Docker image build for pull requests targeting the skills architecture branch.
