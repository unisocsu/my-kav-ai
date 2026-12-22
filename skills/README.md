# Skills architecture

This directory contains independently testable capabilities exposed to the language model as tools.

## Contract

Each skill module exports a factory or a skill definition with:
- a stable `id` and human-readable `description`;
- `enabled(context)`, which checks configuration and authorization at runtime;
- `tools`, the model-facing function declarations owned by this skill;
- `execute(context, toolName, args)`, the only dispatch entry point.

The host injects dependencies and the current call/session context. Skill modules must not import `server.js`, read process-wide session state directly, or perform side effects during module loading.

## Runtime guarantees

- Tool names must be unique.
- Disabled skills do not advertise their tools to the model.
- Required arguments are checked before execution.
- A failing skill returns a safe error result and can report diagnostic detail through the host callback.
- Authorization and confirmation remain enforced inside the skill handler; hiding a tool from the model is not an authorization boundary.

## Migration plan

Migrate in small behavior-preserving steps. Keep the Yemot protocol, audio pipeline, provider selection, and session lifecycle in the application host. Extract one capability at a time (web search, media, podcast/music, Drive, Gmail, Google Chat, then shell) with unit tests before deleting its old implementation.

Never move secrets into skill files. Keep all credentials in Render environment variables.
