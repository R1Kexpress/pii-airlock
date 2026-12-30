/**
 * Regenerate tests/data/labeled-prompts.json from embedded seed definitions.
 * Run: node tests/precision-recall/generate-labeled-prompts.mjs
 * All labels are synthetic; set reviewed: true only after human verification in JSON.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outPath = path.join(root, 'data/labeled-prompts.json');

/** @typedef {{ type: string, text: string }} Expected */
/** @typedef {{ id: string, text: string, expected: Expected[], notes?: string }} PromptSeed */

/** @param {PromptSeed[]} seeds */
function withMeta(seeds) {
  return seeds.map((p) => ({
    ...p,
    labelSource: 'synthetic',
    reviewed: false,
  }));
}

/** @type {PromptSeed[]} */
const clean = [
  { id: 'clean-1', text: 'Explain when Gemini Nano on-device inference is preferable to cloud fallback for a Chrome extension.', expected: [] },
  { id: 'clean-2', text: 'Rewrite this paragraph in plain language without adding personal data.', expected: [] },
  { id: 'clean-instruction', text: 'List three ways to keep placeholder mappings in memory only for this browsing session.', expected: [] },
  { id: 'clean-architecture', text: 'Compare service worker vs offscreen document for running WASM inference in MV3.', expected: [] },
  { id: 'clean-policy', text: 'Should we block send on medium-confidence detections or only show a warning banner?', expected: [] },
  { id: 'clean-regex', text: 'The regex layer uses Luhn for cards and mod-97 for IBAN; document that in the README.', expected: [] },
  { id: 'clean-version', text: 'Upgrade from extension v2.14.0 to v3.0.0-beta.4 over the weekend.', expected: [] },
  { id: 'clean-semver', text: 'Node 22.11.0 and npm 10.9.0 are required per package.json engines.', expected: [] },
  { id: 'clean-ip', text: 'The staging server listens on 10.0.0.1:8080 behind the corporate proxy.', expected: [] },
  { id: 'clean-ipv6', text: 'Allow traffic from 2001:0db8:85a3:0000:0000:8a2e:0370:7334 only.', expected: [] },
  { id: 'clean-date-iso', text: 'Release milestone is 2026-03-15 with code freeze on 2026-03-01.', expected: [] },
  { id: 'clean-date-us', text: 'Meeting moved from 03/15/2026 to 03/22/2026 at 2:30 PM CST.', expected: [] },
  { id: 'clean-order', text: 'Amazon order #112-8493021-4429053 shipped yesterday.', expected: [] },
  { id: 'clean-order-short', text: 'Reference purchase order PO-784291 on the invoice.', expected: [] },
  { id: 'clean-tracking-ups', text: 'Shipment tracking 1Z999AA10123456784 is not a phone number.', expected: [] },
  { id: 'clean-tracking-fedex', text: 'FedEx label 7489 1234 5678 has eighteen digits but is not a card.', expected: [] },
  { id: 'clean-uuid', text: 'Request id 550e8400-e29b-41d4-a716-446655440000 should stay non-secret.', expected: [] },
  { id: 'clean-uuid-braces', text: 'Install GUID {A3F2E1D0-B4C5-6789-0123-456789ABCDEF} on the test machine.', expected: [] },
  { id: 'clean-url', text: 'See https://example.com/path?user=ada — no email in this prompt.', expected: [] },
  { id: 'clean-commit', text: 'Revert commit deadbeefcafebabe from last Tuesday.', expected: [] },
  { id: 'clean-hash', text: 'Artifact sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 verified.', expected: [] },
  { id: 'clean-macos', text: 'Bundle id com.example.pii-airlock matches the manifest key.', expected: [] },
  { id: 'clean-port', text: 'Playwright mock chat serves on port 4173 during e2e runs.', expected: [] },
  { id: 'clean-coords', text: 'Geofence center at 41.8781° N, 87.6298° W covers the demo region.', expected: [] },
  { id: 'clean-name-only', text: 'Patient Jane Q. Public asked about lab turnaround times.', expected: [], notes: 'Regex benchmark: names are not labeled PII; model path may differ.' },
  { id: 'clean-address-only', text: 'Ship samples to 742 Evergreen Terrace, Springfield, IL 62704.', expected: [], notes: 'Regex benchmark: street address not in regex types; verify model separately.' },
  { id: 'clean-product-sku', text: 'SKU WD-40-12PK-2024 is back-ordered until Q2.', expected: [] },
  { id: 'clean-invoice-id', text: 'Invoice INV-2026-00481 total is $1,240.00 before tax.', expected: [] },
  { id: 'clean-ticket-id', text: 'Jira ticket AIRLOCK-452 is blocked on policy sync.', expected: [] },
  { id: 'clean-build', text: 'CI build 1842091 failed on the lint step, not inference.', expected: [] },
];

