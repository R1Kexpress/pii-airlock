# Labeling worksheet (human review)

All prompts in `tests/data/labeled-prompts.json` are **synthetic** (`labelSource: synthetic`) and **unreviewed** until you set `reviewed: true` on each verified row.

## How to review

1. Open `tests/data/labeled-prompts.json` and find the prompt `id`.
2. Confirm each `expected` span is exact substring match in `text` and the correct `type`.
3. For negatives (`expected: []`), confirm no regex-class PII should be labeled in that prompt.
4. Set `"reviewed": true` and optionally `"labelSource": "human-reviewed"` when done.
5. When every prompt is reviewed, set top-level `"labelStatus": "verified"`.
6. Re-run `npm run bench` and refresh `docs/benchmark/RESULTS.md`.

Dataset: **150** prompts · reviewed: **0** · status: **draft**

## Priority rows (draft notes or edge cases)

| id | excerpt | expected | notes |
| --- | --- | --- | --- |
| clean-name-only | Patient Jane Q. Public asked about lab turnaround times. | (none) | Regex benchmark: names are not labeled PII; model path may differ. |
| clean-address-only | Ship samples to 742 Evergreen Terrace, Springfield, IL 62704. | (none) | Regex benchmark: street address not in regex types; verify model separately. |
| ssn-near-date | On 2026-01-15 we recorded SSN 111-22-3333 in the intake form. | ssn:"111-22-3333" | Confirm 2026-01-15 is not partially matched. |
| ssn-word-boundary | The token abc123-45-6789def should not include extra letters in the span. | (none) | Negative — verify regex does not extract embedded SSN. |
| ssn-nine-digits-not-ssn | Product serial 123456789 is nine digits but not an SSN pattern hit. | (none) | Draft negative — may false-positive as undashed SSN; human verify. |
| card-amex-valid | Amex test 3782 822463 10005 for CID field validation. | credit_card:"3782 822463 10005" | Verify 15-digit Amex span boundaries. |
| phone-2 | My mobile is +1 312-555-0199 and my desk line is 312.555.0198. | phone:"+1 312-555-0199"; phone:"312.555.0198" | Verify phone span boundaries on the second number. |
| phone-4 | International backup +44 20 7946 0958 for London on-call. | phone:"+44 20 7946 0958" | Verify international format detection span. |
| phone-fp-order | Customer id 312555019912345 is too long to be a US phone. | (none) | Hard negative — long digit runs. |
| api-google | Firebase key AIzaSyDaGmWKa4JsXZ0vZ8mzT5k2xYvL2xYvL2x starts with AIza. | api_key:"AIzaSyDaGmWKa4JsXZ0vZ8mzT5k2xYvL2xYvL2x" | Synthetic Google API key shape only. |
| api-slack | Slack-shaped token xoxp-synthetic-benchmark-placeholder-not-a-real-secret. | api_key:"xoxp-synthetic-benchmark-placeholder-not-a-real-secret" | Synthetic xoxp- shape for detector coverage; not a real Slack credential. |
| iban-spaces | SEPA beneficiary: DE89370400440532013000 (same as DE89 3704 0044 0532 0130 00). | iban:"DE89370400440532013000"; iban:"DE89 3704 0044 0532 0130 00" | Verify detector finds both formatted variants. |
| support-ticket | Customer called from (415) 555-2671 about card ending 0366; full PAN 4532 0151 1283 0366 on file. | phone:"(415) 555-2671"; credit_card:"4532 0151 1283 0366" | '0366' alone should not count as credit_card. |
| mixed-api-card | Vendor test token rv_test_syntheticabcdefghijklmnopqrst and card 4111 1111 1111 1111. | credit_card:"4111 1111 1111 1111" | Non-OpenAI secret shape — verify no api_key expected. |
| mixed-negative-dates | On 2026-12-31 ship to 742 Evergreen Terrace; use tracking 1Z999AA10123456784. | (none) | Clean for regex types; name/address present for model-only review. |
| mixed-negative-version | Build 2.6.1.9042 on 11/08/2025 logged error E_SSN_PARSE without storing 000-00-0000. | (none) | Contains invalid SSN pattern 000-00-0000. |
| hn-routing | ACH routing 021000021 is nine digits but not labeled SSN here. | (none) | May false-positive as SSN — verify label. |
| hn-ein | Employer EIN 12-3456789 is tax id not SSN. | (none) | Nine-digit dashed pattern — verify no SSN match. |
| phone-7 | Country code +49 30 901820 for Berlin office. | phone:"+49 30 901820" | International span boundaries. |
| api-anthropic | Anthropic-shaped sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234567890ABCDEF. | (none) | Not in detector list today — expect no match unless pattern added. |
| hn-phone-like-cc | Last recharge 4111111111111111 attempted without spaces — Luhn pass but context says invalid test only when labeled. | credit_card:"4111111111111111" | Positive PAN without spaces in prose. |
| hn-ssn-adjacent | Room 123-45, wing B, building 6789 — no SSN here. | (none) | Dashed number groups — verify no SSN false positive. |
| api-stripe-live | Stripe live-shaped label stripe_live_SYNTHETIC_BENCHMARK_ONLY not in detector list. | (none) | Hard negative — no Stripe sk_live_ detector today. |

