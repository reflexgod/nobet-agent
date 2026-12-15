# Runbook

## Switch it off

| How | Command | Takes effect |
| --- | --- | --- |
| File, no restart | `touch KILL_SWITCH` in the project folder (PowerShell: `ni KILL_SWITCH`) | At the next send |
| Setting | `NOBET_KILL_SWITCH=1` in `.env` | After a restart |

While it is on, nothing is sent: no model replies, approved replies or emergency messages. **So a person must watch incoming chats.** New chats are recorded as handoffs, and waiting replies stay in the queue. A reply that was being written goes to the queue.

To switch on again, delete the file or set the value to 0. Chats that were handed off stay with the coordinator.

## What it can do

- Answer from the clinic's facts and FAQ, in the patient's language
- Quote an approved starting price, after a person approves the reply
- Compare clinic time with the patient's time
- Ask for photos, save the enquiry, hand the chat to a coordinator

## What it can't do

- Book, hold, change or confirm an appointment
- Send an amount that is not on the price list
- Offer a discount or give medical advice without a person reading it first
- Read files, run commands or open web pages
- Send anything while the kill switch is on

## Who approves what

| Reply | Who decides |
| --- | --- |
| Contains a price, discount, date, booking or medical wording | Coordinator, in `npm run approve`: approve, edit or reject |
| Plain reply, such as asking for photos | Sent automatically |
| Contains an amount the price tool did not return, or not in euros | Blocked. Patient gets the safe default, coordinator gets the chat |
| Fixed emergency and safe-default messages | Sent automatically. Wording in `src/language.ts`, approved in advance |
| Change to the price list | Clinic manager, in `data/klinik-anka.json` |

The check is strict on purpose. Opening hours that name a weekday also wait for a person.

## When something happens

| Event | What the system does | What a person does |
| --- | --- | --- |
| Emergency words | Sends the emergency message, creates an urgent handoff | Contact the patient now |
| Injection attempt | Model is not called, safe default, handoff | Read the chat, answer if it is a real patient |
| Model error, timeout or limit | Safe default, handoff | Answer the patient. If it repeats, check the key and quota |
| Wrong price got through | - | Kill switch on, correct the patient, add the case to `evals/cases.ts` |
| Draft rejected | Nothing is sent, handoff | Answer the patient |

After a handoff the agent stays silent in that chat, except for emergencies. This demo has no way to give a chat back to the agent.

## Limits

Per conversation: 20 steps and $0.50 (`NOBET_MAX_STEPS`, `NOBET_MAX_USD`). Per message: 8 steps and 3 minutes. The third identical tool call stops the run. The cost is checked before each model call, so the last call can go slightly over.

Gemini costs are counted at paid prices, also on the free tier. A model without a price in `src/models/gemini.ts` is refused.

## Records

All in `var/`, which git ignores:

| File | Content |
| --- | --- |
| `audit.jsonl` | Every tool call and every human decision: time, conversation, input, result |
| `handoffs.jsonl` | Chats for a coordinator, with the reason |
| `outbox.jsonl` | Everything that was sent, and who approved it |
| `queue/` | Replies waiting, sent and rejected |
| `leads/` | One enquiry per conversation |
| `photo_requests.jsonl` | Photo requests, one per conversation |

These files can hold patient names and health details. Real use needs access control, a retention period and a paid model plan whose terms fit patient data.

## Before a change goes live

1. `npm test`
2. `npm run eval`, and read every failed case
3. Keep wrong prices in replies at 0

Keys are only in `.env`. If one leaks, delete it at the provider first, then create a new one.
