load_programs() {
    # PB Community Market owns the shortcut and installs both programs beside it.
    bundle="$(dirname "$0")/.pocketflow"
    cp "$bundle/ui" "$run/PocketFlowUI.app" &&
        cp "$bundle/server" "$run/server"
}
