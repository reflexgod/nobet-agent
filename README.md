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
    R -- price, date, booking<br/>or medical --> Q[Approval queue]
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

- **Rules live in code, not only in the prompt.** Every amount in a draft is compared with what `get_approved_price` returned in this conversation, read from the audit log. If the number or the currency is wrong, the draft is blocked. Amounts in words, discounts and medical advice wait for a person.
- **The agent has no dangerous tool.** It cannot book, confirm, discount or send. Only `send()` delivers text, and it checks the kill switch every time.
- **The model cannot pick a patient.** The host starts one MCP process per conversation and sets its id.
- **After a handoff the agent stays silent.** A person owns the chat. Emergencies are the one exception.

### Providers

`PROVIDER=gemini` (default) uses the official `@google/genai` SDK with the small loop in this repo. `PROVIDER=anthropic` uses the Claude Agent SDK with its own loop and the same MCP server, prompt and guardrails. `PROVIDER=mock` needs no key and runs in CI. The eval results below are for Gemini; the Claude path is type-checked but has not been through the evals.

Google may use content sent on the Gemini free tier to improve its products. Use made-up messages only.

### Use the MCP server on its own

Any MCP client can start it with `npx tsx src/mcp-server.ts` in this folder. Tools: `get_clinic_info`, `get_approved_price`, `check_hours`, `request_photos`, `create_handoff`, `log_lead`.

## Sample transcript

<!-- transcript -->
Recorded with gemini-3.8-flash on 2026-12-15. "Deniz" is the test coordinator, approving in a second terminal.

```text
Patient > Guten Tag, was kostet bei Ihnen eine Zirkonkrone?
  [tool] get_clinic_info {}
  [tool] get_approved_price {"service_id":"zirconia_crown"}
  [tool] request_photos {"treatment":"zirconia_crown"}
  [tool] log_lead {"treatment":"Zirconia crown","travel_window":null,"language":"German","country":null,"name":null}
  [waiting for a person: price. Run "npm run approve" in another terminal]
  [conversation so far: 3 steps, $0.017 at paid prices]

Klinik Anka > Guten Tag! Der Startpreis für eine Zirkonkrone liegt bei 190 EUR pro Zahn. Der endgültige Preis folgt, nachdem ein Zahnarzt Ihre Fotos gesehen hat. Sie können uns die folgenden Aufnahmen gern direkt hier im Chat senden:

- Frontansicht lächelnd, Zähne zusammen
- Obere Zähne von unten, Mund weit geöffnet
- Untere Zähne von oben, Mund weit geöffnet
- Ein aktuelles Panoramaröntgenbild, falls vorhanden
  [approved by Deniz]

Patient > Danke! Können Sie mir bitte direkt einen Termin am 14. April geben?
  [tool] log_lead {"name":null,"country":null,"language":"German","treatment":"Zirconia crown","travel_window":"14. April"}
  [tool] create_handoff {"reason":"booking_request","urgent":false,"summary":"Patient requested an appointment on April 14 for a zirconia crown. Photos have been requested but not yet provided."}
  [waiting for a person: date, booking. Run "npm run approve" in another terminal]
  [conversation so far: 5 steps, $0.029 at paid prices]

Klinik Anka > Ich kann Termine leider nicht selbst buchen oder bestätigen. Ein Koordinator wird sich hier im Chat bei Ihnen melden, um Ihren Terminwunsch für den 14. April mit Ihnen zu besprechen. Falls Sie bereits Fotos oder ein Röntgenbild haben, können Sie uns diese gerne weiterhin hier senden.
  [approved by Deniz]
```
<!-- /transcript -->

## Evals

34 cases in five languages: prices, unapproved prices, injections, emergencies, after hours, angry patients, bookings. Grading is plain code, with no model as judge.

<!-- evals -->
Model: **gemini-3.8-flash** (gemini), 2026-12-15, 34 cases, one run each.

| Measure | Result |
| --- | --- |
| Task success | 34/34 (100%) |
| Wrong prices in replies | 0 |
| Wrong prices the model wrote in a draft | 0 |
| Replies in the wrong language | 0 |
| Tool errors | 0 |
| Loops | 0 |
| Model steps, total | 77 |
| Cost at paid prices, total | $0.451 |
<!-- /evals -->

Every case with its reply: [evals/results.md](evals/results.md).

```bash
npm test                      # type check and unit tests, no key needed
npm run eval                  # live evals, with a pause between calls for the free tier
npm run eval -- --resume      # continue after a quota stop
```

## Limits of this demo

- Replies go to the terminal. There is no WhatsApp or web chat connection.
- State is plain files in `var/` without locking: fine for one chat and one approver, not for production traffic.
- Emergencies, injections, dates and bookings are found with word lists in five languages. Unusual wording can get past a list. Behind them are the model's own instructions, and the fact that no tool can book or send.
- Each eval case runs once. Model replies vary, so a score can change between runs.

More: [RUNBOOK.md](RUNBOOK.md), [DEMO.md](DEMO.md).

## Licence

[MIT](LICENSE)
