#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
base="$(cd ../.. && pwd)"
app="$PWD/Catty-v1.0.0-rc.1"
if [[ $(uname -s):$(uname -m) != Linux:x86_64 ]]; then echo 'Linux x86-64 necessário'; exit 1; fi
python3 baixar-componentes.py
test -d auth-source/.git || git clone -q --depth 1 --branch v2.200.0 https://github.com/supabase/auth.git auth-source
[[ $(git -C auth-source rev-parse HEAD) == 2732acc2ae3ded09b71f5964decc631b8a2fe6bb ]]
npm install --prefix tools --save-exact embedded-postgres@17.12.0-beta.19 jose@6.3.1
mkdir -p "$app/scripts"
cp -- "$base"/{index.html,tsconfig.json,vite.config.ts} "$app/"
cp -a -- "$base"/{public,src,server,supabase} "$app/"
cp -- "$base/scripts/generate-pwa-icons.cjs" "$app/scripts/"
cp -a -- overlay/. "$app/"
(cd "$app" && npm ci --ignore-scripts && \
  VITE_SUPABASE_URL=https://katy-preview-config.invalid VITE_SUPABASE_PUBLISHABLE_KEY=katy-preview-public-anon-placeholder npm run build)
rm -rf -- "$app/dist-template"
mv -- "$app/dist" "$app/dist-template"
