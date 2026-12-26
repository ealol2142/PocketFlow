#define _POSIX_C_SOURCE 200809L
#include "device.h"
#include "inkview_abi.h"
#include "language.h"
#include "screen.h"
#include "session.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>

enum {
    FIRST_CHECK_MS = 50,
    WIFI_POLL_MS = 500,
    WIFI_ATTEMPTS = 40,
    HEALTH_POLL_MS = 1200,
    DEVICE_FIELD_BYTES = 96,
};

static enum mode mode;
static int first_show = 1, visible, exiting, requested_wifi, retries;
static char *url, *start_error;
static const char *notice;

static void check_connection(void);
static void watch_server(void);

static void paint(void) {
    if (visible && !exiting) screen_draw(mode, url, start_error ? start_error : notice);
}

static void schedule_connection(int delay) { SetHardTimer("PocketFlowWiFi", check_connection, delay); }

static void schedule_health_check(void) { SetHardTimer("PocketFlowHealth", watch_server, HEALTH_POLL_MS); }

static void write_device_field(FILE *file, const char *value) {
    size_t n = value ? strnlen(value, DEVICE_FIELD_BYTES + 1) : 0;
    if (n > DEVICE_FIELD_BYTES) n = 0;
    while (n && (value[n - 1] == '\r' || value[n - 1] == '\n'))
        n--;
    if (n && !memchr(value, '\r', n) && !memchr(value, '\n', n)) {
        fwrite(value, 1, n, file);
    }
    fputc('\n', file);
}

static void sync_device_info(void) {
    const char *system = currentLang ? currentLang() : NULL;
    int ru = system && ((!strncasecmp(system, "ru", 2) && (!system[2] || strchr("-_.@", system[2]))) ||
                        !strcasecmp(system, "rus") || !strcasecmp(system, "Russian"));
    const char *lang = ru ? "ru" : "en";
    setenv("POCKETFLOW_LANG", lang, 1);

    /* The launcher reads the first line for recovery. The worker reads the
     * next two for model detection, including when launched in recovery mode. */
    const char *path = getenv("POCKETFLOW_DEVICE_FILE");
    FILE *file = path ? fopen(path, "w") : NULL;
    if (file) {
        write_device_field(file, lang);
        fflush(file); /* Keep recovery text localized even if a model query fails. */
        write_device_field(file, GetDeviceModel ? GetDeviceModel() : NULL);
        write_device_field(file, GetSoftwareVersion ? GetSoftwareVersion() : NULL);
        fclose(file);
    }
}

static void stop_sharing(void) {
    ClearTimer(check_connection);
    ClearTimer(watch_server);
    if (mode == SHARING) session_close();
    mode = STOPPED;
    free(url);
    url = NULL;
    screen_set_qr(NULL);
    free(start_error);
    start_error = NULL;
    notice = NULL;
}

static const char *network_error(int code) {
    switch (code) {
    case NET_CANCELLED:
        return ui_text("Подключение отменено. Нажмите «Запустить».",
                       "Connection cancelled. Tap Start to try again.");
    case NET_BAD_PASSWORD:
        return ui_text("Проверьте пароль сети Wi-Fi.", "Check your Wi-Fi password.");
    case NET_NO_ADDRESS:
        return ui_text("Нет IP-адреса. Переподключитесь к Wi-Fi.", "No IP address. Reconnect to Wi-Fi.");
    default:
        return ui_text("Подключитесь к Wi-Fi и нажмите «Запустить».", "Connect to Wi-Fi and tap Start.");
    }
}

static void check_connection(void) {
    if (!visible || exiting || mode != CONNECTING) return;
    if (!(QueryNetwork() & NET_CONNECTED) && !requested_wifi) {
        requested_wifi = 1;
        int result = NetConnect(NULL);
        /* Firmware may have opened a modal network dialog and dispatched events. */
        if (exiting || mode != CONNECTING) return;
        if (result < 0 && !(QueryNetwork() & NET_CONNECTED)) {
            mode = STOPPED;
            notice = network_error(result);
            paint();
            return;
        }
        if (!visible) return;
    }
    if (QueryNetwork() & NET_CONNECTED) {
        free(start_error);
        int retry;
        start_error = session_start(&url, &retry);
        if (!start_error) {
            screen_set_qr(url);
            mode = SHARING;
            schedule_health_check();
            paint();
            return;
        }
        if (!retry) {
            mode = STOPPED;
            paint();
            return;
        }
    }
    if (++retries < WIFI_ATTEMPTS) {
        schedule_connection(WIFI_POLL_MS);
        return;
    }
    mode = STOPPED;
    notice = network_error(0);
    paint();
}

static void watch_server(void) {
    if (mode != SHARING || exiting) return;
    char *failure = session_failure();
    if (!failure) {
        schedule_health_check();
        return;
    }
    stop_sharing();
    start_error = failure;
    paint();
}

static void start_sharing(void) {
    stop_sharing();
    mode = CONNECTING;
    requested_wifi = retries = 0;
    paint();
    schedule_connection(FIRST_CHECK_MS);
}

static void toggle(void) {
    if (mode == STOPPED)
        start_sharing();
    else {
        stop_sharing();
        paint();
    }
}

static void leave(void) {
    if (exiting) return;
    exiting = 1;
    stop_sharing();
    CloseApp();
}

static int handle(int event, int a, int b) {
    if (exiting && event != EVT_EXIT) return 0;
    switch (event) {
    case EVT_INIT:
        fputs("Инициализация экрана.\n", stderr);
        SetPanelType(PANEL_DISABLED);
        return 1;
    case EVT_SHOW:
    case EVT_FOREGROUND:
        if (exiting) return 1;
        sync_device_info();
        visible = 1;
        if (first_show) {
            first_show = 0;
            fputs("Открытие первого экрана.\n", stderr);
            start_sharing();
        } else {
            paint();
            if (mode == CONNECTING) schedule_connection(FIRST_CHECK_MS);
        }
        return 1;
    case EVT_ORIENTATION:
        SetOrientation(a);
        paint();
        return 1;
    case EVT_HIDE:
    case EVT_BACKGROUND:
        visible = 0;
        if (mode == SHARING) stop_sharing();
        return 1;
    case EVT_EXIT:
        exiting = 1;
        stop_sharing();
        screen_close();
        return 1;
    case EVT_KEYPRESS:
        switch (a) {
        case KEY_BACK:
        case KEY_HOME:
        case KEY_LEFT:
        case KEY_PREV:
        case KEY_PREV2:
            leave();
            return 1;
        case KEY_OK:
        case KEY_RIGHT:
        case KEY_NEXT:
        case KEY_NEXT2:
            toggle();
            return 1;
        default:
            return 0;
        }
    case EVT_POINTERUP:

        switch (screen_button(a, b)) {
        case EXIT_BUTTON:
            leave();
            return 1;
        case TOGGLE_BUTTON:
            toggle();
            return 1;
        default:
            return 0;
        }
    default:
        return 0;
    }
}

int device_main(void) {
    InkViewMain(handle);
    return first_show ? 73 : 0;
}
