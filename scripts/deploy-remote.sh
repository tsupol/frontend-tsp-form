# Runs ON THE SERVER, sent there by scripts/deploy.sh.
#
#   <releases>/current            id of the release that is live
#   <releases>/<id>/*.html        its html, for a rollback
#   <releases>/<id>/files.txt     the assets it needs
#   <releases>/<id>/last-live     touched when another release replaced it
#
# The live dir is a bind mount of the nginx container: only ever write files
# into it. Replacing the dir itself leaves nginx serving the old one.
set -euo pipefail
KEEP_DAYS=14

stop() { echo "STOPPED: $*" >&2; exit 1; }

command=${1:?}
live=${2:?}
releases=${3:?}
[ "$command" != publish ] || { id=${4:?}; trap 'rm -rf -- "${releases:?}/.incoming-${id:?}"' EXIT; }
[ -d "$live" ] || stop "$live does not exist"
mkdir -p "$releases"
exec 9> "$releases/.lock"
flock -w 120 9 || stop "another deploy is still running"

current=$(cat "$releases/current" 2>/dev/null || true)

assets_of() { (cd "$1/assets" && find . -type f -printf '%P\n' | LC_ALL=C sort); }

# mv within the dir, so a visitor gets the old page or the new one, never half.
put_html() {
  local f
  for f in enroll.html index.html; do
    cp "$1/$f" "$live/.$f.new"
    chmod 644 "$live/.$f.new"
    mv -f "$live/.$f.new" "$live/$f"
  done
}

switch_to() {
  [ -z "$current" ] || touch "$releases/$current/last-live"
  put_html "$releases/$1"
  echo "$1" > "$releases/current"
}

case "$command" in

publish)
  list=${5:?} url=${6:?}
  incoming="$releases/.incoming-$id"

  got=$(cd "$incoming" && find . -type f -printf '%s %p\n' | LC_ALL=C sort | sha256sum | cut -d' ' -f1)
  [ "$got" = "$list" ] || stop "the upload is not complete. The live site was not touched."
  for f in $(grep -oh 'assets/[^"]*' "$incoming/index.html" "$incoming/enroll.html"); do
    [ -f "$incoming/$f" ] || stop "the html needs $f, which was not uploaded. The live site was not touched."
  done

  # First run: what is live now was never recorded, and must survive the prune.
  if [ -z "$current" ]; then
    current="$(date +%Y%m%d-%H%M%S)-before"
    mkdir "$releases/$current"
    cp "$live/index.html" "$live/enroll.html" "$releases/$current/"
    assets_of "$live" > "$releases/$current/files.txt"
    echo "$current" > "$releases/current"
  fi

  mkdir "$releases/$id"
  cp "$incoming/index.html" "$incoming/enroll.html" "$releases/$id/"
  assets_of "$incoming" > "$releases/$id/files.txt"

  # Everything but the html, beside what is already there.
  rsync -rlt --chmod=D755,F644 --exclude=/index.html --exclude=/enroll.html "$incoming/" "$live/"
  if [ "$url" != - ]; then
    main=$(grep -o 'assets/main-[A-Za-z0-9_-]*\.js' "$incoming/index.html" | head -1)
    curl -fsS --max-time 30 -o /dev/null "$url/$main" \
      || stop "$url/$main does not load. The live html was not changed."
  fi
  switch_to "$id"

  # Prune: a release goes KEEP_DAYS after it was last live, an asset goes when
  # no release left needs it.
  for dir in "$releases"/[0-9]*/; do
    dir=${dir%/}
    [ "${dir##*/}" != "$id" ] || continue
    stamp="$dir/last-live"
    [ -f "$stamp" ] || stamp="$dir/files.txt"   # never went live: a failed deploy
    if [ -n "$(find "$stamp" -mtime +$((KEEP_DAYS - 1)))" ]; then
      rm -f -- "$dir/index.html" "$dir/enroll.html" "$dir/files.txt" "$dir/last-live"
      rmdir -- "$dir"
    fi
  done
  [ -s "$releases/$id/files.txt" ] || stop "live, but its asset list is empty, so nothing was pruned"
  needed=$(cat "$releases"/[0-9]*/files.txt | LC_ALL=C sort -u)
  gone=$(LC_ALL=C comm -23 <(assets_of "$live") <(echo "$needed"))
  if [ -n "$gone" ]; then
    while IFS= read -r f; do rm -f -- "${live:?}/assets/${f:?}"; done <<< "$gone"
  fi
  find "$releases" -maxdepth 1 -name '.incoming-*' -mtime +0 -exec rm -rf -- {} +
  echo "Kept $(ls -d "$releases"/[0-9]*/ | wc -l) releases, $(assets_of "$live" | wc -l) assets ($(du -sh "$live/assets" | cut -f1)); removed $(printf '%s' "$gone" | grep -c . || true) old assets"
  ;;

# Back to the release that was live before this one. Twice = forward again.
rollback)
  back=$(ls -t "$releases"/[0-9]*/last-live 2>/dev/null | while IFS= read -r f; do
    d=${f%/last-live}; [ "${d##*/}" = "$current" ] || { echo "${d##*/}"; break; }
  done)
  [ -n "$back" ] || stop "no earlier release to go back to"
  while IFS= read -r f; do
    [ -f "$live/assets/$f" ] || stop "$back needs assets/$f, which is gone"
  done < "$releases/$back/files.txt"
  switch_to "$back"
  echo "Went back from $current to $back"
  ;;

*) stop "unknown command: $command" ;;
esac
