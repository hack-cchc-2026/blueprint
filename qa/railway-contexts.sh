#!/bin/sh
# Prepare isolated, uploadable Docker build contexts from a committed revision.
# Does not access Railway or include the worktree, service configuration, or QA evidence.
set -eu
cd "$(dirname "$0")/.."
revision=$(git rev-parse --verify "${1:-HEAD}^{commit}")
umask 077
root=$(mktemp -d "${TMPDIR:-/tmp}/destraba-build.XXXXXX")
mkdir "$root/api" "$root/worker-wa" "$root/web"
extract() {
  service=$1
  tree=$2
  shift 2
  git archive --format=tar -o "$root/source.tar" "$revision:$tree" "$@"
  tar -xf "$root/source.tar" -C "$root/$service"
}
for service in api worker-wa; do
  extract "$service" back package.json package-lock.json tsconfig.base.json \
    packages/shared/src packages/shared/package.json packages/shared/tsconfig.json \
    "$service/src" "$service/package.json" "$service/tsconfig.json" "$service/Dockerfile"
  cp "$root/$service/$service/Dockerfile" "$root/$service/Dockerfile"
done
extract api back api/docker-entrypoint.sh packages/database/package.json packages/database/tsconfig.json \
  packages/database/src packages/database/prisma
extract web front package.json package-lock.json tsconfig.json vite.config.ts index.html src nginx.conf Dockerfile
mkdir "$root/web/shared"
extract web/shared back/packages/shared/src .
# Railway takes one source directory. Compose supplies this directory through additional_contexts.
sed 's|^COPY --from=shared / /back/packages/shared/src/$|COPY shared/ /back/packages/shared/src/|' \
  "$root/web/Dockerfile" > "$root/web/Dockerfile.new"
grep -qx 'COPY shared/ /back/packages/shared/src/' "$root/web/Dockerfile.new"
mv "$root/web/Dockerfile.new" "$root/web/Dockerfile"
printf '%s\n' "$revision" > "$root/revision"
printf '%s\n' "$root"
