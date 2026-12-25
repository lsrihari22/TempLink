#!/bin/sh
set -e
node_modules/.bin/prisma migrate deploy
if [ "$DEMO_RESET_ON_START" = "true" ]; then
  echo 'TRUNCATE "shares", "share_files", "reports";' | node_modules/.bin/prisma db execute --stdin --schema prisma/schema.prisma
fi
nginx
PORT=3000 exec node dist/index.js
