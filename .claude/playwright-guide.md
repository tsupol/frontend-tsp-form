# Playwright MCP — nnf frontend

Common Playwright rules are in `~/.claude/playwright-guide.md` (a hook sends it).
This file only holds what is specific to this app.

Screenshots go to `screenshots/<date>_<topic>/` (gitignored, `mkdir -p` it first).

## Login — use `/dev-login`, never the login form

One URL. It logs in and lands you on the page you wanted:

```js
await page.goto('https://localhost:5173/dev-login?u=company_admin&to=/admin/contracts/search');
```

| Param | Meaning |
|---|---|
| `u` (or `user`) | Username or shorthand — see below. Required. |
| `to` | Where to land after login. Default `/admin`. |
| `p` (or `password`) | Only for accounts outside the shared sets; the route already knows the defaults. |

**`u` prefers the `mcp_*` set.** A bare role name resolves to it:
`company_admin` → `mcp_company_admin_a`, `branch_manager` →
`mcp_branch_manager_a1`. Add a suffix to pick another scope
(`branch_manager_b2` → `mcp_branch_manager_b2`). Anything already prefixed
(`ui_*`, `mcp_*`, `dev.*`) is used verbatim.

Passwords are built in — `Test123456` for the `mcp_*`/`ui_*` sets, and the
`dev.collector*` override is applied automatically. Only pass `p` for something
the route doesn't know.

The route only exists on the hosts in `src/lib/devEnv.ts` (localhost /
127.0.0.1 / ::1) — it's absent everywhere else.

<details>
<summary>Manual token seeding — only if the route is unavailable</summary>

Auth is plain `localStorage`, so you can seed it yourself. `addInitScript` is
required: it runs before app JS, so the token is present when React first reads
it. Setting `localStorage` after `goto` is too late — you're already at `/login`.

```js
const res = await page.request.post('https://nnf.czynet.dev/rpc/login', {
  data: { p_username: 'mcp_company_admin_a', p_password: 'Test123456' },
});
const d = (await res.json()).data;

await page.addInitScript((t) => {
  localStorage.setItem('access_token', t.access_token);
  localStorage.setItem('refresh_token', t.refresh_token);
  localStorage.setItem('expires_at', t.expires_at);
  localStorage.setItem('refresh_expires_at', t.refresh_expires_at);
  if (t.holding_id != null) localStorage.setItem('selected_holding_id', String(t.holding_id));
}, d);

await page.goto('https://localhost:5173/admin');
```

All four keys matter — miss `refresh_expires_at` and `validateAndRefresh`
treats the refresh token as expired and clears the session immediately.

</details>

### Which user

There are two parallel sets, `mcp_*` and `ui_*`, with **identical roles and
suffixes** — same 22 accounts, same password `Test123456`. Swap the prefix and
everything else holds.

**Give each concurrent agent its own user** (sessions are single-active — see
below). The two sets exist so you can: `mcp_*` for API/Playwright work, `ui_*`
for whoever is clicking the app by hand.

Full roster, verified live 2026-08-10 (prefix with `mcp_` or `ui_`):

| Username (after prefix) | Role | Scope |
|---|---|---|
| `holding_admin` | HOLDING_ADMIN | Holding A (no company) |
| `company_admin_a` / `_b` | COMPANY_ADMIN | DEV COMPANY A / B |
| `company_accountant_a` / `_b` | COMPANY_ACCOUNTANT | DEV COMPANY A / B |
| `company_inventory_a` / `_b` | COMPANY_INVENTORY | DEV COMPANY A / B |
| `company_collector_a` / `_b` | COMPANY_COLLECTOR | DEV COMPANY A / B |
| `company_repo_a` / `_b` | COMPANY_REPO | DEV COMPANY A / B |
| `branch_manager_a1` `_a2` `_b1` `_b2` | BRANCH_MANAGER | DEV BRANCH A1 / A2 / B1 / B2 |
| `branch_manager_dpx` | BRANCH_MANAGER | DEV Deal Partner X (Company A) |
| `branch_manager_extx` | BRANCH_MANAGER | DEV External Buyer X (Company A) |
| `branch_staff_a1` `_a2` `_b1` `_b2` | BRANCH_STAFF | DEV BRANCH A1 / A2 / B1 / B2 |

Outside both sets — different passwords, no `mcp_`/`ui_` twin:

| Username | Password | Role / scope |
|---|---|---|
| `dev.collector1`, `dev.collector2` | `DevCollect!2026` | BRANCH_COLLECTOR, DEV BRANCH A1 |

Note `branch_staff` exists for the four main branches only — there's no
`branch_staff_dpx` / `_extx`. `company_*` roles have no branch; `holding_admin`
has neither company nor branch.

Branch- and company-scoped roles **require** the suffix. Bare
`ui_branch_manager`, `mcp_branch_manager`, and `ui_company_admin` do not exist
and 401 with "Invalid username or password" (verified 2026-08-10). So does
`alice` — the old SYS_DEV entry — with the shared password.

