#!/usr/bin/env sh
# Copy the package and the carbon dataset next to the Vercel function, then deploy:
#   sh sync.sh && vercel deploy --prod --yes
set -e
cd "$(dirname "$0")"
rm -rf wattwindow data
cp -r ../wattwindow wattwindow
mkdir -p data && cp -r ../data/carbon data/carbon
find wattwindow -name __pycache__ -type d -prune -exec rm -rf {} +
