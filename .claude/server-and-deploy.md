# Server & Deploy — read before SSH or deploy

One shared server hosts the frontend, the nnf API, and be-media. **paas-dock is a
different, unused server** — ignore `.claude/paas-dock-deploy.md` (kept only as history).

## The server

- Host: `nnfsup@103.208.24.76` (Traefik + Let's Encrypt, all containers on the
  `traefik-net` Docker network).
- SSH: `ssh nnfsup@103.208.24.76` (key-based; `just ssh` opens a shell).
- Same box as the nnf backend repo (`D:\dev\nnf`).

## This frontend

- **Deploy: `just deploy`** from this repo root, and nothing else: never type its
  `ssh`/`tar`/`rm` commands by hand. Works from Git Bash and from PowerShell. Run it
  only when Ton says deploy, or ends the work (the `done` skill's "send").
- **What it does** (`scripts/deploy.sh` here, `scripts/deploy-remote.sh` on the server):
  1. Stops and lists the files if anything outside `.claude/` is not committed, before
     and after the build. Then **ask Ton**; no stash, no worktree, no commit of another
     session's files.
  2. Builds, uploads `dist/` to a staging dir, checks every file arrived.
  3. Puts the new files beside the old ones, checks the new `main-*.js` loads from the
     site, and only then switches `enroll.html` and `index.html`. The site is never down,
     and a failure before the switch leaves it as it was.
  4. Removes assets that no release of the last 14 days needs, so a tab opened before
     the deploy can still load its pages.
  5. Checks the site serves the new `main-*.js` and prints it (the hash for the DONE file).
- **Undo a deploy: `just rollback`** puts back the html of the release that was live
  before. Run it again to go forward. It covers `assets/` and the two html files; files
  without a hash (`sw.js`, `pdfjs/`, `banks/`, icons) stay at the newest version.
- Releases are recorded in `/home/nnfsup/nnf-ui-releases` (`current` = the live one).
  A file put into `nnf-ui-dist/assets` by hand is removed by the next deploy. A file
  taken out of `public/` stays on the server: delete it there yourself.
- **Never replace the folder `nnf-ui-dist` itself** (rename, symlink): the container
  mounts it, and would keep serving the old one.
- **Trying a change to the scripts:** run `_ship` on a scratch folder, never the live one
  (`MSYS_NO_PATHCONV=1` or Git Bash rewrites the paths):
  `MSYS_NO_PATHCONV=1 just dist_dir=/tmp/t/live releases_dir=/tmp/t/releases site_url= _ship`
- **In PowerShell, `bash` is WSL's** and `tar`/`ssh`/`curl` are Windows' own. The scripts
  put Git's first in PATH and are called with `sh`; keep it so.
- **Why it works:** the `nnf-ui` container is a **persistent `nginx:alpine`** that
  mounts `/home/nnfsup/nnf-ui-dist` (html) + `/home/nnfsup/nnf-ui-conf/default.conf`.
  `just deploy` only changes files in the mounted dir. **If that container is ever
  missing, `deploy` stops at the check that the new `main-*.js` loads** — recreate it
  with `just serve`.
- **Edited `nginx.conf`? Run `just serve`, not `just deploy`** — `serve` re-pushes
  the conf and recreates the container. `deploy` never touches nginx config.
- Container: `nnf-ui` · URL: https://nnfui.czynet.dev
- Windows has no rsync, so the upload is a tar of the whole `dist/` (about 9 MB gzipped);
  rsync runs only on the server.
- Fallback: `just deploy-image` is the old full-image build+scp path (slow), kept in
  case the static setup ever needs replacing.
- Other just recipes: `just status`, `just logs` (tails `nnf-ui`), `just restart`,
  `just ssh`. All target the same host via the vars at the top of `justfile`.

## Containers on this server (names you'll actually use)

| Container        | What it is                          | URL / note                     |
|------------------|-------------------------------------|--------------------------------|
| `nnf-ui`         | this frontend                       | nnfui.czynet.dev               |
| `nnf-be-media`   | be-media (PDF render + media broker)| be-media.czynet.dev            |
| `nnf-misc-go`    | misc-go upload service              | misc.ecap.cc                   |
| `nnf-worker`, `nnf-cron-sweeper`, `nnf-consumer-runner`, `nnf-ws`, … | nnf backend workers | — |

(Full list: `ssh nnfsup@103.208.24.76 "docker ps --format '{{.Names}}\t{{.Image}}'"`.)

## Reading be-media logs (e.g. RENDER_FAILED debugging)

be-media's `/contract/pdf` returns a generic `{code:"RENDER_FAILED"}` 500; the real
cause is **server-side only**. Pull it:

```sh
ssh nnfsup@103.208.24.76 "docker logs --tail 80 nnf-be-media 2>&1 | grep -iE 'render|pdf|error'"
```

The renderer logs `contract pdf: render failed (contract=NNN): <real error>`.
`chromedp render: page load error net::ERR_ABORTED` = the HTML handed to headless
Chromium failed to load (malformed `data:text/html` URL or a sub-resource that
aborted) — a be-media bug, not a frontend request problem.
