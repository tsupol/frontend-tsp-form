# Frontend TSP Form Demo

## General

- **This file is an index, not a rulebook.** Detailed guidance lives in its topic's dedicated doc — tsp-form components, layout and UI rules → TFI, UBI and the component notes in `D:\dev\reasoning-machine\instruction\` (hooks send them); this project's own components (`ActionDoneView`, `ModalErrorBand`, action-footer end-icons, PIN input, …) → `.claude/tsp-form-guide-here.md`; nav-guarding → `.claude/nav-guard-pattern.md`; printing → `.claude/in-app-print-pattern.md`; etc. **Placing new guidance, in order:** (1) if an established doc already owns the area (styling, nav-guarding, printing, …), put it there regardless of length — cohesion beats brevity; (2) else if it's short and self-contained, write it as a one-line bullet here; (3) else (real depth — examples, tables, gotchas, multiple cases) create a topic doc and leave a one-line pointer here. Don't create a doc just to hold a sentence — the indirection (extra file, pointer to keep in sync) costs more than it saves. Place by topic; never append a rule to whatever file happens to be open.
- **Name a page by its route, never by its file**, without `/admin/`: `branch-expense/summary`, not `ExpenseSummaryPage.tsx`.
- **Before building something new, say and ask first:** its route, what already exists and what is new (each page, modal, button), and the flow in one line.
- **`guarantor` is now `co_lessee`** (renamed 2026-06-22, ผู้ค้ำประกัน → ผู้เช่าร่วม). Pure rename, behavior unchanged. The full mapping (incl. the abbreviated `signing_sealed_add_colessee_staff` event_type and which i18n keys are backend-locked vs FE-internal) is in `.claude/_RENAME_SPEC.md` — a temporary historical artifact, not standing guidance. If you see `guarantor` anywhere in `src/`, it's a leftover; apply that spec. Don't introduce new `guarantor` naming.
- **Dev server:** if `https://localhost:5173` isn't answering, start it yourself (`npm run dev`, in the background) — don't ask.
- **Deploying or SSHing to the server** — read `.claude/server-and-deploy.md` first. `just deploy` does not work on this box.
- **Never create a git branch — solo dev, commit straight to `main`.**
- **Multiple agents run in parallel — a dirty tree is normal, don't investigate it.** If `git status` shows files you didn't touch as modified/staged (especially `en.json`/`th.json`), that's another agent working — not a problem to solve. Don't stash, reset, checkout, or reason about it. Stage your own paths, commit, done.
- **Dev server URL**: `https://localhost:5173` (HTTPS, not HTTP)
- Use Bangkok time (UTC+7) when displaying times to the user
- **Date/time display:** always use `<DateTime value={isoString} showTime={true|false} />` from `src/components/DateTime.tsx`. It wraps `formatDateTime` in `src/lib/format.ts`, handles Bangkok TZ + locale-aware formatting, and returns `—` for null. Never hand-roll `.slice(0,10)` / `.replace('T',' ')` / raw `{row.original.some_date}` for display. The `.slice(0,10)` idiom is ONLY for ISO query-string state (e.g. `InputDatePicker.onChange → setDateStr`), never for display. **How long ago:** `formatRelativeAgo(iso, lang).rel` from `src/lib/format.ts`, beside `<DateTime>` as `date · ago` in a list; `<RelativeDateTime>` when old must turn warning. Never a new one.
- Theme uses `data-theme` attribute on `<html>` (`light` / `dark`), not CSS classes
- **`src/index.css`** — tsp-form theme only (copy from `example.css`, change `@import` line to `@import "tailwindcss"`)
- **`src/app.css`** — app-specific styles (`.page-content`, layout utilities, overrides)
- **Navigation guard pattern** — see `.claude/nav-guard-pattern.md` for protecting unsaved changes on editor pages
- **Partner-flow walkthrough clip** — what it is, how we work its points, its test data: `.claude/flow-clip.md`.
- **MDM device control** (the asset MDM tab + branch wallpaper) — read `.claude/mdm-guide.md` before touching any MDM screen. Feature is built/shipped; the guide is the durable map: file layout, the load-bearing rules (no-cache, async commands, level-0-is-baseline-lock, release_condition_code only, null-hides-the-line, may_* not role), the data contract, and how to verify live.
- **In-app printing (bill receipt / sticker / signing detail)** — see `.claude/in-app-print-pattern.md` before adding any `window.print()` flow. Browser-print via off-screen body portal + `body:has(.marker)` `@media print` isolation + two RAFs. NOT the server-PDF path (`ContractPreviewModal`/`PdfCanvasViewer`). Reinvented and shipped broken before — read the GOTCHAs (esp. GOTCHA 5: never render a second live copy of the printable on the same page).
- **PDF on screen (`PdfCanvasViewer`)** — read `.claude/pdf-canvas-viewer.md` before touching it or bumping `pdfjs-dist` (white pages / wrong Thai marks on iPad).
- **Image upload + viewing + QR phone capture** — read `.claude/media-upload-pattern.md` before writing ANY upload, image-preview or QR/phone-capture UI (a QR album keeps polling after its window closes, fast then fading — `src/lib/capturePoll.ts`). **Multi-image → `<MultiImageUploader>`**, **single image → `<SingleImageUploader>`** (both in `src/components/`): same dashed zone, click + drag, zoom-on-click. Reach for tsp-form's raw `ImageUploader` only when neither fits. Never hand-roll a drop zone — a custom one shipped here that was drop-only and couldn't be clicked; if you're typing `onDrop`/`dataTransfer` you're rebuilding a component that exists. **Viewing: a strip of N thumbnails MUST open a navigable gallery** (`MediaLightboxGallery` for URLs / `MediaLightboxKeyGallery` for storage keys — zoom + `<` `>` + ← → + `n/total`); plain `MediaLightbox` is for genuinely single-image callers only.
- **MCP API debugging** — when calling RPCs via the `dev-api` MCP, read `.claude/mcp-api-debug.md` before assuming any RPC is missing or renamed (PGRST202 with a hint means wrong params, not missing function)
- **API flows** — `.claude/api-flows/` holds end-to-end RPC playbooks for building test data. `contract-create-activate.md` is the create→(optionally)activate sequence (reusable customers, exact wizard order, default = stop at DRAFT). Read the relevant one before hand-rolling a multi-step create flow.
- **Stale backend docs** — `UI_SUMMARY/` docs can drift from the running API. Before trusting documented flows/RPCs, check `.claude/stale-backend-docs.md` for known discrepancies. Full findings are filed in `D:/dev/nnf/UI_FEEDBACK/YYYY-MM-DD_topic.md`.
- **Answering BE work orders (DONE files)** — `.claude/done-file-workflow.md`. Test runs go in an `outbox/` test log as they happen (the orchestrating session creates the log BEFORE coding or spawning agents; subagent briefs carry the doc's §Subagent-briefs paragraph); "done" / "ส่ง BE" → invoke the `done` skill, which drafts from git + latest green tests, then verifies, ships to nnf `UI_FEEDBACK/`, and cleans up. A SessionStart hook injects `.claude/session-start-drill.md` as the standing reminder. One DONE file per send, one line per work order: live · DEV user ✅ · what BE must act on — never a retelling of what was built, no FE internals. That flow is the standing permission for DONE responses; other `UI_FEEDBACK/` docs still need the explicit yes below.
- **Never create/commit a `UI_FEEDBACK/` doc without explicit permission** — it's outward-facing (BE reads + acts). Propose it in chat, get a yes, then file. **Ton asking for it IS the yes:** "draft/write the notice to BE", "something for BE to read", "files I can paste to BE" all mean write it straight into `D:dev
nfUI_FEEDBACK` (pull first), commit, push, and end the reply with a fenced block of `UI_FEEDBACK/<file>.md` lines only, one per line, ready to paste into LINE (every time a doc is filed, ASK/NOTICE as well as DONE) — never park it in this repo's `outbox/` and hand back outbox paths (done 2026-10-06; BE cannot read this repo). `outbox/` is only for DONE drafts and test logs under the DONE flow. The permission rule is about docs *I* decide to file unasked. Overrides any "surface backend gaps → file" rule. For backend bugs, also render a visible FE warning (`alert alert-warning`) rather than swallowing the error.
- **In `UI_FEEDBACK/` docs, tell BE *what* the FE needs and *why* — never *how*.** No SQL, columns, view internals, or migration mechanics — that's BE's call. **Exception: be-media** (our service) — prescribing code there is fine.
- **If the root cause is BE-owned and fileable, file it — don't hack around it in the FE.** When a bug lives in the backend (ambiguous RPC overload, missing view column, wrong permission, drifted RPC), the fix is a `UI_FEEDBACK/` NOTICE, not an FE workaround that masks it. A temporary FE unblock is fine *only* alongside the filed doc and clearly marked as such (so it gets ripped out when BE lands the real fix). Never let a BE hack become permanent — it hides the defect and desyncs FE from the intended contract. (e.g. the `fn_bank_account_create` overload: file the NOTICE, drop the `p_account_number_display: null` disambiguation once BE removes the shadow overload.)
- **Write-modal checklist** — every data-mutating modal MUST: (1) `view: 'form' | 'done'` state, success sets `'done'` and does NOT `onClose()`; (2) `ActionDoneView` in the done branch; (3) one `handleClose` that guards a dirty form; (4) `<Modal>` always mounted; (5) the submit error goes in `<ModalErrorBand message={error} />` placed **between** `.modal-content` and `.modal-footer` — never inside `.modal-content`, which scrolls, so an alert in there lands below the fold and the user sees nothing happen after pressing Save (measured: error at y=966, viewport ended at 740). **Any modal you edit, test or show Ton that still puts its error inside `.modal-content` gets moved to the band in that same piece of work, unasked** (Ton 2026-10-24: "don't make me have to ask"). Caught errors that carry a way out (conflict link) use `ApiErrorBand`. Long version: UBI "A save in a modal ends on a done step; closing a dirty form asks" + the `ActionDoneView` / `ModalErrorBand` sections of `.claude/tsp-form-guide-here.md`. Repeatedly broken — before claiming done, grep your diff for `onSuccess.*onClose\(\)`, `{[a-zA-Z]+ && <Modal`, and raw `onClose={onClose}` on a Modal with input state. Any match = rule missed.
- **Money figures: never re-derive what the backend already returns.** Totals, nets, per-owner splits and "whose money moved" come down ready-made — use them. **Before writing any `+`, `-`, `reduce` or percentage over an amount, read the response you already have and look for the answer as a field**; derive only if you looked and it genuinely isn't there, and say so when you do. Both summing rows and subtracting a discount yourself give a different, wrong answer — the backend's figure accounts for signs, owners and other discounts the screen can't see, so yours is wrong on exactly the contracts that matter. Once a bill exists, its own total is the only correct figure. Two shipped cases + why: `.claude/lessons-learned.md` §9.
- **Playwright MCP** — app details (test users, real data, contract signing) are in `.claude/playwright-guide.md`; driving a backend-driven action footer (bill/contract/asset actions) is in `.claude/playwright-affordances.md`. **Never drive the login form** — `goto` `/dev-login?u=company_admin&to=/admin/contracts`. Sessions are single-active per user, so give each parallel agent its own user.
- **Real iPad testing** — "test on my iPad" / a page to try on the device → the `ipad-test` skill (`.claude/skills/ipad-test/`): one command gives a QR code that opens the page on the iPad already logged in as the right test user, with its errors coming back through devlog. Never ask Ton to log in on the iPad.
- **Action button end-icons** — backend-driven action footers (Contract, Asset) use `ExternalLink` for actions that live elsewhere and `Wrench` for not-yet-wired actions, with stacked tooltip lines. See "Action button end-icons" in `.claude/tsp-form-guide-here.md` before adding/wiring any action button.
- **Backend-driven action buttons** — when a flow exposes a `fn_*_available_actions` capability RPC (`fn_contract_available_actions`, `fn_transfer_available_actions`, …), render buttons from its `allowed_actions` + `has_permission`/`is_available`, never from entity `status` alone. Status-only gating shows actions to the wrong branch/role and dies on submit (e.g. `INV.AUTH.BRANCH_MISMATCH`). The per-order field (`allowed_actions`) and the per-user field (`has_permission`) are both required — AND them; until the RPC resolves, hide the buttons (no status fallback).
- **Dual nav menus** — each section's fan-out lives in both `src/AppSideNav.tsx` (global) and `src/pages/<section>/<Section>Layout.tsx` (page sub-nav). Update both when changing items/labels/icons/badges. Count badges share queries via `src/hooks/useNavCounts.ts`.
- **No hardcoded English in user-facing strings** — everything a user reads comes from `t('...')` with both `en.json` + `th.json` entries in the same commit. **Completion gate:** before claiming any UI work done, re-scan every string you added/touched for literals (button labels + Select options most-missed) — missed literals get blamed on the user. Forbidden patterns + fixes: `.claude/i18n-strings.md`.

## tsp-form Component Usage

**This project uses tsp-form everywhere.** Every page, every form, every table is built from tsp-form components. The first UI edit of a session is denied by a hook that lists the UI keys to pick (UBI / TFI) and, per component, its notes; read `.claude/tsp-form-guide-here.md` in full then. Planning before the first edit? Read it yourself.

The goal is one consistent app built from tsp-form. Look things up in this order:

1. **This project:** find the same thing already built in `src/` and match it, so screens stay alike. Match it only if it is made of tsp-form components. A hand-made copy (library classes on a plain element, CSS imitating a button, badge or notice) is not a pattern: build yours from the component and fix the copy too.
2. **Examples:** `D:\dev\tsp-form\src\example\`
3. **Component source:** `D:\dev\tsp-form\src\components\` — read it whenever you use a prop or slot you haven't used before; it is short.
4. **Context/hooks:** `D:\dev\tsp-form\src\context\`
5. **CLAUDE.md:** `D:\dev\tsp-form\.claude\CLAUDE.md` — for conventions

If no component does what you need, stop and propose adding it to tsp-form. Never imitate one with its classes or your own CSS.

Project-specific component rules (BranchPinInput, alert-danger error display, masked/date inputs, color tokens, inline links) — `.claude/tsp-form-guide-here.md`. Don't restate them here.

## API

- Base URL: `https://nnf.czynet.dev/`
- **Real production data** (a report references live data; test users won't reproduce it): sign in through Vault, see "Real data" in `.claude/playwright-guide.md`. Never ask Ton for a password.
- API List: `https://nnf.czynet.dev/api_list`
- OpenAPI doc available at root endpoint
- Backend is PostgREST (in development, may change)
- Backend repo: `https://github.com/czynet/nnf` — cloned at `D:\dev\nnf` (pull before reading)
- **be-media service** — Go file-upload + contract-PDF microservice (`D:\dev\nnf\be-media`, replaces the superseded `nnf-misc-go`). R2 storage, upload/media routes, `just deploy` + mandatory CHANGELOG, AWS-CLI access: `.claude/be-media.md`.
- **Misc Infrastructure** (`D:\dev\nnf-misc-infrastructure`): Traefik reverse proxy with auto Let's Encrypt SSL. Server: `nnfsup@103.208.24.76`.
- **Views:** Read endpoints use `v_[table_name]` views (e.g. `/v_users`), returns plain arrays (no v2 envelope)
- **Writes:** Mutations use RPC functions (e.g. `/rpc/user_create`, `/rpc/user_update`)
- **Pagination:** PostgREST `Range` / `Content-Range` headers with `Prefer: count=exact`
- **Filtering:** PostgREST query params (e.g. `?username=ilike.*term*`)

### API Client (`src/lib/api.ts`)

The `apiClient` handles response unwrapping and auth errors:

- **All RPC endpoints use v2 envelope format:** `{ok: true, data: T}` or `{ok: false, code, message}`
- **Auto-unwraps** v2 envelopes `{ok, data}` → `data`
- **Auth errors** trigger redirect to `/login?reason=session_expired`
- Use `apiClient.rpc<T>('function_name', params)` for RPC calls
- Use `apiClient.get/post/patch/delete<T>()` for REST calls
- Use `apiClient.getPaginated<T>(endpoint, { page, pageSize })` for paginated view queries

### API Error Handling

Backend returns `message_key` in error responses (from `core.error_codes` table in `D:\dev\nnf\database\DB_PART_001_AUTH_CORE\02_error_catalog.sql`).

- **Error translations** are in separate files: `src/i18n/locales/errors.en.json` / `errors.th.json` (namespace: `apiErrors`)
- **UI translations** stay in `en.json` / `th.json` (namespace: `translation`)
- **Pattern for catch blocks:**
  ```ts
  if (err instanceof ApiError) {
    const translated = err.messageKey ? t(err.messageKey, { ns: 'apiErrors', defaultValue: '' }) : '';
    setErrorMessage(translated || err.message);
  }
  ```

### Authorization

- `role_code` from `useAuth().user` is used only for UI visibility (hiding pages/nav items, hiding specific actions)
- **Never** gate data fetching on `role_code` or `holding_id` — the backend handles all permission checks
- Don't add `enabled: !!holdingId` or similar guards on queries — just let them fire and let the backend return errors if unauthorized

### Data Fetching

- React Query (`@tanstack/react-query`) is set up in `main.tsx` with `QueryClientProvider`
- Use `useQuery` for data fetching pages (e.g. UsersPage), not manual `useEffect` + `useState`
- `queryClient` config: 5 min stale time, no retry on auth errors
- Login/logout/auth stays in `AuthContext` — not React Query

### MCP Server for API Debugging (`dev-api`)

Generic MCP server at `D:\dev\dev-mcp` — registered globally as `dev-api`. Supports multiple projects (nnf, course-proto). Tools:

- `list_projects` — list configured projects
- `project_info` — get project config, auth_notes, users, paths
- `api_request` — free-form HTTP request with auto Bearer injection
- `set_token` — store auth token after login
- `sync_users` — persist user list
- `whoami` — show token status

Workflow: `project_info("nnf")` → read auth_notes → `api_request` to login → `set_token` → `api_request` for everything else.