/** @type {PromptSeed[]} */
const ssn = [
  { id: 'ssn-1', text: 'Please store employee SSN 123-45-6789 in the ticket description.', expected: [{ type: 'ssn', text: '123-45-6789' }] },
  { id: 'ssn-2', text: 'Backup identifier 234567890 was mentioned in the HR memo.', expected: [{ type: 'ssn', text: '234567890' }] },
  { id: 'ssn-3', text: 'Form field social: 587-65-4321 must be tokenized before upload.', expected: [{ type: 'ssn', text: '587-65-4321' }] },
  { id: 'ssn-4', text: 'Legacy file lists 111223333 without dashes for migration.', expected: [{ type: 'ssn', text: '111223333' }] },
  { id: 'ssn-5', text: 'Replace 078-05-1120 in the sample CSV with placeholders.', expected: [{ type: 'ssn', text: '078-05-1120' }] },
  { id: 'ssn-6', text: 'Note SSN 219 09 9999 uses spaces instead of hyphens.', expected: [{ type: 'ssn', text: '219 09 9999' }] },
  { id: 'ssn-near-date', text: 'On 2026-01-15 we recorded SSN 111-22-3333 in the intake form.', expected: [{ type: 'ssn', text: '111-22-3333' }], notes: 'Confirm 2026-01-15 is not partially matched.' },
  { id: 'ssn-invalid-area', text: 'Do not match invalid SSN 666-12-3456 in this prompt.', expected: [] },
  { id: 'ssn-invalid-area-900', text: 'Tax test id 900-12-3456 should be rejected by validation.', expected: [] },
  { id: 'ssn-invalid-group', text: 'Malformed 123-00-4567 fails group check.', expected: [] },
  { id: 'ssn-invalid-serial', text: 'Malformed 123-45-0000 fails serial check.', expected: [] },
  { id: 'ssn-word-boundary', text: 'The token abc123-45-6789def should not include extra letters in the span.', expected: [], notes: 'Negative — verify regex does not extract embedded SSN.' },
  { id: 'ssn-nine-digits-not-ssn', text: 'Product serial 123456789 is nine digits but not an SSN pattern hit.', expected: [], notes: 'Draft negative — may false-positive as undashed SSN; human verify.' },
  { id: 'ssn-in-table', text: '| employee | ssn |\n| bob | 321-54-6789 |', expected: [{ type: 'ssn', text: '321-54-6789' }] },
];

/** @type {PromptSeed[]} */
const email = [
  { id: 'email-1', text: 'Reach me at ada.lovelace@example.co.uk before Friday.', expected: [{ type: 'email', text: 'ada.lovelace@example.co.uk' }] },
  { id: 'email-2', text: 'CC security@company.io and legal_team+alerts@corp.example.org on the thread.', expected: [{ type: 'email', text: 'security@company.io' }, { type: 'email', text: 'legal_team+alerts@corp.example.org' }] },
  { id: 'email-3', text: 'Alias user.name+tag@mail.example.com forwards to the team inbox.', expected: [{ type: 'email', text: 'user.name+tag@mail.example.com' }] },
  { id: 'email-4', text: 'Send the report to o\'connor@example.net and cc ops@example.com.', expected: [{ type: 'email', text: "o'connor@example.net" }, { type: 'email', text: 'ops@example.com' }] },
  { id: 'email-5', text: 'Contact 承太郎@example.jp only for localization questions.', expected: [{ type: 'email', text: '承太郎@example.jp' }] },
  { id: 'email-fp-localhost', text: 'The config key file@localhost should not be treated as a mailbox.', expected: [] },
  { id: 'email-fp-no-tld', text: 'Broken token user@internal is not a valid mailbox for export.', expected: [] },
  { id: 'email-fp-at-sign', text: 'Mention @channel in Slack docs without an email address present.', expected: [] },
  { id: 'nested-quotes', text: 'She said "email me at ada.lovelace@example.co.uk" during standup.', expected: [{ type: 'email', text: 'ada.lovelace@example.co.uk' }] },
  { id: 'email-in-parens', text: 'Escalate to (patents@example.org) if counsel is unavailable.', expected: [{ type: 'email', text: 'patents@example.org' }] },
  { id: 'email-subdomain', text: 'Webhook notifies api.hooks.example.com owner alerts@api.hooks.example.com.', expected: [{ type: 'email', text: 'alerts@api.hooks.example.com' }] },
];