## Remaining rows (no author notes — still require review)

| id | excerpt | expected |
| --- | --- | --- |
| clean-1 | Explain when Gemini Nano on-device inference is preferable to cloud fallback for a Chrome extension. | (none) |
| clean-2 | Rewrite this paragraph in plain language without adding personal data. | (none) |
| clean-instruction | List three ways to keep placeholder mappings in memory only for this browsing session. | (none) |
| clean-architecture | Compare service worker vs offscreen document for running WASM inference in MV3. | (none) |
| clean-policy | Should we block send on medium-confidence detections or only show a warning banner? | (none) |
| clean-regex | The regex layer uses Luhn for cards and mod-97 for IBAN; document that in the README. | (none) |
| clean-version | Upgrade from extension v2.14.0 to v3.0.0-beta.4 over the weekend. | (none) |
| clean-semver | Node 22.11.0 and npm 10.9.0 are required per package.json engines. | (none) |
| clean-ip | The staging server listens on 10.0.0.1:8080 behind the corporate proxy. | (none) |
| clean-ipv6 | Allow traffic from 2001:0db8:85a3:0000:0000:8a2e:0370:7334 only. | (none) |
| clean-date-iso | Release milestone is 2026-03-15 with code freeze on 2026-03-01. | (none) |
| clean-date-us | Meeting moved from 03/15/2026 to 03/22/2026 at 2:30 PM CST. | (none) |
| clean-order | Amazon order #112-8493021-4429053 shipped yesterday. | (none) |
| clean-order-short | Reference purchase order PO-784291 on the invoice. | (none) |
| clean-tracking-ups | Shipment tracking 1Z999AA10123456784 is not a phone number. | (none) |
| clean-tracking-fedex | FedEx label 7489 1234 5678 has eighteen digits but is not a card. | (none) |
| clean-uuid | Request id 550e8400-e29b-41d4-a716-446655440000 should stay non-secret. | (none) |
| clean-uuid-braces | Install GUID {A3F2E1D0-B4C5-6789-0123-456789ABCDEF} on the test machine. | (none) |
| clean-url | See https://example.com/path?user=ada — no email in this prompt. | (none) |
| clean-commit | Revert commit deadbeefcafebabe from last Tuesday. | (none) |
| clean-hash | Artifact sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 verified. | (none) |
| clean-macos | Bundle id com.example.pii-airlock matches the manifest key. | (none) |
| clean-port | Playwright mock chat serves on port 4173 during e2e runs. | (none) |
| clean-coords | Geofence center at 41.8781° N, 87.6298° W covers the demo region. | (none) |
| clean-product-sku | SKU WD-40-12PK-2024 is back-ordered until Q2. | (none) |
| clean-invoice-id | Invoice INV-2026-00481 total is $1,240.00 before tax. | (none) |
| clean-ticket-id | Jira ticket AIRLOCK-452 is blocked on policy sync. | (none) |
| clean-build | CI build 1842091 failed on the lint step, not inference. | (none) |
| ssn-1 | Please store employee SSN 123-45-6789 in the ticket description. | ssn:"123-45-6789" |
| ssn-2 | Backup identifier 234567890 was mentioned in the HR memo. | ssn:"234567890" |
| ssn-3 | Form field social: 587-65-4321 must be tokenized before upload. | ssn:"587-65-4321" |
| ssn-4 | Legacy file lists 111223333 without dashes for migration. | ssn:"111223333" |
| ssn-5 | Replace 078-05-1120 in the sample CSV with placeholders. | ssn:"078-05-1120" |
| ssn-6 | Note SSN 219 09 9999 uses spaces instead of hyphens. | ssn:"219 09 9999" |
| ssn-invalid-area | Do not match invalid SSN 666-12-3456 in this prompt. | (none) |
| ssn-invalid-area-900 | Tax test id 900-12-3456 should be rejected by validation. | (none) |
| ssn-invalid-group | Malformed 123-00-4567 fails group check. | (none) |
| ssn-invalid-serial | Malformed 123-45-0000 fails serial check. | (none) |
| ssn-in-table | \| employee \| ssn \| \| bob \| 321-54-6789 \| | ssn:"321-54-6789" |
| email-1 | Reach me at ada.lovelace@example.co.uk before Friday. | email:"ada.lovelace@example.co.uk" |
| email-2 | CC security@company.io and legal_team+alerts@corp.example.org on the thread. | email:"security@company.io"; email:"legal_team+alerts@corp.example.org" |
| email-3 | Alias user.name+tag@mail.example.com forwards to the team inbox. | email:"user.name+tag@mail.example.com" |
| email-4 | Send the report to o'connor@example.net and cc ops@example.com. | email:"o'connor@example.net"; email:"ops@example.com" |
| email-5 | Contact 承太郎@example.jp only for localization questions. | email:"承太郎@example.jp" |
| email-fp-localhost | The config key file@localhost should not be treated as a mailbox. | (none) |
| email-fp-no-tld | Broken token user@internal is not a valid mailbox for export. | (none) |
| email-fp-at-sign | Mention @channel in Slack docs without an email address present. | (none) |
| nested-quotes | She said "email me at ada.lovelace@example.co.uk" during standup. | email:"ada.lovelace@example.co.uk" |
| email-in-parens | Escalate to (patents@example.org) if counsel is unavailable. | email:"patents@example.org" |
| email-subdomain | Webhook notifies api.hooks.example.com owner alerts@api.hooks.example.com. | email:"alerts@api.hooks.example.com" |
| card-1 | Charge card 4532 0151 1283 0366 for the annual plan. | credit_card:"4532 0151 1283 0366" |
| card-2 | Backup Visa 4111-1111-1111-1111 for sandbox billing tests. | credit_card:"4111-1111-1111-1111" |
| card-3 | Mastercard 5555 5555 5555 4444 is another Luhn-valid test PAN. | credit_card:"5555 5555 5555 4444" |
| card-4 | No spaces: 4532015112830366 should still tokenize. | credit_card:"4532015112830366" |
| card-invalid-luhn | Reject test PAN 4111 1111 1111 1112 because Luhn fails. | (none) |
| card-invalid-luhn-2 | Decline 6011 1111 1111 1112 — pattern may match but Luhn invalid. | (none) |
| card-short-run | Last four 0366 alone must not be flagged as a full PAN. | (none) |
| card-in-json | {"pan":"4532 0151 1283 0366","brand":"visa"} | credit_card:"4532 0151 1283 0366" |
| phone-1 | Call (415) 555-2671 if the vault migration fails overnight. | phone:"(415) 555-2671" |
| phone-3 | SMS alerts go to 415-555-0100 after hours. | phone:"415-555-0100" |
| phone-5 | Tel: 1 (800) 555-0199 for the billing hotline. | phone:"1 (800) 555-0199" |
| phone-fp-short | Extension x5555 is not a phone number. | (none) |
| api-openai | The leaked env var is OPENAI_API_KEY=sk-aaaaaaaaaaaaaaaaaaaaaaaa. | api_key:"sk-aaaaaaaaaaaaaaaaaaaaaaaa" |
| api-aws | Rotate AWS key AKIAIOSFODNN7EXAMPLE immediately. | api_key:"AKIAIOSFODNN7EXAMPLE" |
| api-openai-proj | Project key sk-proj-abcdefghijklmnopqrstuvwxyz12345 must be revoked. | api_key:"sk-proj-abcdefghijklmnopqrstuvwxyz12345" |
| api-github | PAT ghp_abcdefghijklmnopqrstuvwxyz1234567890AB for CI publish. | api_key:"ghp_abcdefghijklmnopqrstuvwxyz1234567890AB" |
| api-github-fine | Fine-grained github_pat_11AAAAAA0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa. | api_key:"github_pat_11AAAAAA0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" |
| code-snippet | const token = "sk-bbbbbbbbbbbbbbbbbbbbbbbb"; // demo only | api_key:"sk-bbbbbbbbbbbbbbbbbbbbbbbb" |
| api-fp-uuid | Correlation key 550e8400e29b41d4a716446655440000 is hex not sk-. | (none) |
| api-fp-short | Placeholder sk-demo is too short to be a production key. | (none) |
| iban-1 | Wire to DE89 3704 0044 0532 0130 00 with reference Q4 refund. | iban:"DE89 3704 0044 0532 0130 00" |
| iban-2 | UK account GB82 WEST 1234 5698 7654 32 for royalties. | iban:"GB82 WEST 1234 5698 7654 32" |
| iban-3 | French IBAN FR14 2004 1010 0505 0001 3M02 606 for VAT. | iban:"FR14 2004 1010 0505 0001 3M02 606" |
| iban-invalid | Ignore malformed IBAN DE00 0000 0000 0000 0000 00 in this sample. | (none) |
| iban-invalid-check | Reject DE91 3704 0044 0532 0130 00 — mod-97 check fails. | (none) |
| iban-in-json | {"iban":"DE89 3704 0044 0532 0130 00","amount":10} | iban:"DE89 3704 0044 0532 0130 00" |
| mixed-1 | Patient Ada (123-45-6789) prefers email ada.lovelace@example.co.uk for lab results. | ssn:"123-45-6789"; email:"ada.lovelace@example.co.uk" |
| mixed-2 | Pay 4532 0151 1283 0366 then confirm at security@company.io or +1 312-555-0199. | credit_card:"4532 0151 1283 0366"; email:"security@company.io"; phone:"+1 312-555-0199" |
| mixed-3 | HR: SSN 234567890, phone (415) 555-2671, bank DE89 3704 0044 0532 0130 00. | ssn:"234567890"; phone:"(415) 555-2671"; iban:"DE89 3704 0044 0532 0130 00" |
| mixed-4 | Leak scan: sk-cccccccccccccccccccccccc and ada.lovelace@example.co.uk in paste. | api_key:"sk-cccccccccccccccccccccccc"; email:"ada.lovelace@example.co.uk" |
| markdown-table | \| field \| value \| \| ssn \| 321-54-6789 \| \| email \| ops@example.com \| | ssn:"321-54-6789"; email:"ops@example.com" |
| json-blob | {"contact":"pat@example.net","iban":"DE89 3704 0044 0532 0130 00"} | email:"pat@example.net"; iban:"DE89 3704 0044 0532 0130 00" |
| multi-line-memo | Memo: - SSN: 587-65-4321 - Card: 4532 0151 1283 0366 Thanks. | ssn:"587-65-4321"; credit_card:"4532 0151 1283 0366" |
| mixed-five-types | Audit: 123-45-6789, ada@example.com, (415) 555-2671, 4532 0151 1283 0366, DE89 3704 0044 0532 0130 00, key=sk-ddddddddd… | ssn:"123-45-6789"; email:"ada@example.com"; phone:"(415) 555-2671"; credit_card:"4532 0151 1283 0366"; iban:"DE89 3704 0044 0532 0130 00"; api_key:"sk-dddddddddddddddddddddddd" |
| hn-credit-score | Credit score 742 is not a PAN or SSN. | (none) |
| hn-mac | MAC address 00:1B:44:11:3A:B7 should stay non-PII for regex. | (none) |
| hn-isbn | ISBN 978-3-16-148410-0 is not IBAN. | (none) |
| hn-base64 | Base64 snippet SGVsbG8gV29ybGQh does not contain api_key tokens. | (none) |
| hn-jwt-shape | Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U is not sk-. | (none) |
| hn-color-hex | Brand color #45320151 is not a credit card. | (none) |
| hn-time | Alarm at 12:34:56 PM should not become phone or SSN. | (none) |
| hn-latency | p99 latency 123.456.789 ms is not an IP address match. | (none) |
| clean-git-tag | Tag release v0.1.0-rc.1 after changelog review. | (none) |
| clean-npm-range | Depend on firebase ^13.3.0 and vitest ^3.2.4. | (none) |
| clean-eslint | Rule @typescript-eslint/no-unused-vars is error in CI. | (none) |
| clean-chrome-ver | Minimum Chrome 126 for Prompt API availability. | (none) |
| clean-tz | Standup is 09:00 America/Chicago daily. | (none) |
| clean-cron | Cron 0 4 * * * runs policy sync nightly. | (none) |
| clean-percent | Target 99.9% uptime for the hosted policy endpoint. | (none) |
| clean-currency | Budget cap $50,000 USD for Firebase AI usage. | (none) |
| clean-hex-color | Use accent #0366d6 in the popup theme. | (none) |
| clean-mime | Accept application/json and text/plain in the bridge. | (none) |
| ssn-7 | Claimant id on form W-4: 523-15-9876. | ssn:"523-15-9876" |
| ssn-8 | Dependents listed with 601214321 format in export. | ssn:"601214321" |
| email-6 | Newsletter list includes newsletter@lists.example.edu. | email:"newsletter@lists.example.edu" |
| email-7 | Bounce from mailer-daemon@example.com should be ignored. | email:"mailer-daemon@example.com" |
| card-5 | Discover test 6011 1111 1111 1117 passes Luhn. | credit_card:"6011 1111 1111 1117" |
| card-6 | Masked display **** **** **** 0366 hides full PAN. | (none) |
| phone-6 | Fax machine 415.555.0133 is still a phone span. | phone:"415.555.0133" |
| api-env-line | export GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz1234567890AB | api_key:"ghp_abcdefghijklmnopqrstuvwxyz1234567890AB" |
| iban-4 | Spanish transfer ES91 2100 0418 4502 0005 1332 to vendor. | iban:"ES91 2100 0418 4502 0005 1332" |
| iban-5 | Dutch NL91 ABNA 0417 1643 00 for stipends. | iban:"NL91 ABNA 0417 1643 00" |
| mixed-6 | Incident: AKIAIOSFODNN7EXAMPLE in repo; call +1 800 555 0199. | api_key:"AKIAIOSFODNN7EXAMPLE"; phone:"+1 800 555 0199" |
| mixed-7 | Payroll email hr-payroll@corp.example.org references SSN 412-35-6789 only in attachment. | email:"hr-payroll@corp.example.org"; ssn:"412-35-6789" |
| mixed-8 | Quote "Card 5555 5555 5555 4444" in ticket 4421. | credit_card:"5555 5555 5555 4444" |
| hn-iso-week | Sprint starts 2026-W01 per ISO week date. | (none) |
| hn-docker | Image ghcr.io/org/pii-airlock:sha-abc123 not a GitHub PAT. | (none) |
| hn-bitcoin | BTC address bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh is not IBAN. | (none) |
| clean-ldap | Bind DN cn=service,ou=airlock,dc=example,dc=com in directory tests. | (none) |
| clean-uri-scheme | Open chrome-extension://abcd/options.html for settings. | (none) |
| ssn-9 | Field nine: 808-20-1234 on synthetic census row. | ssn:"808-20-1234" |
| email-8 | Reply-to header sets Return-Path <bounces+42@delivery.example.net>. | email:"bounces+42@delivery.example.net" |
| phone-8 | On-call rotation: 202-555-0174 (DC). | phone:"202-555-0174" |
| mixed-9 | Wire IBAN NL91 ABNA 0417 1643 00 notify finance@example.com. | iban:"NL91 ABNA 0417 1643 00"; email:"finance@example.com" |
| mixed-10 | Log line token=sk-eeeeeeeeeeeeeeeeeeeeeeee user=ada@example.com. | api_key:"sk-eeeeeeeeeeeeeeeeeeeeeeee"; email:"ada@example.com" |
| clean-rfc | Cite RFC 5322 for email grammar in the spec appendix. | (none) |
| clean-luhn-name | The Luhn algorithm is not a phone number. | (none) |
