#!/usr/bin/env bash
# Example step for the independently approved, serialized existing QA job.
set -euo pipefail
umask 077
npm_config_loglevel=error
export npm_config_loglevel
unset DEBUG PWDEBUG DEBUG_FILE NODE_DEBUG
: "${RM366_QA_LIVE:?approval required in rm-qa-render-dev}"
: "${RM366_QA_ENVIRONMENT:?protected environment required}"
: "${RM366_QA_INPUT:?path to the owner-verified attempt JSON}"
: "${RM366_QA_PRODUCT:?path to the exact approved product checkout}"
: "${RM366_QA_JOURNAL:?new private path for the attempt journal}"
: "${RM_QA_RESTAURANT_PASSWORD:?protected Restaurant test identity}"
: "${RM_QA_RECEPTION_PASSWORD:?protected Reception test identity}"
qa366_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
exec node "$qa366_dir/qa366-hosted.cjs"