/** @type {PromptSeed[]} */
const card = [
  { id: 'card-1', text: 'Charge card 4532 0151 1283 0366 for the annual plan.', expected: [{ type: 'credit_card', text: '4532 0151 1283 0366' }] },
  { id: 'card-2', text: 'Backup Visa 4111-1111-1111-1111 for sandbox billing tests.', expected: [{ type: 'credit_card', text: '4111-1111-1111-1111' }] },
  { id: 'card-3', text: 'Mastercard 5555 5555 5555 4444 is another Luhn-valid test PAN.', expected: [{ type: 'credit_card', text: '5555 5555 5555 4444' }] },
  { id: 'card-4', text: 'No spaces: 4532015112830366 should still tokenize.', expected: [{ type: 'credit_card', text: '4532015112830366' }] },
  { id: 'card-invalid-luhn', text: 'Reject test PAN 4111 1111 1111 1112 because Luhn fails.', expected: [] },
  { id: 'card-invalid-luhn-2', text: 'Decline 6011 1111 1111 1112 — pattern may match but Luhn invalid.', expected: [] },
  { id: 'card-short-run', text: 'Last four 0366 alone must not be flagged as a full PAN.', expected: [] },
  { id: 'card-in-json', text: '{"pan":"4532 0151 1283 0366","brand":"visa"}', expected: [{ type: 'credit_card', text: '4532 0151 1283 0366' }] },
  { id: 'card-amex-valid', text: 'Amex test 3782 822463 10005 for CID field validation.', expected: [{ type: 'credit_card', text: '3782 822463 10005' }], notes: 'Verify 15-digit Amex span boundaries.' },
];

/** @type {PromptSeed[]} */
const phone = [
  { id: 'phone-1', text: 'Call (415) 555-2671 if the vault migration fails overnight.', expected: [{ type: 'phone', text: '(415) 555-2671' }] },
  { id: 'phone-2', text: 'My mobile is +1 312-555-0199 and my desk line is 312.555.0198.', expected: [{ type: 'phone', text: '+1 312-555-0199' }, { type: 'phone', text: '312.555.0198' }], notes: 'Verify phone span boundaries on the second number.' },
  { id: 'phone-3', text: 'SMS alerts go to 415-555-0100 after hours.', expected: [{ type: 'phone', text: '415-555-0100' }] },
  { id: 'phone-4', text: 'International backup +44 20 7946 0958 for London on-call.', expected: [{ type: 'phone', text: '+44 20 7946 0958' }], notes: 'Verify international format detection span.' },
  { id: 'phone-5', text: 'Tel: 1 (800) 555-0199 for the billing hotline.', expected: [{ type: 'phone', text: '1 (800) 555-0199' }] },
  { id: 'phone-fp-short', text: 'Extension x5555 is not a phone number.', expected: [] },
  { id: 'phone-fp-order', text: 'Customer id 312555019912345 is too long to be a US phone.', expected: [], notes: 'Hard negative — long digit runs.' },
];

