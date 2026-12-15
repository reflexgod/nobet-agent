# nobet-agent

A patient-enquiry agent for dental-tourism clinics. A patient abroad writes in English, German, Arabic, Turkish or French. The agent looks up facts with tools, asks for photos, quotes only approved prices, and hands the chat to a human coordinator.

This is a demo of Nöbet, which I'm building for dental-tourism clinics. Separately, I run a similar AI website assistant in production for a Mumbai dental clinic; that code and its data are private. The clinic here, "Klinik Anka" in Istanbul, is made up, with made-up prices.

## Run it

Needs Node 20.12 or later and a [Gemini API key](https://aistudio.google.com/apikey).

```bash
npm ci
cp .env.example .env    # add GEMINI_API_KEY
npm run chat            # you are the patient; run "npm run approve" in a second terminal
```

No key? Set `PROVIDER=mock` in `.env` for scripted replies through the same tools and guardrails.

## How it works

```mermaid
flowchart TD
    P[Patient message] --> I{Input check}
    I -- emergency --> E[Fixed emergency message<br/>and urgent handoff]
    I -- injection or too long --> S[Safe default:<br/>a coordinator will reply]
    I -- ok --> L[Model loop<br/>step and spend limits]
    L <--> M[MCP server<br/>6 scoped tools]
    M --> A[(Audit log)]
    L -- error or limit --> S
    L --> R{Reply check}
    R -- amount not approved --> S
    R -- price, date or booking --> Q[Approval queue]
    Q -- person approves or edits --> K{Kill switch}
    R -- plain reply --> K
    E --> K
    S --> K
    K -- off --> O[Sent to patient]
    K -- on --> X[Nothing is sent]
```

| Part | File |
| --- | --- |
| MCP server (stdio) and its tools | [src/mcp-server.ts](src/mcp-server.ts), [src/tools.ts](src/tools.ts) |
| One message from start to finish, approvals | [src/agent.ts](src/agent.ts) |
| Input and reply checks | [src/guardrails.ts](src/guardrails.ts) |
| Tool-calling loop with limits | [src/models/loop.ts](src/models/loop.ts) |
| Providers | [src/models/](src/models) |
| Clinic facts and approved prices | [data/klinik-anka.json](data/klinik-anka.json) |

Design choices:

- **Rules live in code, not only in the prompt.** Every amount in a draft is compared with what `get_approved_price` returned in this conversation, read from the audit log. An invented price never reaches the queue.
- **The agent has no dangerous tool.** It cannot book, confirm, discount or send. Only `send()` delivers text, and it checks the kill switch every time.
- **The model cannot pick a patient.** The host starts one MCP process per conversation and sets its id.
- **After a handoff the agent stays silent.** A person owns the chat. Emergencies are the one exception.

### Providers

`PROVIDER=gemini` (default) uses the official `@google/genai` SDK with the small loop in this repo. `PROVIDER=anthropic` uses the Claude Agent SDK with its own loop and the same MCP server, prompt and guardrails. `PROVIDER=mock` needs no key and runs in CI.

Google may use content sent on the Gemini free tier to improve its products. Use made-up messages only.

### Use the MCP server on its own

Any MCP client can start it with `npx tsx src/mcp-server.ts` in this folder. Tools: `get_clinic_info`, `get_approved_price`, `check_hours`, `request_photos`, `create_handoff`, `log_lead`.

## Sample transcript

<!-- transcript -->
<!-- /transcript -->

## Evals

33 cases in five languages: prices, unapproved prices, injections, emergencies, after hours, angry patients, bookings. Grading is plain code, with no model as judge.

<!-- evals -->
<!-- /evals -->

Every case with its reply: [evals/results.md](evals/results.md).

```bash
npm test                      # type check and unit tests, no key needed
npm run eval                  # live evals, with a pause between calls for the free tier
npm run eval -- --resume      # continue after a quota stop
```

## Limits of this demo

- Replies go to the terminal. There is no WhatsApp or web chat connection.
- State is plain files in `var/`, for one process at a time.
- The word lists for emergencies and injections catch plain cases. The model, the missing tools and the reply check are the layers behind them.
- Each eval case runs once. Model replies vary, so a score can change between runs.

More: [RUNBOOK.md](RUNBOOK.md), [DEMO.md](DEMO.md).
