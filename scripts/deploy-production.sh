#!/usr/bin/env bash
set -euo pipefail

if [[ ${WORKERS_CI:-} != 1 || ${WORKERS_CI_BRANCH:-} != main ]]; then
  echo "Production deployment requires a Cloudflare build of main." >&2
  exit 1
fi

: "${CONVEX_DEPLOY_KEY:?Missing Convex production deploy key}"
if [[ ${PUBLIC_CONVEX_URL:-} != https://notable-bat-963.convex.cloud ||
      ${PUBLIC_CONVEX_SITE_URL:-} != https://notable-bat-963.convex.site ]]; then
  echo "Unexpected Convex production URLs." >&2
  exit 1
fi

# Check the key's target before publishing functions, then ship the checked Worker.
vp exec convex deploy --typecheck enable \
  --cmd-url-env-var-name CONVEX_TARGET_URL \
  --cmd 'test "$CONVEX_TARGET_URL" = "$PUBLIC_CONVEX_URL"'
# Native warnings use whole GB. Check smaller thresholds on each release
# without putting a monitoring job on the production deployment.
if ! vp exec convex deployment usage --json | vp exec node scripts/usage.mjs; then
  echo "Warning: Convex usage report unavailable. Check the deployment dashboard." >&2
fi
unset CONVEX_DEPLOY_KEY
vp exec cf deploy --prebuilt

site=https://oddbird.azene.co
old=https://oddbird.azene-guy.workers.dev
for attempt in {1..12}; do
  # A stale cookie exercises the Worker-to-Convex lookup without a real account.
  # It must resolve to a guest page, never to the account connection error.
  if curl -fsS --max-time 10 "$site/" | grep 'Oddbird' >/dev/null &&
     curl -fsS --max-time 10 -b '__Secure-better-auth.session_token=expired' "$site/" | grep -F 'home:null,failed:false' >/dev/null &&
     [[ $(curl -fsS --max-time 10 "$site/api/auth/get-session") == null ]] &&
     [[ $(curl -sS --max-time 10 -o /dev/null -w '%{http_code} %{redirect_url}' "$old/room/ABC123") == "308 $site/room/ABC123" ]]; then
    echo "Verified the production site, account lookup, session endpoint and room redirect."
    exit 0
  fi
  sleep 5
done
echo "Could not verify the production site, session endpoint and redirect." >&2
exit 1
