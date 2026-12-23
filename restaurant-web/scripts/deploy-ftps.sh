#!/usr/bin/env bash
set -euo pipefail

: "${FTPS_HOST:?FTPS_HOST must be set}"
: "${FTPS_USER:?FTPS_USER must be set}"
: "${LFTP_PASSWORD:?LFTP_PASSWORD must be set}"

if [[ ! "$FTPS_HOST" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]*$ ]] ||
   [[ ! "$FTPS_USER" =~ ^[a-zA-Z0-9_.@-]+$ ]]; then
    echo "Invalid FTPS host or username" >&2
    exit 1
fi

for page in index.html anmeldung/index.html registrierung/index.html verifizierung/index.html; do
    if [[ ! -s "out/$page" ]]; then
        echo "Missing or empty static export: out/$page" >&2
        exit 1
    fi
done
if [[ ! -d out/_next/static ]]; then
    echo "Missing static assets: out/_next/static" >&2
    exit 1
fi

# Explicit FTPS upgrades an FTP connection to TLS before authentication.
# ssl-force rejects servers without TLS; certificate and data-channel checks remain enabled.
lftp --norc -c"
    set cmd:fail-exit yes
    set cmd:move-background no
    set ftp:ssl-force yes
    set ftp:ssl-protect-data yes
    set ftp:ssl-protect-list yes
    set ftp:list-options -a
    set ssl:verify-certificate yes
    set net:max-retries 2
    set net:timeout 30
    open --env-password --user \"$FTPS_USER\" -p 21 \"ftp://$FTPS_HOST\"
    cd /app.nicoco.de
    mirror --reverse --delete --transfer-all --no-perms out .
"
