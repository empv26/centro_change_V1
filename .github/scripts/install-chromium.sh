#!/usr/bin/env bash
# Install the locked Playwright browser and its Ubuntu dependencies on the disposable runner.
set -euo pipefail

if [[ ${RUNNER_ENVIRONMENT:-} != github-hosted || ${RUNNER_OS:-} != Linux ]]; then
    echo 'Browser setup requires the GitHub-hosted Linux runner.' >&2
    exit 1
fi

# Chromium needs Ubuntu packages. An unrelated third-party repository on the
# runner has returned HTTP 403 while Playwright refreshes the apt index.
test -r /etc/apt/sources.list.d/ubuntu.sources
apt_override=$(sudo mktemp /etc/apt/apt.conf.d/99-centrochange-chromium-XXXXXXXX)
trap 'sudo unlink -- "$apt_override"' EXIT
printf '%s\n' \
    'Dir::Etc::sourcelist "/etc/apt/sources.list.d/ubuntu.sources";' \
    'Dir::Etc::sourceparts "-";' \
    'APT::Get::List-Cleanup "false";' | sudo tee "$apt_override" >/dev/null

./node_modules/.bin/playwright install --with-deps chromium
