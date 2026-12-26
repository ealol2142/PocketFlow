#!/bin/sh
# PocketFlow desktop icon shortcuts require this launcher.
# Private temporary directory holds the two packaged executables for this run.
umask 077
run=$(mktemp -d /tmp/pocketflow.XXXXXX) || exit 1
POCKETFLOW_WORKER="$run/server"
POCKETFLOW_QR="$run/qr.txt"
POCKETFLOW_DEVICE_FILE="$run/reader-info"
export POCKETFLOW_WORKER POCKETFLOW_QR POCKETFLOW_DEVICE_FILE
owned_pid=
pages=
cleanup() {
    if [ -n "$owned_pid" ]; then kill "$owned_pid" 2>/dev/null; wait "$owned_pid" 2>/dev/null; fi
    if [ -n "$pages" ]; then
        rm -f "$pages/connection.txt" "$pages/connection.epub"
        rmdir "$pages" 2>/dev/null
    fi
    rm -f "$POCKETFLOW_DEVICE_FILE" "$POCKETFLOW_QR"
    rm -f "$run/PocketFlowUI.app" "$run/server" "$run/native.log" "$run/handshake" "$run/server.log"
    rmdir "$run" 2>/dev/null
}
trap cleanup EXIT
trap 'exit 143' HUP INT TERM

# openbook can acknowledge a request before the reader opens the file. Keep
# only the page it needs on the mounted volume, outside the library root.
prepare_pages() {
    [ -x /ebrmain/bin/openbook ] || return 1
    pages=$(mktemp -d /mnt/ext1/applications/.pocketflow-XXXXXX) || return 1
    card="$pages/connection.epub"
    report="$pages/connection.txt"
}

display_report() {
    /ebrmain/bin/openbook "$report" >/dev/null 2>&1 || return 1
    # Without a live worker, give the reader time to consume the queued file.
    if [ -z "$owned_pid" ]; then sleep 3; fi
}

if ! (tail -n +@PAYLOAD@ "$0" | gzip -dc | (cd "$run" && tar -xf -)) ||
   ! chmod 700 "$run/PocketFlowUI.app" "$run/server"; then
    prepare_pages && printf '%s\n' 'PocketFlow: повреждена загрузка, либо недостаточно места во временной памяти.' 'PocketFlow could not unpack. Check storage or download again.' > "$report" && display_report
    exit 1
fi

case "$1" in
    --install-icon|--restore-icon)
        prepare_pages || exit 1
        action=${1#--}
        umask 022
        "$run/server" -desktop-icon "${action%-icon}" > "$report" 2>&1
        status=$?
        display_report
        exit "$status"
        ;;
esac

# The standalone download registers the same shortcut as the PBI installer.
# PFStart.app and renamed copies leave the Applications menu untouched.
POCKETFLOW_SETUP_MENU=0
if [ "${0##*/}" = "PocketFlow.app" ]; then POCKETFLOW_SETUP_MENU=1; fi
export POCKETFLOW_SETUP_MENU
"$run/PocketFlowUI.app" >"$run/native.log" 2>&1 &
owned_pid=$!
wait "$owned_pid"
result=$?
owned_pid=
if [ "$result" -eq 0 ]; then exit 0; fi

# A one-page EPUB opens in the built-in reader if the InkView process aborts.
prepare_pages || exit 1
POCKETFLOW_LANG=en
if [ -s "$POCKETFLOW_DEVICE_FILE" ]; then
    read -r language < "$POCKETFLOW_DEVICE_FILE"
    if [ "$language" = ru ]; then POCKETFLOW_LANG=ru; fi
fi
export POCKETFLOW_LANG
"$run/server" -recovery -card "$card" </dev/null >"$run/handshake" 2>"$run/server.log" &
owned_pid=$!
i=0
while [ ! -s "$run/handshake" ] && kill -0 "$owned_pid" 2>/dev/null && [ "$i" -lt 8 ]; do
    sleep 1; i=$((i+1))
done
tag=; detail=
read -r tag detail < "$run/handshake"
if [ "$tag" = READY ]; then
    if [ ! -s "$card" ] || ! /ebrmain/bin/openbook "$card" >/dev/null 2>&1; then
        {
            printf 'PocketFlow\n\n%s\n\n' "$detail"
            if [ "$POCKETFLOW_LANG" = ru ]; then
                printf '%s\n' 'Откройте адрес в браузере в той же сети Wi-Fi.' 'Доступ без пароля на 15 минут. Для отключения выберите «Устройство» → «Остановить сервер».'
            else
                printf '%s\n' 'Open this address on the same Wi-Fi network.' 'No password required. Sharing stops in 15 minutes. To stop sooner, choose Device → Stop server.'
            fi
        } > "$report" && display_report || exit 1
    fi
    wait "$owned_pid"
    owned_pid=
else
    kill "$owned_pid" 2>/dev/null
    wait "$owned_pid" 2>/dev/null
    owned_pid=
    {
        printf 'PocketFlow — не удалось запустить сервер.\nCould not start the server. UI exit code %s\n' "$result"
        if [ "$tag" = ERR ] || [ "$tag" = RETRY ]; then printf 'Ошибка сервера: %s\n' "$detail"; fi
        printf 'Последние сообщения:\n'
        tail -n 6 "$run/native.log" | cut -c 1-220
        head -n 4 "$run/server.log" | cut -c 1-220
    } > "$report"
    display_report
fi
exit 0
