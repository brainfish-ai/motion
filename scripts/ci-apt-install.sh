#!/usr/bin/env bash
# Install apt packages on a CI runner, retrying through mirror trouble:
#
#   scripts/ci-apt-install.sh mesa-vulkan-drivers ffmpeg
#
# A mirror caught mid-sync can let `apt-get update` exit 0 with lists that
# lack a package ("no installation candidate"), and a stalled fetch can
# ignore SIGTERM. So a partial update counts as a failure, every apt call is
# killed when it overruns, and each failed attempt logs what apt sees before
# retrying with fresh lists (the last attempt from the primary archive).
set -uo pipefail

apt() {
  local limit="$1"
  shift
  sudo timeout -k 15 "$limit" apt-get -o DPkg::Lock::Timeout=60 -o Acquire::Retries=3 \
    -o Acquire::http::Timeout=30 "$@"
}

for attempt in 1 2 3; do
  if apt 180 update -qq --error-on=any && apt 300 install -y -qq --no-install-recommends "$@"; then
    exit 0
  fi
  echo "::warning::apt attempt $attempt of 3 failed for: $*"
  apt-cache policy "$@"
  grep -rhsE '^(URIs|Suites|Components):|^deb ' /etc/apt/sources.list /etc/apt/sources.list.d/ | sort -u
  sudo rm -rf /var/lib/apt/lists/*
  if [ "$attempt" = 2 ]; then
    sudo sed -i -E 's#https?://[a-z.]*azure\.archive\.ubuntu\.com#http://archive.ubuntu.com#g' \
      /etc/apt/sources.list /etc/apt/sources.list.d/* 2>/dev/null
  fi
  sleep $((attempt * 10))
done
exit 1