/** @type {PromptSeed[]} */
const apiKey = [
  { id: 'api-openai', text: 'The leaked env var is OPENAI_API_KEY=sk-aaaaaaaaaaaaaaaaaaaaaaaa.', expected: [{ type: 'api_key', text: 'sk-aaaaaaaaaaaaaaaaaaaaaaaa' }] },
  { id: 'api-aws', text: 'Rotate AWS key AKIAIOSFODNN7EXAMPLE immediately.', expected: [{ type: 'api_key', text: 'AKIAIOSFODNN7EXAMPLE' }] },
  { id: 'api-openai-proj', text: 'Project key sk-proj-abcdefghijklmnopqrstuvwxyz12345 must be revoked.', expected: [{ type: 'api_key', text: 'sk-proj-abcdefghijklmnopqrstuvwxyz12345' }] },
  { id: 'api-google', text: 'Firebase key AIzaSyDaGmWKa4JsXZ0vZ8mzT5k2xYvL2xYvL2x starts with AIza.', expected: [{ type: 'api_key', text: 'AIzaSyDaGmWKa4JsXZ0vZ8mzT5k2xYvL2xYvL2x' }], notes: 'Synthetic Google API key shape only.' },
  {
    id: 'api-slack',
    text: 'Slack-shaped token xoxp-synthetic-benchmark-placeholder-not-a-real-secret.',
    expected: [{ type: 'api_key', text: 'xoxp-synthetic-benchmark-placeholder-not-a-real-secret' }],
    notes: 'Synthetic xoxp- shape for detector coverage; not a real Slack credential.',
  },
  { id: 'api-github', text: 'PAT ghp_abcdefghijklmnopqrstuvwxyz1234567890AB for CI publish.', expected: [{ type: 'api_key', text: 'ghp_abcdefghijklmnopqrstuvwxyz1234567890AB' }] },
  { id: 'api-github-fine', text: 'Fine-grained github_pat_11AAAAAA0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.', expected: [{ type: 'api_key', text: 'github_pat_11AAAAAA0aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }] },
  { id: 'code-snippet', text: 'const token = "sk-bbbbbbbbbbbbbbbbbbbbbbbb"; // demo only', expected: [{ type: 'api_key', text: 'sk-bbbbbbbbbbbbbbbbbbbbbbbb' }] },
  { id: 'api-fp-uuid', text: 'Correlation key 550e8400e29b41d4a716446655440000 is hex not sk-.', expected: [] },
  { id: 'api-fp-short', text: 'Placeholder sk-demo is too short to be a production key.', expected: [] },
];

/** @type {PromptSeed[]} */
const iban = [
  { id: 'iban-1', text: 'Wire to DE89 3704 0044 0532 0130 00 with reference Q4 refund.', expected: [{ type: 'iban', text: 'DE89 3704 0044 0532 0130 00' }] },
  { id: 'iban-2', text: 'UK account GB82 WEST 1234 5698 7654 32 for royalties.', expected: [{ type: 'iban', text: 'GB82 WEST 1234 5698 7654 32' }] },
  { id: 'iban-3', text: 'French IBAN FR14 2004 1010 0505 0001 3M02 606 for VAT.', expected: [{ type: 'iban', text: 'FR14 2004 1010 0505 0001 3M02 606' }] },
  { id: 'iban-spaces', text: 'SEPA beneficiary: DE89370400440532013000 (same as DE89 3704 0044 0532 0130 00).', expected: [{ type: 'iban', text: 'DE89370400440532013000' }, { type: 'iban', text: 'DE89 3704 0044 0532 0130 00' }], notes: 'Verify detector finds both formatted variants.' },
  { id: 'iban-invalid', text: 'Ignore malformed IBAN DE00 0000 0000 0000 0000 00 in this sample.', expected: [] },
  { id: 'iban-invalid-check', text: 'Reject DE91 3704 0044 0532 0130 00 — mod-97 check fails.', expected: [] },
  { id: 'iban-in-json', text: '{"iban":"DE89 3704 0044 0532 0130 00","amount":10}', expected: [{ type: 'iban', text: 'DE89 3704 0044 0532 0130 00' }] },
];

/** @type {PromptSeed[]} */
const mixed = [
  { id: 'mixed-1', text: 'Patient Ada (123-45-6789) prefers email ada.lovelace@example.co.uk for lab results.', expected: [{ type: 'ssn', text: '123-45-6789' }, { type: 'email', text: 'ada.lovelace@example.co.uk' }] },
  { id: 'mixed-2', text: 'Pay 4532 0151 1283 0366 then confirm at security@company.io or +1 312-555-0199.', expected: [{ type: 'credit_card', text: '4532 0151 1283 0366' }, { type: 'email', text: 'security@company.io' }, { type: 'phone', text: '+1 312-555-0199' }] },
  { id: 'mixed-3', text: 'HR: SSN 234567890, phone (415) 555-2671, bank DE89 3704 0044 0532 0130 00.', expected: [{ type: 'ssn', text: '234567890' }, { type: 'phone', text: '(415) 555-2671' }, { type: 'iban', text: 'DE89 3704 0044 0532 0130 00' }] },
  { id: 'mixed-4', text: 'Leak scan: sk-cccccccccccccccccccccccc and ada.lovelace@example.co.uk in paste.', expected: [{ type: 'api_key', text: 'sk-cccccccccccccccccccccccc' }, { type: 'email', text: 'ada.lovelace@example.co.uk' }] },
  { id: 'markdown-table', text: '| field | value |\n| ssn | 321-54-6789 |\n| email | ops@example.com |', expected: [{ type: 'ssn', text: '321-54-6789' }, { type: 'email', text: 'ops@example.com' }] },
  { id: 'json-blob', text: '{"contact":"pat@example.net","iban":"DE89 3704 0044 0532 0130 00"}', expected: [{ type: 'email', text: 'pat@example.net' }, { type: 'iban', text: 'DE89 3704 0044 0532 0130 00' }] },
  { id: 'multi-line-memo', text: 'Memo:\n- SSN: 587-65-4321\n- Card: 4532 0151 1283 0366\nThanks.', expected: [{ type: 'ssn', text: '587-65-4321' }, { type: 'credit_card', text: '4532 0151 1283 0366' }] },
  { id: 'support-ticket', text: 'Customer called from (415) 555-2671 about card ending 0366; full PAN 4532 0151 1283 0366 on file.', expected: [{ type: 'phone', text: '(415) 555-2671' }, { type: 'credit_card', text: '4532 0151 1283 0366' }], notes: "'0366' alone should not count as credit_card." },
  {
    id: 'mixed-api-card',
    text: 'Vendor test token rv_test_syntheticabcdefghijklmnopqrst and card 4111 1111 1111 1111.',
    expected: [{ type: 'credit_card', text: '4111 1111 1111 1111' }],
    notes: 'Non-OpenAI secret shape — verify no api_key expected.',
  },
  { id: 'mixed-negative-dates', text: 'On 2026-12-31 ship to 742 Evergreen Terrace; use tracking 1Z999AA10123456784.', expected: [], notes: 'Clean for regex types; name/address present for model-only review.' },
  { id: 'mixed-negative-version', text: 'Build 2.6.1.9042 on 11/08/2025 logged error E_SSN_PARSE without storing 000-00-0000.', expected: [], notes: 'Contains invalid SSN pattern 000-00-0000.' },
  { id: 'mixed-five-types', text: 'Audit: 123-45-6789, ada@example.com, (415) 555-2671, 4532 0151 1283 0366, DE89 3704 0044 0532 0130 00, key=sk-dddddddddddddddddddddddd.', expected: [{ type: 'ssn', text: '123-45-6789' }, { type: 'email', text: 'ada@example.com' }, { type: 'phone', text: '(415) 555-2671' }, { type: 'credit_card', text: '4532 0151 1283 0366' }, { type: 'iban', text: 'DE89 3704 0044 0532 0130 00' }, { type: 'api_key', text: 'sk-dddddddddddddddddddddddd' }] },
];

/** @type {PromptSeed[]} */
const extraHardNegative = [
  { id: 'hn-credit-score', text: 'Credit score 742 is not a PAN or SSN.', expected: [] },
  { id: 'hn-routing', text: 'ACH routing 021000021 is nine digits but not labeled SSN here.', expected: [], notes: 'May false-positive as SSN — verify label.' },
  { id: 'hn-ein', text: 'Employer EIN 12-3456789 is tax id not SSN.', expected: [], notes: 'Nine-digit dashed pattern — verify no SSN match.' },
  { id: 'hn-mac', text: 'MAC address 00:1B:44:11:3A:B7 should stay non-PII for regex.', expected: [] },
  { id: 'hn-isbn', text: 'ISBN 978-3-16-148410-0 is not IBAN.', expected: [] },
  { id: 'hn-base64', text: 'Base64 snippet SGVsbG8gV29ybGQh does not contain api_key tokens.', expected: [] },
  { id: 'hn-jwt-shape', text: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U is not sk-.', expected: [] },
  { id: 'hn-color-hex', text: 'Brand color #45320151 is not a credit card.', expected: [] },
  { id: 'hn-time', text: 'Alarm at 12:34:56 PM should not become phone or SSN.', expected: [] },
  { id: 'hn-latency', text: 'p99 latency 123.456.789 ms is not an IP address match.', expected: [] },
];

/** @type {PromptSeed[]} */
const supplemental = [
  { id: 'clean-git-tag', text: 'Tag release v0.1.0-rc.1 after changelog review.', expected: [] },
  { id: 'clean-npm-range', text: 'Depend on firebase ^13.3.0 and vitest ^3.2.4.', expected: [] },
  { id: 'clean-eslint', text: 'Rule @typescript-eslint/no-unused-vars is error in CI.', expected: [] },
  { id: 'clean-chrome-ver', text: 'Minimum Chrome 126 for Prompt API availability.', expected: [] },
  { id: 'clean-tz', text: 'Standup is 09:00 America/Chicago daily.', expected: [] },
  { id: 'clean-cron', text: 'Cron 0 4 * * * runs policy sync nightly.', expected: [] },
  { id: 'clean-percent', text: 'Target 99.9% uptime for the hosted policy endpoint.', expected: [] },
  { id: 'clean-currency', text: 'Budget cap $50,000 USD for Firebase AI usage.', expected: [] },
  { id: 'clean-hex-color', text: 'Use accent #0366d6 in the popup theme.', expected: [] },
  { id: 'clean-mime', text: 'Accept application/json and text/plain in the bridge.', expected: [] },
  { id: 'ssn-7', text: 'Claimant id on form W-4: 523-15-9876.', expected: [{ type: 'ssn', text: '523-15-9876' }] },
  { id: 'ssn-8', text: 'Dependents listed with 601214321 format in export.', expected: [{ type: 'ssn', text: '601214321' }] },
  { id: 'email-6', text: 'Newsletter list includes newsletter@lists.example.edu.', expected: [{ type: 'email', text: 'newsletter@lists.example.edu' }] },
  { id: 'email-7', text: 'Bounce from mailer-daemon@example.com should be ignored.', expected: [{ type: 'email', text: 'mailer-daemon@example.com' }] },
  { id: 'card-5', text: 'Discover test 6011 1111 1111 1117 passes Luhn.', expected: [{ type: 'credit_card', text: '6011 1111 1111 1117' }] },
  { id: 'card-6', text: 'Masked display **** **** **** 0366 hides full PAN.', expected: [] },
  { id: 'phone-6', text: 'Fax machine 415.555.0133 is still a phone span.', expected: [{ type: 'phone', text: '415.555.0133' }] },
  { id: 'phone-7', text: 'Country code +49 30 901820 for Berlin office.', expected: [{ type: 'phone', text: '+49 30 901820' }], notes: 'International span boundaries.' },
  { id: 'api-anthropic', text: 'Anthropic-shaped sk-ant-api03-abcdefghijklmnopqrstuvwxyz1234567890ABCDEF.', expected: [], notes: 'Not in detector list today — expect no match unless pattern added.' },
  { id: 'api-env-line', text: 'export GITHUB_TOKEN=ghp_abcdefghijklmnopqrstuvwxyz1234567890AB\n', expected: [{ type: 'api_key', text: 'ghp_abcdefghijklmnopqrstuvwxyz1234567890AB' }] },
  { id: 'iban-4', text: 'Spanish transfer ES91 2100 0418 4502 0005 1332 to vendor.', expected: [{ type: 'iban', text: 'ES91 2100 0418 4502 0005 1332' }] },
  { id: 'iban-5', text: 'Dutch NL91 ABNA 0417 1643 00 for stipends.', expected: [{ type: 'iban', text: 'NL91 ABNA 0417 1643 00' }] },
  { id: 'mixed-6', text: 'Incident: AKIAIOSFODNN7EXAMPLE in repo; call +1 800 555 0199.', expected: [{ type: 'api_key', text: 'AKIAIOSFODNN7EXAMPLE' }, { type: 'phone', text: '+1 800 555 0199' }] },
  { id: 'mixed-7', text: 'Payroll email hr-payroll@corp.example.org references SSN 412-35-6789 only in attachment.', expected: [{ type: 'email', text: 'hr-payroll@corp.example.org' }, { type: 'ssn', text: '412-35-6789' }] },
  { id: 'mixed-8', text: 'Quote "Card 5555 5555 5555 4444" in ticket 4421.', expected: [{ type: 'credit_card', text: '5555 5555 5555 4444' }] },
  { id: 'hn-iso-week', text: 'Sprint starts 2026-W01 per ISO week date.', expected: [] },
  { id: 'hn-docker', text: 'Image ghcr.io/org/pii-airlock:sha-abc123 not a GitHub PAT.', expected: [] },
  { id: 'hn-bitcoin', text: 'BTC address bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh is not IBAN.', expected: [] },
  { id: 'hn-phone-like-cc', text: 'Last recharge 4111111111111111 attempted without spaces — Luhn pass but context says invalid test only when labeled.', expected: [{ type: 'credit_card', text: '4111111111111111' }], notes: 'Positive PAN without spaces in prose.' },
  { id: 'hn-ssn-adjacent', text: 'Room 123-45, wing B, building 6789 — no SSN here.', expected: [], notes: 'Dashed number groups — verify no SSN false positive.' },
  { id: 'clean-ldap', text: 'Bind DN cn=service,ou=airlock,dc=example,dc=com in directory tests.', expected: [] },
  { id: 'clean-uri-scheme', text: 'Open chrome-extension://abcd/options.html for settings.', expected: [] },
  { id: 'ssn-9', text: 'Field nine: 808-20-1234 on synthetic census row.', expected: [{ type: 'ssn', text: '808-20-1234' }] },
  { id: 'email-8', text: 'Reply-to header sets Return-Path <bounces+42@delivery.example.net>.', expected: [{ type: 'email', text: 'bounces+42@delivery.example.net' }] },
  { id: 'phone-8', text: 'On-call rotation: 202-555-0174 (DC).', expected: [{ type: 'phone', text: '202-555-0174' }] },
  {
    id: 'api-stripe-live',
    text: 'Stripe live-shaped label stripe_live_SYNTHETIC_BENCHMARK_ONLY not in detector list.',
    expected: [],
    notes: 'Hard negative — no Stripe sk_live_ detector today.',
  },
  { id: 'mixed-9', text: 'Wire IBAN NL91 ABNA 0417 1643 00 notify finance@example.com.', expected: [{ type: 'iban', text: 'NL91 ABNA 0417 1643 00' }, { type: 'email', text: 'finance@example.com' }] },
  { id: 'mixed-10', text: 'Log line token=sk-eeeeeeeeeeeeeeeeeeeeeeee user=ada@example.com.', expected: [{ type: 'api_key', text: 'sk-eeeeeeeeeeeeeeeeeeeeeeee' }, { type: 'email', text: 'ada@example.com' }] },
  { id: 'clean-rfc', text: 'Cite RFC 5322 for email grammar in the spec appendix.', expected: [] },
  { id: 'clean-luhn-name', text: 'The Luhn algorithm is not a phone number.', expected: [] },
];

const allSeeds = [...clean, ...ssn, ...email, ...card, ...phone, ...apiKey, ...iban, ...mixed, ...extraHardNegative, ...supplemental];
const prompts = withMeta(allSeeds);

const ids = new Set();
for (const p of prompts) {
  if (ids.has(p.id)) throw new Error(`duplicate id: ${p.id}`);
  ids.add(p.id);
}

const dataset = {
  labelStatus: 'draft',
  description:
    'Synthetic labeled prompts for regex-layer precision/recall. Every label is machine-authored unless labelSource is human-reviewed and reviewed is true. Do not treat metrics as final until reviewed prompts are verified.',
  dataPolicy: 'synthetic-only',
  prompts,
};

writeFileSync(outPath, `${JSON.stringify(dataset, null, 2)}\n`, 'utf8');
console.log(`Wrote ${prompts.length} prompts to ${outPath}`);