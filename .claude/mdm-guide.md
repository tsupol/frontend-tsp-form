# MDM device-control — orientation for future work

The MDM feature is **built and shipped** (Ohm's 8-item v2 review + follow-ups, done 2026-07). This
is the durable map: how it's structured, the load-bearing rules, and the traps. Read this before
touching any MDM screen. For a NEW capability, still read the canonical BE docs (below) first.

## Canonical sources (BE — `git pull` D:\dev\nnf first, it changes often)
- **`database/UI_SUMMARY/131_MDM_DEVICE_CONTROL.md`** — the permanent reference. Section numbers
  (§3.0, §8.1, §9.1, …) are cited throughout the FE code comments. This is the source of truth for
  view columns, RPC shapes, and the display rules.
- `UI_FEEDBACK_RESPONSE/*_DONE_*.md` — dated delivery notes answering specific asks. Historical, but
  each explains *why* a rule exists.
- BE replies land in `nnf/UI_FEEDBACK_RESPONSE/`. Our asks go in `nnf/UI_FEEDBACK/` (commit to main,
  never branch; **ask the user before filing** — see the CLAUDE.md rule).

## Hiding MDM for a company that doesn't use it — `useMdmEnabled()`
One flag hides all MDM in the app, from `features.MDM` in the login answer (mig 2062, wired
2026-12-20). Only an explicit `false` hides; a missing value means the company uses MDM. BE blocks
nothing when it is off: this is only what the screen shows.

- **Where the value lives:** `user.features` in AuthContext, stored like `skips_day_close`. It is
  asked again on every page load (`my_capabilities`), so a flipped switch shows after a reload.
- **Who flips it:** company/config → "เปิด/ปิด" → "ระบบคุมเครื่อง (MDM)", shown only when the view's
  `can_set` is true (SYSTEM_DEV today; never compare roles). That box is never behind the flag: it
  is the way back on.
- **A login that sees several companies** gets "uses MDM" while any of them does.
- **See it:** on the dev server open any page with `?mdm=off`; `?mdm=on` undoes it (per browser tab).
- **Every place it hides:** `grep -rnE "useMdmEnabled|MdmRoute" src`.
- **New MDM UI** asks the flag where the piece is mounted, so its requests are not sent either. A new
  MDM page uses `MdmRoute` in `App.tsx`, and its menu item is gated in both nav menus.
- **Hidden on purpose, setup screens too** (Ton 2026-12-19: one flag, no per-screen detail): ABM OTP,
  company config's MDM group and Lost Mode box, the branch window's Lost Mode section.
- **Left visible on purpose:** "ดูตำแหน่ง" and Customer Map (they also show where the customer
  signed), facts from the NNF app, App Detection, the iCloud account. `repo/yard` keeps its 5 lanes
  (BE sorts them) and only renames the two that say MDM.
  Also: the Lost Mode warning when closing a contract by damage (the phone really is locked; only the
  button to the MDM panel goes), `MDM.*` rows in users/permission-grants, and the Lost Mode events in
  the dunning timeline (history). Bell rows about MDM stay without their link: a hidden row would
  leave the unread count stuck. Only BE can stop sending them.
- **Easy to miss, because they never say MDM:** the appointment kind (it only decides the wallpaper;
  hidden, but the form still sends the kind), the 24-hour relief and the lock pause.

**Open:** BE's list also had a "Calling Feature" heading with nothing under it. Calling already has
its own per-company switch (`useVoiceCall().available`); ask what more they want before building.

**Not opened on screen, gated in code only:** the swap-device and close-damage windows, the MDM check
in the partner-settlements review, an open appointment in chat and in collections/calls.

Why it was done this way, with the before/after pictures: session `064d4346`, "NNF 26/12/19 - ซ่อน MDM
ตามบริษัท" (session-history MCP, `read_session`).

## Where things live (frontend)
```
src/pages/inventory/
  AssetMdmTab.tsx                 ← the tab SHELL. Owns sub-tab visibility (may_* flags), the
                                    shared status query, the pause bar, manual refresh.
  mdm/
    useMdmStatus.ts               ← the ONE shared v_asset_mdm_status query + MDM_NO_CACHE config
    mdmApi.ts                     ← ALL types + RPC wrappers + parseMdmError. One file, one import.
    useMdmCommand.ts              ← the async fire→ack→error contract every action button uses
    MdmStoryBox.tsx               ← §3.0 "what's happening now" box, printed from v_asset_mdm_story
                                    (+ MdmStoryLines for sub-tab 3, MdmStoryBadge for list rows)
    useMdmStory.ts                ← that view's query; polls fast while status_code === CHANGING
    MdmActivityCard.tsx           ← now ONLY MdmActivityLine (enforcement level + ●●○ ladder)
    DeviceProfilesApps.tsx        ← the sub-tab-2 accordion: IMEI/SIM + profiles (collapsible,
                                    each with count+staleness+Pull, poll-until-observed_at-moves).
                                    The APPS section used to be here too — it moved to sub-tab 5.
    MdmSectionHeader.tsx          ← that accordion's header row (count + staleness + Pull), shared
    mdmSectionBits.ts             ← newestObserved + usePullPoll, shared by both accordions
    MdmDeviceAppsSection.tsx      ← sub-tab 5: the installed-app list + the per-row remove ritual
    MdmAppGatePanel.tsx           ← sub-tab 5, top: "ให้ลูกค้าลบแอปเอง" (the time-boxed window)
    MdmChallengeDialog.tsx        ← the shared 5s-countdown + 4-digit-OTP gate for destructive acts
    IcloudMenuStatus.tsx          ← the iCloud (Apple ID) menu's REAL state (134 §3b, icloud_* columns):
                                    tab 1 box + the contract iCloud box badge — one wording for both.
                                    Never enforcement_badge or icloud_locked_now (the rule's verdict).
                                    Company with no lock (OFF / N=0) = grey, never a warning.
    MdmDangerZone.tsx             ← sub-tab 8 "ถอดออก & รหัสปลดล็อก": remove enforcement · erase · reveal
                                    activation lock. Shown on v_my_permissions alone (REVEAL / ERASE /
                                    PROFILE_REMOVE), never may_pause or role — the reveal right is given to
                                    single people (NOTICE 1626). Off the MDM only the codes show.
    MdmAbmLine.tsx                ← top of sub-tab 8: which ABM the device came from (abm_* on the shared
                                    status row). LEFT_LIST ≠ released: no check mark, no green, name stays.
    MdmSharedBits.tsx             ← EnforcementPausedBar, MdmErrorAlert, CommandAckNote, AppIcon
    RelativeDateTime.tsx          ← §3.2 time rule: absolute + "(N ago)", warn-colour past staleAfterDays
    RecentIntentsPanel.tsx        ← the shared command queue (§4)
    OverflowTabs.tsx              ← the sub-tab strip with a "More ▾" overflow popover
    SubTab{Enroll,Status,Dunning,Wallpaper,AppControl,LostMode,Pause}.tsx  ← the 7 sub-tabs
    wallpaperImage.ts             ← client-side crop→1170×2532→JPEG≤500KB (used by BranchWallpaperPage)
  settings/BranchWallpaperPage.tsx ← branch wallpaper library (OUTSIDE the asset tab; §10)
```
Sub-tab order (131 §0): 1 Enroll · 2 Status & queue · 3 Dunning · 4 Wallpaper · 5 App control ·
6 Lost mode & location · 7 Pause · 8 Removal & unlock codes (FE-added, permission-gated). Route: `/admin/inventory/assets/<id>?tab=mdm`.
Looking at fixes is one window for the whole system (`src/components/deviceLocation/`, UI_SUMMARY 159): contract device tab, this tab's header, the collector panel, the repo job, and the customer map (`/admin/nnf-extra/customer-map`, `fn_mdm_location_map`, clicking a pin opens the window). The window reads all 50 fixes at once (the backend keeps no more) and prints `when`, `clusters` and `summary` as given: never work out the weekday, "days ago" or groups. Every read is audited, so it never runs on a timer or on focus, and the customer map filters branches on the pins it already has instead of reading again; `fn_mdm_read_locations` and `ops_repo_location_trail` are no longer called.

Two device-watch screens live under NNF Extra (2026-11-13): **Silent Watch** (`src/pages/nnf-extra/silentWatch/`, UI_SUMMARY 163) — menu shown on `fn_silent_watch_can.can_view` only, never `can()` (the repo team reaches it with no permission row); `fn_silent_task_detail` is audited, so it runs on row open / refresh / after a save, never preloaded. **Lost Mode Stuck** (`LostModeStuckPage.tsx`, UI_SUMMARY 164) — every staff role; the list is called with the side-menu counter's own scope params so badge = rows. Both badges come from `fn_branch_dashboard_counters` (`silent_watch`, `lost_mode_stuck`) and show on the dashboard too.

**Sub-tab 5 holds everything about apps** (2026-08-14): the customer-self-removal window on top,
then the installed-app list with its per-row remove, then the whitelist presets. The list lived in
sub-tab 2 until then. Two removal features that read alike but are opposites — the window lets the
*customer* delete (their finger, their responsibility), the row button has *staff* delete on their
behalf (ours). Showing both together is the point: it's how the operator picks the right one.

## Load-bearing rules — break these and the screen lies

1. **No cache, ever (§0.25).** This screen is a remote control for a device elsewhere; the row
   changes without the user acting (device checks in, cron runs, another staffer acts, automation
   lifts/releases). Every MDM query spreads `MDM_NO_CACHE` (staleTime 0, refetchOnMount 'always',
   refetchOnWindowFocus). Every tab has a manual refresh button. NEVER add caching.

2. **Every command is async (§0.3, §2).** A 2xx means QUEUED (`state: READY_TO_SEND`), NOT done.
   Route all action buttons through `useMdmCommand` — it shows "acknowledged, not done", never
   "success" off the RPC return. After firing, track the `intent_id` in the queue; poll the relevant
   view until the awaited value flips (profiles/apps: `observed_at`; lost mode: overview flag; loop:
   a row in `v_mdm_active_loops`). On timeout say "device hasn't answered", NEVER "error".

3. **`enforcement_level = 0` IS the baseline `light` lock** (applied at handover step 7, stays the
   whole contract) — NOT "no restriction". Dunning is levels 1–3. Verified live: a device carrying
   the baseline profile reports level **1** (so step-7-done = `enforcement_level >= 1`). The §3.0
   ladder table's "0 = light" row is the theoretical dunning ladder, not what a handed-over device
   shows. Don't render level 0 as a dunning rung.

4. **The §3.0 box PRINTS `v_asset_mdm_story`; it never composes.** (2026-09-09, nnf-mdm migs
   281–283.) Six `*_code` / `*_th` pairs: the code picks an icon/colour and decides whether to
   poll, the `*_th` IS the sentence to show. NEVER translate a code into words, and never
   re-derive the state from `v_asset_mdm_status` — changing the wording is a DB change in one
   place. Empty `*_th` = the line doesn't apply → hide the row, don't print a bare label.
   `v_asset_mdm_status` is still the source for BUTTONS and the `may_*` flags.

5. **"How it unlocks" comes ONLY from `release_condition_code`** — never composed from
   `enforcement_origin_code` (they contradicted on real hardware). `null` ≠ unrestricted → hide the
   line. Values: CUSTOMER_PAYS / STAFF_MUST_RELEASE / AUTOMATION_WILL_REVERT / null.

6. **null is a real answer — hide the line, never render "0 days".** The why/next columns
   (`overdue_days_effective`, `next_level`, `days_until_next_level`, …) are null when the device
   isn't under a live contract (stock, repair, closed). Same for `phone_number`/`carrier_network`
   (no active SIM → "No active SIM", not blank) and `nnf_app_installed`/`app_whitelist_active`
   (`null` = never pulled, ≠ `false` = pulled-and-absent — different messages).

7. **Sub-tab visibility from per-device `may_*` flags, NOT role_code.** `may_dunning`, `may_wallpaper`,
   `may_app_control`, `may_lost_mode`/`may_location`, `may_pause`, `may_profile` — these are
   permission AND territory (a device in another branch returns all-false → no dead-end 403s).
   `AssetMdmTab.visibleSubTabs()` owns this. Don't gate on role.

8. **Error codes arrive in BOTH casings — keep both in the catalogue.** `parseMdmError` prefers
   `messageKey`, which the BE sends **lowercase** (`mdm.state.gate_already_open`), while a raw
   type-B code arrives UPPER. The i18n lookup is by exact key, so an entry filed only in upper case
   silently never matches and the user gets the BE's raw English. Add every new MDM code to
   `errors.{en,th}.json` in both cases, and compare codes with `.toUpperCase()` in FE branching.
   (This bit three pre-existing codes as well as the 2026-08-13 app-removal set.)

9. **Alerts use tsp-form `.alert`** (`alert alert-{info|success|warning|danger}` + `.alert-title` /
   `.alert-description`), not hand-rolled tone boxes. Radios use tsp-form `RadioGroup`/`RadioCircle`.
   The user flagged both during review — match the component library.

## Data-contract quick reference (verify live before trusting; see §-numbers in 131)
- `v_asset_mdm_status?asset_id=eq.<id>` — one row, everything: hardware, enforcement, pause, the
  `may_*` flags, `activity_code`, pending/last command. `enforcement_level_commanded` (was `_expected`,
  renamed mig 914). `overdue_days_raw` added mig 921 (was an accidental drop).
- `v_mdm_device_profiles_current?device_id=eq.<id>` (device_id == asset id here)
- `v_mdm_device_apps_current?asset_id=eq.<id>&is_user_app=is.true` — filter drops OS poster/proxy
  pseudo-apps (mig 905). App Store stays but has no fetchable icon → monogram fallback.
  `is_protected` (mig 232-235) = the DB forbids removing it (the NNF app today) → show a padlock,
  no button. **Never test the bundle id in the UI** — the DB owns that list, and hardcoding it
  means the next protected app ships with a working delete button.
  ⛔ `is_user_app` is a display-noise filter ONLY — never read it as "the customer installed this".
  ⛔ `is_managed: false` means "not MDM-managed", which is equally true of Apple's preinstalled
  apps (our fleet has almost no managed apps). BE ruled the boolean correct and stays; the SCREEN
  silences the "ลูกค้าติดตั้งเอง" warning for `com.apple.*`.
- `POST /rpc/fn_mdm_app_gate_status {p_serial}` (mig 243) — the app-removal window's real state.
  Read permission is **`MDM.APP_CONTROL`**, deliberately wider than the `MDM.APP_REMOVE` needed to
  open/close it: an open window is live state everyone viewing the device must see. Gives
  `can_open` + `block_code` (disable the button AND say why, without probing) and
  `open_apply_state` (the profile swap is async — only `EXECUTED` means the customer can actually
  delete anything).
- `v_asset_cellular?asset_id=eq.<id>&order=sim_kind` — ONE ROW PER SIM SLOT (PHYSICAL + ESIM), each
  with its own IMEI (both correct — dual-SIM is normal).
- `v_mdm_enforcement_pauses?asset_id=eq.<id>` — asset-scoped (mig 220 added asset_id + mode).
  `pause_id` NOT unique (contract pause covering a loaner = 2 rows) → dedupe before display.
- `v_mdm_active_loops?device_id=eq.<id>` — location loop status; poll by `next_poll_at`, not fixed.
- App icons: `https://be-media.czynet.dev/api/v1/mdm/app-icon?bundle_id=X` — 302→Apple CDN (TH→US
  fallback), 404 = no icon → draw a monogram of `app_name`. No token. App NAME always from the view.

## Verifying live
- Test users have NO enrolled devices. Verify against **production** data ("Real data" in
  `.claude/playwright-guide.md`). Dev server: `https://localhost:5173` (HTTPS).
- **Don't hardcode a test asset — enrollment changes under you.** Asset 3091, named here for
  months, went `in_mdm: false` by 2026-08-14 and now shows only 2 sub-tabs; anything past
  enrollment is untestable on it. **`in_mdm` (not the `may_*` flags) is what gates sub-tabs 2-7**,
  so a device with `may_app_control: true` can still have no App-control tab. Pick a live one:
  ```
  /v_asset_mdm_status?in_mdm=is.true&may_app_control=is.true&select=asset_id,serial_number&limit=10
  ```
  Then find it in the UI by **searching its serial** — `/admin/inventory/assets/<id>?tab=mdm`
  does NOT select the asset on a cold load (the list renders and the detail panel shows row 1);
  type the serial into the search box and click the row. Working example 2026-08-14:
  **asset 3200 / `DFD74Q7F7Y`** (42 apps incl. the protected NNF app).
- **The app-removal window's open state is hard to see in production.** Every enrolled device
  visible to `tpa_czynet` returns `can_open: false` / `GATE_DEVICE_NOT_WITH_CUSTOMER`, so the
  panel's *open* branch (countdown · "opened by" · หยุดอนุญาตตอนนี้ · the `open_apply_state`
  "still sending" line) has never been seen on screen — only verified against the RPC contract.
  Opening one for real changes a customer's device. To exercise it, ask the owner for a device
  that is actually with its customer, or stub `fn_mdm_app_gate_status` in the browser.
