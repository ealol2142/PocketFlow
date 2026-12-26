load_programs() {
    # PFStart.app and renamed copies leave the Applications menu untouched.
    if [ "${0##*/}" = "PocketFlow.app" ]; then POCKETFLOW_SETUP_MENU=1; fi
    tail -n +@PAYLOAD@ "$0" | gzip -dc | (cd "$run" && tar -xf -)
}
