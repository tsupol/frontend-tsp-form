# Runs on this PC, called by `just deploy` / `just rollback`. How it works and
# how to roll back: .claude/server-and-deploy.md
#
# Call it with `sh`, never `bash`: started from PowerShell, `bash` is WSL's.
set -eu
set -o pipefail
# Same reason: Windows has its own tar, ssh and curl earlier in PATH.
PATH="/usr/bin:/mingw64/bin:$PATH"

stop() { echo "STOPPED: $*" >&2; exit 1; }
remote() { ssh -o ConnectTimeout=20 "$host" bash -s -- "$@" < scripts/deploy-remote.sh; }
main_of() { grep -o 'assets/main-[A-Za-z0-9_-]*\.js' | head -1; }

command=$1; shift
case "$command" in

# check <head>: everything that can end up in the build is committed, and
# nobody committed since `just` started. .claude/ never reaches the build.
check)
  dirty=$(git status --porcelain --untracked-files=all -- . ':(exclude).claude')
  if [ -n "$dirty" ]; then
    echo "$dirty" >&2
    stop "not committed (list above). Nothing was sent. Ask Ton; no stash, no worktree."
  fi
  [ "$(git rev-parse --short HEAD)" = "$1" ] || stop "a new commit came in during the build. Run it again."
  ;;

# ship <host> <live dir> <releases dir> <site url>
ship)
  host=$1 live=$2 releases=$3 url=$4
  [ -f dist/index.html ] || stop "dist/ has no index.html"
  id="$(date +%Y%m%d-%H%M%S)-$(git rev-parse --short HEAD)"
  incoming="$releases/.incoming-$id"
  main=$(main_of < dist/index.html)
  # Name and size of every file, so a cut upload can't pass for a whole one.
  list=$(cd dist && find . -type f -printf '%s %p\n' | LC_ALL=C sort | sha256sum | cut -d' ' -f1)

  echo "Uploading $id ($main)"
  tar -C dist -czf - . | ssh -o ConnectTimeout=20 "$host" "mkdir -p '$incoming' && tar -C '$incoming' -xzf -" \
    || stop "the upload failed. The live site was not touched."
  # "-" stands for no url: ssh drops an empty argument.
  remote publish "$live" "$releases" "$id" "$list" "${url:--}"

  [ -n "$url" ] || { echo "No site url: live check skipped"; exit 0; }
  now=$(curl -fsS --max-time 30 "$url/" | main_of)
  [ "$now" = "$main" ] || stop "$url serves $now, expected $main"
  echo "Live: $url  ${main#assets/}"
  ;;

# rollback <host> <live dir> <releases dir> <site url>
rollback)
  host=$1 live=$2 releases=$3 url=$4
  remote rollback "$live" "$releases"
  [ -z "$url" ] || echo "Live: $url  $(curl -fsS --max-time 30 "$url/" | main_of)"
  ;;

*) stop "unknown command: $command" ;;
esac
