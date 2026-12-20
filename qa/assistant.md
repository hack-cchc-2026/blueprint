# Assistant verification with the configured AI

These opt-in checks consume AI quota. Run from the repository root with Node 22 or later, Playwright and its Chromium browser installed. Set `QA_PLAYWRIGHT` to the absolute path of Playwright's `index.mjs` if installed outside the workspace.

## Public demo

```sh
node qa/assistant-check.mjs https://dextraba.cl
node qa/assistant-check.mjs https://dextraba.cl 'auditor/|litoral/'
node qa/assistant-check.mjs https://dextraba.cl 'hse_|planning_|weekly_|lookahead_|ask|classify'
```

The [scenario list](assistant-scenarios.mjs) must cover every operation in the generated assistant catalog. An optional regular expression filters `role/operation`. The runner signs in through the browser, checks the tenant and role returned by the application, exercises the floating assistant and signs out. It checks the AI planner response, visible result and selected parameters. Analysis and classification require a model response. It also tests a mobile auditor session, conversations with follow-up corrections and isolation between two companies.

Run both companies in the same invocation to check for overlapping project, user, contact and automation IDs. IDs stay in memory. The two administrators see a starter rule with the same name, so the suite verifies the record referenced by each deletion preview. The contact checks rely on the demo fixtures Héctor Morales (company-wide) and Patricio Salinas (CORD-01). If the fixtures change, verify their ownership before adjusting the scenarios.

The [browser guard](assistant-live.mjs) blocks business writes on the public demo and cancels previews. It admits reads, authentication, AI requests and non-persisting previews. Normal authentication and AI activity may produce audit records. Results distinguish an answer or preview from a permission denial, an inaccessible project, a missing record, a disallowed unit, an ineligible operation or an unavailable channel. A missing record verifies lookup behavior only. The lab supplies records for the corresponding success paths.

## Disposable confirmation tests

```sh
sh qa/assistant-lab.sh
sh qa/assistant-lab.sh 'correction|rule-edits|member-FIELD_CHIEF'
sh qa/assistant-lab.sh '^(hse|gantt-hse|linked-hse)$'
```

Use Docker Compose and a local `.env` with `OPENAI_API_KEY`. To use a separate file set `QA_ENV_FILE` to its absolute path. The lab uses `OPENAI_MODEL` or the app default. The script builds an isolated stack with a fresh database, a simulated ERP, simulated voice, email and WhatsApp, and no WhatsApp worker. It uses loopback port 55588 and removes the stack on exit. Run it separately from other Compose suites on hosts with limited Docker network capacity.

The [workflows](assistant-workflows.mjs) exercise confirmations with a one-use request guard, check saved responses and reread selected records through the assistant. They cover projects, users and assignments, warehouse movements, dispatch, planning, safety alerts, files, calls, contacts, notifications, automation rules and missions. Generated accounts cover the remaining job roles, including a second browser session whose permission is revoked between preview and confirmation. [Synthetic fixtures](assistant-fixtures.cjs) provide a protected attachment and an in-progress call. The lab does not test delivery to a real phone or mailbox.

The HSE workflows cover an informational alert, an incident linked to a Gantt constraint and a checklist incident. They check the assigned user's acknowledgement, a previously reviewed publication blocked at confirmation, the auditor's status and priority answers, denied sign-offs, reopening and release by authorized roles. The public demo cancels every proposed change. It can lack the specific tasks used for link previews, so use the lab to verify the saved links and follow-up actions.

## Editing the catalog

After changing a client tool schema, run `(cd front && node scripts/assistant-catalog.mjs)` and update the corresponding scenarios. Run the frontend and backend tests and type checks before repeating the real-provider suites. The standard offline regression remains separate and uses no paid model.
