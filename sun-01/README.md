# SUN-01 — Sundello CRM connector (preview candidate)

**Not deployed or activated.** Base Sundello main: `20e687e241406772cfa176a28e3692f1ba5b3c1a`.
Reviewed Scaffold contract: `417fbc5296998d6f8e690a2c720b1fab52b532e2` (packages/crm/src/http.ts, validation.ts, policy.ts).

## Scope
Six existing browser scripts, this independent Fetch handler, and offline tests. No new website pages, build, npm, Pages Function, hosting configuration, routes, DNS, payment processing, LGS or database changes. Keep only `sundello-github/dist/` publishable; this directory is never published with the static site.

The default empty public preview settings preserve existing Span submissions and chat. To test after explicit authorization, both of the public settings must be nonempty and match a dedicated HTTPS preview origin and its approved /inquiries connector URL. Partial configuration blocks legacy fallback. Preview mode never switches the public Sundello domains and suppresses the legacy chat loader.

Each of the four channel names is mapped server-side to a distinct CRM project type (Ava 320 / Quote, Ava 320 / Customizer, Outpost / Contact, Outpost / Site planner). Use one source named Sundello website in a verified **synthetic Sundello tenant** for this preview. The CRM source credential—not browser data—selects the tenant. Submitted contact and ZIP plus the configuration summary, same-origin configuration link and project notes are mapped to Scaffold's existing inquiry contract. Query parameters are removed from configuration links; no campaign tracking, cookies, persistent contact storage or CRM credentials are added.

The current CRM contract permits 2,000 characters in details and 8,000 bytes in the body. If the combined configuration and notes exceed either limit, the connector rejects the request and asks for a shorter note rather than silently truncating it. The browser can retry the same unchanged request with a memory-only UUID; this cannot deduplicate after refresh, field edits or a separately sent manual email. Honeypots are acknowledged without storage. A successful response contains no internal CRM identifiers. The connector returns no upstream error details. Requests are denied outside the configured preview origin and blocked if rate limiting or valid configuration is missing. CORS is not authentication; the upstream CRM source rate limit and the edge per-IP limiter are required.

## Test (offline only)
Run `node --test sun-01/connector.test.mjs`. It uses real form handlers with stub DOM/form state and fake transport. The customizer and planner test the actual submission functions with fixture design state, not WebGL or a browser-rendered interface.

For contract parity, obtain an isolated, read-only copy of the reviewed Scaffold CRM source and run:
```
SCAFFOLD_CRM_SRC=/absolute/path/to/packages/crm/src node --test sun-01/scaffold-contract.test.mjs
```
The real intakeHttp and parseInquiry functions are exercised with synthetic input and an in-memory receive stub; no database, customer records, auth, emails or deployment service are accessed.

## Separate gate: hosted private preview, not authorized here
1. Confirm the exact private site preview origin and exact isolated Scaffold CRM preview endpoint. The adapter is hardcoded to https://crm-preview.scaffold.site/api/crm/intake and rejects production; verify this endpoint really is isolated and Access-protected before connecting. If Access service authentication is required, design and separately review that authenticated transport; no auth bypass is permitted.
2. Confirm a synthetic Sundello business and owner membership in isolated Scaffold CRM only. Issue a new preview-only source credential, never reuse the legacy Span business ID or any production token. Verify the source resolves to the correct tenant. No credential creation has been performed.
3. Prepare a separately owned private connector runtime with exact HTTPS preview-origin allowlist and rate-limit binding. Runtime settings: SUNDELLO_CRM_MODE=preview, SUNDELLO_PREVIEW_ORIGIN, CRM_INTAKE_URL (exact pinned preview endpoint), CRM_SOURCE_KEY and CRM_SOURCE_SECRET (server-side secrets), RATE_LIMITER implementing limit({key}) returning {success}. Validate trusted edge IP, rate limit and Access posture; never publish a secret in dist. The module deliberately has no deployment config. Deployment, source issuance and hostname/route changes require separate approval.
4. Test the four synthetic inquiries, unchanged duplicate retry, invalid origin, validation, oversize, honeypot, rate limit, timeout, inaccessible endpoint, customer confirmation, message/file flows and cross-tenant isolation in the private preview. Never test on production; no real emails. Confirm visible mobile/desktop UI and restore the preview immediately if safeguards fail.
5. Review existing Span inquiries, chat replacement, privacy wording, approved fallback recipient, retention and sales ownership separately before any production migration. Do not send real leads to both systems.
6. Production activation is a later reviewed candidate, not an environment switch in this patch. This adapter cannot send to production. Require explicit approval for production source creation, legal review, activation and rollback plan; keep original Span handling until all tests and approvals pass.

Cloudflare Pages previews are enabled in this repository; pushing a branch or opening a PR may trigger a preview deployment. Do not push or open a PR while deployment is expressly prohibited unless the owner verifies that no preview runs or separately authorizes the isolated preview.