### Real data

`nnf-tpa` in Vault = `tpa_tsupol`, COMPANY_ADMIN of TPA (RICH HOLDING). It replaces `tpa_czynet`:
same role and company, but without `REPORT.SIMULATION.VIEW` and `MDM.ACTIVATION_LOCK_REVEAL`.
Open `https://localhost:5173/login` in Playwright, call `mcp__vault__browser_sign_in` (login `nnf-tpa`,
origin `https://localhost:5173`), and Ton presses Yes in the Windows box. Open the page Ton wants to see
and leave it: what is pressed in there is real, so Ton presses it.

**Seeing the screen of another TPA user, without their password** (tried with DEV accounts 2026-12-03, not
yet on real ones): Users page → the row's menu → บัญชีผู้ใช้ที่ผูก → link them with `tpa_tsupol` (a reason is
required) → switch from the account menu → look → switch back → cut the link.
- One person at a time, cut right after: until then that person can switch into `tpa_tsupol`, and two
  linked people can switch into each other.
- The switch logs that person out of their own screen (one session per account).
- Accounts inside TPA only. An account linked on to another company's account is refused.

### Sessions are single-active — this is why tokens "expire fast"

The backend allows **one active session per user**. Logging in as a username
invalidates any earlier session for that same username, and the older session's
next refresh fails with `AUTH.AUTH.SESSION_TAKEN_OVER` → redirect to
`/login?reason=session_expired`.

So a token dying mid-run usually is **not** a short TTL. It's a second login as
the same user — commonly another agent running in parallel, or you re-running
the login snippet in a second tab.

**Use a different user per concurrent session.** That's what the per-branch and
per-company suffixes are for; give each agent its own.

Actual lifetimes (measured 2026-08-10): access token **1 hour**, refresh token
**30 days**. An hour is longer than any normal browser task, so if you're
getting kicked inside a few minutes, look for a session collision, not expiry.

### If you land on /login anyway

Check which failure it is before retrying — the reason is in the URL:

- `?reason=session_expired&error_code=AUTH.AUTH.SESSION_TAKEN_OVER` → someone
  else logged in as this user. Switch users; re-logging in just steals it back
  and starts a fight.
- `?reason=session_expired` with no code → tokens missing or malformed. You
  probably skipped a key, or set `localStorage` after `goto` instead of via
  `addInitScript`.

### Login page fallback

Only if you're specifically testing the login screen. The quick-login panel is
hidden by default behind an unlabeled button at the bottom-right
(`getByRole('button').filter({ hasText: /^$/ })`); click it, then a role button
(`HOLD_ADMIN`, `CO_ADMIN`, `CO_ACCT`, `CO_INV`, `BR_MGR`, `BR_STAFF`,
`BR_COLL`, `DEAL_PTN`), then a branch chip (`A1` `A2` `B1` `B2` `ExtX` `DPX`)
for the branch roles, then submit. The panel drives the `ui_*` set; `BR_COLL` is
`dev.collector1` and carries its own password; `DEAL_PTN` is a one-click
`ui_branch_manager_dpx` (same account as BR_MGR + DPX).

## Disabled action buttons

Disabled action-footer buttons carry the reason as `data-blocked-reason` on the button; the
visible reason is a hover-only portal tooltip, unreadable from the DOM. See
`.claude/playwright-affordances.md`.

## Contract signing CAN be driven — it is not a blocker

Signing was long treated as "a person must do this". It can be driven end to end.
Earlier sessions stopped here and handed the work back; that was wrong.

**Where it happens:** the shop's contract page has a signing tab with a **QR** button.
The QR dialog holds a link to a separate capture site (a different host from the app).
Copy that link out of the dialog's input and open it in a second tab — that page is the
customer-facing ceremony, and it drives fine.

**On that page, in order:**
1. **Witnesses** are picked from dropdowns (the branch's registered witnesses) and
   confirmed one at a time. They sign by being assigned — no drawing.
2. **The customer** signs last. Their row opens a document that **must be scrolled to the
   very end before the pad unlocks** — scroll the inner document pane, not the window.
3. Draw on the pad, press sign, then **confirm** on a second step.

**The trap that cost the most time:** the page has several canvases — one per document
page, plus the signature pad. The pad is the **last** one and is much shorter than the
others. Drawing on a document canvas leaves the pad empty and the page correctly answers
"please sign first". Pick the last canvas, scroll it into view, then draw.

Draw something that reads as a handwritten name — a few connected strokes with direction
changes. Not a smooth sine wave, and not a single dot.

**Prerequisites** (fail earlier, not at the ceremony): the company needs a registered
signing party and the branch needs two witnesses, each with a signature image, and they
must be set as the branch's signatory defaults. A freshly created company has none of
this — create it rather than reporting the walk-through as blocked.
