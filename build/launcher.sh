#!/bin/sh
# Private temporary directory holds the two packaged executables for this run.
umask 077
run=$(mktemp -d /tmp/pocketflow.XXXXXX) || exit 1
POCKETFLOW_WORKER="$run/server"
POCKETFLOW_QR="$run/qr.txt"
POCKETFLOW_DEVICE_FILE="$run/reader-info"
export POCKETFLOW_WORKER POCKETFLOW_QR POCKETFLOW_DEVICE_FILE
owned_pid=
report="$run/connection.txt"
card="$run/connection.epub"
cleanup() {
    if [ -n "$owned_pid" ]; then kill "$owned_pid" 2>/dev/null; wait "$owned_pid" 2>/dev/null; fi
    rm -f "$report" "$card" "$POCKETFLOW_DEVICE_FILE" "$POCKETFLOW_QR"
    rm -f "$run/PocketFlowUI.app" "$run/server" "$run/native.log" "$run/handshake" "$run/server.log"
    rmdir "$run" 2>/dev/null
}
trap cleanup EXIT
trap 'exit 143' HUP INT TERM

# Keep connection information outside the indexed book storage, even on failure.
display_report() {
    if [ -x /ebrmain/bin/openbook ]; then
        /ebrmain/bin/openbook "$report" >/dev/null 2>&1
    fi
}

if ! (tail -n +@PAYLOAD@ "$0" | gzip -dc | (cd "$run" && tar -xf -)) ||
   ! chmod 700 "$run/PocketFlowUI.app" "$run/server"; then
    printf '%s\n' 'PocketFlow: повреждена загрузка, либо недостаточно места во временной памяти.' 'PocketFlow could not unpack. Check storage or download again.' > "$report" && display_report
    exit 1
fi

"$run/PocketFlowUI.app" >"$run/native.log" 2>&1 &
owned_pid=$!
wait "$owned_pid"
result=$?
owned_pid=
if [ "$result" -eq 0 ]; then exit 0; fi

# A one-page EPUB opens in the built-in reader if the InkView process aborts.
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
        } > "$report"
        display_report
    fi
    wait "$owned_pid"
    owned_pid=
else
    {
        printf 'PocketFlow — не удалось запустить сервер.\nCould not start the server. UI exit code %s\n' "$result"
        if [ "$tag" = ERR ]; then printf 'Ошибка сервера: %s\n' "$detail"; fi
        printf 'Последние сообщения:\n'
        tail -n 6 "$run/native.log" | cut -c 1-220
        head -n 4 "$run/server.log" | cut -c 1-220
    } > "$report"
    display_report
fi
exit 0
