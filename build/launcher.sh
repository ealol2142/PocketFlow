#!/bin/sh
# Private temporary directory holds the two packaged executables for this run.
umask 077
run=$(mktemp -d /tmp/pocketflow.XXXXXX) || exit 1
POCKETFLOW_WORKER="$run/server"
POCKETFLOW_QR="$run/qr.txt"
export POCKETFLOW_WORKER POCKETFLOW_QR
owned_pid=
report=
card_report=
session_report=
cleanup() {
    if [ -n "$owned_pid" ]; then kill "$owned_pid" 2>/dev/null; wait "$owned_pid" 2>/dev/null; fi
    if [ -n "$card_report" ]; then rm -f "$card_report"; fi
    if [ -n "$session_report" ]; then rm -f "$session_report"; fi
    rm -f "$run/connection.epub" "$POCKETFLOW_QR"
    rm -f "$run/PocketFlowUI.app" "$run/server" "$run/native.log" "$run/handshake" "$run/server.log"
    rmdir "$run" 2>/dev/null
}
trap cleanup EXIT
trap 'exit 143' HUP INT TERM

new_report() {
    report="/mnt/ext1/PocketFlow-WiFi-$$.txt"
    (set -C; : > "$report") 2>/dev/null || {
        report=$(mktemp /mnt/ext1/.pocketflow-report.XXXXXX) || return 1
        mv "$report" "$report.txt" || return 1
        report="$report.txt"
    }
}
display_report() {
    if [ -x /ebrmain/bin/openbook ]; then
        /ebrmain/bin/openbook "$report" >/dev/null 2>&1 &
    fi
}

if ! (tail -n +@PAYLOAD@ "$0" | gzip -dc | (cd "$run" && tar -xf -)) ||
   ! chmod 700 "$run/PocketFlowUI.app" "$run/server"; then
    new_report && printf '%s\n' 'PocketFlow: повреждена загрузка, либо недостаточно места во временной памяти.' 'PocketFlow could not unpack. Check storage or download again.' > "$report" && display_report
    exit 1
fi

"$run/PocketFlowUI.app" >"$run/native.log" 2>&1 &
owned_pid=$!
wait "$owned_pid"
result=$?
owned_pid=
if [ "$result" -eq 0 ]; then exit 0; fi

# A one-page EPUB opens in the built-in reader if the InkView process aborts.
new_report || exit 1
"$run/server" -recovery -card "$run/connection.epub" </dev/null >"$run/handshake" 2>"$run/server.log" &
owned_pid=$!
i=0
while [ ! -s "$run/handshake" ] && kill -0 "$owned_pid" 2>/dev/null && [ "$i" -lt 8 ]; do
    sleep 1; i=$((i+1))
done
tag=; detail=
read -r tag detail < "$run/handshake"
if [ "$tag" = READY ]; then
    session_report=$report
    {
        printf '%s\n' 'PocketFlow — доступ к файлам по Wi-Fi' ''
        printf 'Откройте адрес в браузере в той же сети Wi-Fi: %s\n\n' "$detail"
        printf '%s\n' 'Резервный режим работает 15 минут, пока читалка включена и подключена к Wi-Fi.' 'Остановить раньше можно в браузере: Устройство → Остановить сервер.'
        printf '%s\n' '' 'Use a browser on the same Wi-Fi network. Sharing lasts 15 minutes.' 'To stop early, choose Device → Stop server.'
    } > "$report"
    candidate=${report%.txt}.epub
    if [ -s "$run/connection.epub" ] && (set -C; : > "$candidate") 2>/dev/null; then
        card_report=$candidate
        if ! cat "$run/connection.epub" > "$card_report"; then
            rm -f "$card_report"
            card_report=
        fi
    fi
    if [ -n "$card_report" ] && [ -x /ebrmain/bin/openbook ]; then
        ( /ebrmain/bin/openbook "$card_report" || /ebrmain/bin/openbook "$report" ) >/dev/null 2>&1 &
    else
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