- `dev-api` MCP works too: `POST /rpc/login {p_username,p_password}` → `set_token` → query. The token
  expires/gets revoked often — re-login freely.
- Overflow tab strip renders labels twice (off-screen measurement rail) → Playwright
  `getByText(exact)` hits 2 elements; use `getByRole('button',{name})`. The "More ▾" trigger is
  `button[aria-label="More tabs"]`.

## Build & deploy
- Build check is **`npx tsc -b`** — NOT `tsc --noEmit`. Production build has `noUnusedLocals`, which
  `--noEmit` misses (broke a deploy once).
- Deploy: `just deploy` from repo root (see `server-and-deploy.md`) → https://nnfui.czynet.dev. Never
  commit/push/deploy unprompted.
- i18n: both `en.json` + `th.json` in the same commit; keep parity. Error keys go in `errors.*.json`
  (namespace `apiErrors`) via `parseMdmError`.

## Deal-partner shop sees enrolment only (2026-12-28)
A shop session (`isDealPartner`) knows whether a device is enrolled, nothing after that:
- Asset → MDM tab: only the enrol sub-tab; no location button, relief bar or iCloud menu box.
- Contract → Device tab: no story card, no iCloud lock box. The readiness strip stays.
- Never fetched in a shop session: `v_contract_mdm_story`, `v_contract_device_signals`, the asset story,
  `fn_asset_mdm_life_end`, `fn_mdm_relief_24h_status`. `v_asset_mdm_status` still is.
- A new MDM fact added to a screen the shop can open needs the same gate, on the query as well as the drawing.

`end_reason_code = PARTNER_STOCK_EXIT` in life-end = the shop took its own device out of stock: same rows,
no contract in the header.

## Known open BE items
- Pending-command count vs queue mismatch: `v_asset_mdm_status` can report a pending
  `REQUEST_LOCATION` (spinner shows) that has no matching pending row in `v_mdm_recent_intents`.
  Suspected: either filtered out of the queue view, or a stale pending count. FE now shows
  "Waiting for the device: <cmd>" instead of a bare spinner. Not yet filed — confirm before filing.
