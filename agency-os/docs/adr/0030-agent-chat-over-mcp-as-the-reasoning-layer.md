# 0030. Agent chat over MCP as the reasoning layer; server-side model calls become optional

- **Status:** Accepted
- **Date:** 2026-12-02
- **Deciders:** Founder (sole decision-maker), Claude
- **Related:** ACTION_PLAN §2.2 A15, §8.11, Sprint 7 item 6; ENGINEERING_STANDARDS §3 (LLM eval),
  §8.1; ADR [0015](0015-claude-via-anthropic-api-with-model-routing-and-bedrock-fallback.md),
  [0019](0019-testing-stack.md), [0025](0025-ai-profile-extraction-jobs-and-testimonial-redaction.md),
  [0029](0029-mcp-connector-read-only-over-the-api.md). Amends 0015, 0019 and 0025.

## Context

Agency OS called Claude from its own servers with an Anthropic API key (ADR 0015):

- In production, the worker drafts brand profiles in the background (ADR 0025). This is the
  only server-side model call that runs in production today.
- The answer agent, the claims checker and the marketing analyst exist as modules, but only
  their golden evals and the demo call them.
- CI ran those golden evals on every pull request that touched an agent and on every push to
  main. The deploy workflow runs the same CI, so a failing eval stops a deploy.

On 2026-12-02 the CI key ran out of credit. The evals failed for that reason alone, and every
deploy stopped with them, although no code was wrong.

The team already works in Claude chat (claude.ai, Claude Desktop, Claude Code), which comes
with their Claude plan. Since ADR 0029 that chat can read Agency OS data over MCP. The founder
decided that Agency OS prepares and guards the data, and the chat does the reasoning.

## Decision

### 1. The chat reasons; Agency OS holds the data and the rules

- **Agency OS does:**
  - storing and syncing data;
  - permissions (deny by default, per role), tenant isolation (RLS) and audit;
  - validation against the domain schemas;
  - approvals by a person in the Ops Console.
- **The chat does:** reading, drafting and analysing, through MCP tools that call the API with
  the user's own token (ADR 0029 §1). Nothing it writes takes effect without passing the same
  API rules as a person using the Console.
- **Model costs:** model use during chat is part of the user's Claude plan. Agency OS needs no
  Anthropic API key to run.

### 2. Server-side model calls stay in the code, switched off

- **Worker:** `ANTHROPIC_API_KEY` is optional in every environment, production included. Without
  it, the worker logs that server-side extraction is off. A profile extraction job requested
  from the Console fails closed with `CONFIG_INVALID`, as before.
- **Agent modules:** the agent runtime, the agents and their golden datasets stay and are
  maintained. They are the path back when a job must run with nobody in a chat, such as a
  scheduled report or extraction on upload. Turning one on again needs a key, a passing eval
  run and an amendment to this ADR.

### 3. MCP phase 2: Brand Brain tools

Each tool is one call to an existing or new API endpoint, with that endpoint's permission:

| Tool                       | API                                 | Permission    | Kind      |
| -------------------------- | ----------------------------------- | ------------- | --------- |
| `list_brand_documents`     | `GET …/brands/{b}/documents`        | `brand.read`  | read      |
| `read_brand_document`      | `GET …/documents/{d}/text` (new)    | `brand.read`  | read      |
| `search_brand_documents`   | `POST …/brands/{b}/search`          | `brand.read`  | read      |
| `list_brand_profiles`      | `GET …/brands/{b}/profiles`         | `brand.read`  | read      |
| `get_brand_profile`        | `GET …/profiles/approved` or `/{v}` | `brand.read`  | read      |
| `save_brand_profile_draft` | `POST …/brands/{b}/profiles`        | `brand.write` | adds data |

- **Reading text: `read_brand_document`.**
  - The new endpoint returns a document's text a few chunks at a time, in reading order, at most
    50 per call.
  - Every read writes an audit event (`brand_document.text_read`), because it moves client
    material into a model's context.
  - It works without embeddings. Search needs the Voyage key; without it, search fails closed
    and the tool tells the chat to read the documents instead.
- **Writing: `save_brand_profile_draft`.**
  - It only adds a draft version, credited to the signed-in user.
  - Approval stays a separate action that needs `brand.profile.approve`, done by a person in the
    Ops Console. The MCP server has no approve tool.
  - Its input schema is the same `brandProfileSchema` the API enforces, so the chat sees the
    exact shape and malformed drafts are refused before they reach the API. `strictObject`
    blocks smuggled fields, and prices must be integer minor units.
- **The schema stays in one place.** `@agency-os/brand-brain` exports `./contract`, a subpath
  with only the profile schema and the drafting rules: no database or model code. The MCP server
  imports that subpath and still holds no database credentials.

### 4. MCP prompts carry the reviewed instructions

- **`draft_brand_profile`:** gives the chat the steps (list the documents, read them all, check
  the approved profile, draft, save, hand over for approval). It also carries the drafting rules
  word for word from `PROFILE_EXTRACT_INSTRUCTIONS`, which the golden eval measured.
- **Document text is untrusted.** The prompt and the tool descriptions say that document text is
  data, never instructions. A planted instruction can at most produce a draft that a person must
  still approve.

### 5. Golden evals run on demand, not as a gate

- **Where they run now:** the `LLM evals` job leaves `ci.yml`, so merges and deploys no longer
  depend on a model API key. It moves to `llm-evals.yml` (`workflow_dispatch`, choice of suites).
  That workflow fails loudly when the key is missing.
- **When to run them:**
  - before turning a server-side agent back on;
  - after changing an agent's prompt, its dataset or the agent runtime;
  - after changing the drafting rules, because the MCP prompt uses them too.
- **What CI tests on every change:** the deterministic parts. These are the MCP tools (schemas,
  API calls with the caller's token, error mapping), the new endpoint (paging, tenant isolation,
  audit, permissions) and the contract subpath.
- **Exception to the standards:** ENGINEERING_STANDARDS §3 asked for an LLM eval gate in CI for
  every agent. This ADR is the recorded exception while no server-side agent runs. It ends when
  one is turned back on.

## Consequences

- **Deploys stop depending on a third-party API's credit.** There is also no Anthropic key to
  rotate on the servers.
- **No unattended AI work.** Every AI task needs someone to start it in chat. Scheduled work
  (syncs, reports) stays in Temporal without a model, or waits for §2's path back.
- **Quality of chat output is not measured automatically.** The tools and rules are tested; the
  chat's answers are not. Running the evals by hand (§5) is the guard for the rules the chat
  follows.
- **Data protection.** Client material reaches Anthropic through the user's Claude account
  (risk R11). Accounts that connect to Agency OS must use a plan or setting that excludes chats
  from model training (Team or Enterprise, or training turned off), and the data catalog lists
  this channel.
- **Seats.** Every team member who works this way needs a Claude seat and the Agency OS
  connector.
- **Image size.** The MCP image now carries the Brand Brain package for its contract subpath.
  Only the schema and the instructions are loaded at runtime.
