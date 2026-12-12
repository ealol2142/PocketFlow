#include "device.h"
#include "logo.h"
#include "inkview_abi.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "session.h"

enum mode { STOPPED, CONNECTING, SHARING };
struct rect { int x, y, w, h; };

static enum mode mode;
static int first_show = 1, visible, exiting, requested_wifi, retries;
static char *url, *start_error;
enum { QR_MAX = 65 };
static unsigned char qr[QR_MAX][QR_MAX];
static int qr_side;
static const char *notice;
static iv_font *headline, *value, *body;
static int font_unit;
static struct rect action, exit_button;

static void check_connection(void);
static void watch_server(void);

static int min(int a, int b) { return a < b ? a : b; }

static void close_fonts(void) {
    if (headline) CloseFont(headline);
    if (value) CloseFont(value);
    if (body) CloseFont(body);
    headline = value = body = NULL;
    font_unit = 0;
}

static iv_font *open_font(int bold, int size) {
    const char *name = iv_get_default_font(bold);
    return OpenFont(name ? name : (bold ? "LiberationSans-Bold" : "LiberationSans"), size, 1);
}

static void label(iv_font *font, int color, struct rect r, const char *str, int align) {
    if (!str || !font) return;
    SetFont(font, color);
    DrawTextRect(r.x, r.y, r.w, r.h, str, align | VALIGN_MIDDLE);
}

/* Use horizontal runs so InkView only repaints the inked parts of the mark. */
static void draw_mark(int left, int top, int size) {
    for (int y = 0; y < 48; y++) {
        int x = 0;
        while (x < 48) {
            if (!(mark[y] & (1ULL << (47-x)))) { x++; continue; }
            int first = x++;
            while (x < 48 && (mark[y] & (1ULL << (47-x)))) x++;
            FillArea(left + first*size/48, top + y*size/48,
                     x*size/48 - first*size/48, (y+1)*size/48 - y*size/48, BLACK);
        }
    }
}

static void pair(struct rect box, const char *ru, const char *en) {
    struct rect line = {box.x, box.y, box.w, box.h / 2};
    label(body, BLACK, line, ru, ALIGN_CENTER);
    line.y += line.h;
    label(body, BLACK, line, en, ALIGN_CENTER);
}

static void draw_button(struct rect r, int solid, const char *text) {
    FillArea(r.x, r.y, r.w, r.h, BLACK);
    if (!solid) FillArea(r.x + 4, r.y + 4, r.w - 8, r.h - 8, WHITE);
    label(value, solid ? WHITE : BLACK, r, text, ALIGN_CENTER);
}

/* The worker includes the URL to prevent showing a previous connection's QR.
 * Rows include the four white modules at each edge of the code. */
static int load_qr(const char *address) {
    const char *path = getenv("POCKETFLOW_QR");
    FILE *file = path ? fopen(path, "r") : NULL;
    if (!file) return 0;
    char header[130], row[QR_MAX + 2];
    int side = 0, y = 0;
    if (!fgets(header, sizeof(header), file)) goto invalid;
    header[strcspn(header, "\r\n")] = 0;
    if (strcmp(header, address)) goto invalid;
    do {
        if (!fgets(row, sizeof(row), file)) goto invalid;
        int n = (int)strspn(row, "01");
        if (!side) side = n;
        if (n != side || n < 29 || n > QR_MAX || (n - 29) % 4 || row[n] != '\n') goto invalid;
        for (int x = 0; x < n; x++) qr[y][x] = row[x] == '1';
        y++;
    } while (y < side);
    if (fgetc(file) != EOF || ferror(file)) goto invalid;
    fclose(file);
    return side;
invalid:
    fclose(file);
    return 0;
}

static void draw_qr(struct rect area) {
    if (!qr_side) return;
    int scale = min(area.w, area.h) / qr_side;
    if (!scale) return;
    int left = area.x + (area.w - scale * qr_side) / 2;
    int top = area.y + (area.h - scale * qr_side) / 2;
    for (int y = 0; y < qr_side; y++) {
        int x = 0;
        while (x < qr_side) {
            if (!qr[y][x]) { x++; continue; }
            int start = x;
            while (x < qr_side && qr[y][x]) x++;
            FillArea(left + start * scale, top + y * scale,
                     (x - start) * scale, scale, BLACK);
        }
    }
}

static void paint(void) {
    if (!visible || exiting) return;
    int w = ScreenWidth(), h = ScreenHeight();
    if (w <= 0 || h <= 0) return;
    /* Both tap targets finish above the middle of the physical display. */
    int unit = min(w, h);
    if (unit != font_unit) {
        close_fonts();
        headline = open_font(1, unit / 18);
        value = open_font(1, unit / 25);
        body = open_font(0, unit / 34);
        font_unit = unit;
    }
    int margin = w / 21, gap = w / 55, width = w - 2 * margin;
    action = (struct rect){margin, h * 37 / 100, (width - gap) * 3 / 5, h * 11 / 100};
    exit_button = (struct rect){action.x + action.w + gap, action.y,
                                width - action.w - gap, action.h};
    ClearScreen();
    int height = h * 7 / 100, logo = min(unit / 13, height - 6);
    draw_mark(margin, (height - logo) / 2, logo);
    int title_x = margin + logo + unit / 120;
    label(headline, BLACK, (struct rect){title_x, 0, w/2-title_x, height}, "PocketFlow", ALIGN_LEFT);
    if (mode == SHARING)
        pair((struct rect){w / 2, 0, w / 2 - margin, height},
             "В той же сети Wi-Fi", "On the same Wi-Fi");
    FillArea(margin, height, width, 3, BLACK);
    if (mode == SHARING) {
        label(value, BLACK, (struct rect){margin, h * 8 / 100, width, h * 6 / 100}, url, ALIGN_CENTER);
        if (qr_side)
            draw_qr((struct rect){margin, h * 14 / 100, width, h * 22 / 100});
        else
            pair((struct rect){margin, h * 19 / 100, width, h * 10 / 100},
                 "Откройте адрес в браузере.", "Open the address in your browser.");
    } else {
        int waiting = mode == CONNECTING;
        pair((struct rect){margin, h / 10, width, h * 9 / 100},
             waiting ? "Подключение к Wi-Fi…" : "Доступ по Wi-Fi остановлен",
             waiting ? "Connecting to Wi-Fi…" : "Wi-Fi sharing stopped");
        const char *detail = start_error ? start_error : notice;
        if (detail)
            label(body, BLACK, (struct rect){margin, h / 5, width, h * 16 / 100}, detail, ALIGN_CENTER);
    }
    draw_button(action, 1, mode == SHARING ? "Остановить / Stop" :
                          mode == CONNECTING ? "Отменить / Cancel" : "Запустить / Start");
    draw_button(exit_button, 0, "Выход / Exit");
    if (mode == SHARING && qr_side)
        pair((struct rect){margin, h * 50 / 100, width, h * 10 / 100},
             "Сканируйте QR-код или введите адрес в браузере.",
             "Scan the QR code or open the address in your browser.");
    pair((struct rect){margin, h * 62 / 100, width, h * 9 / 100},
         "Назад — выход. Вперёд — запуск или остановка.",
         "Back to exit. Next to start or stop sharing.");
    pair((struct rect){margin, h * 75 / 100, width, h * 9 / 100},
         "Доступ без пароля. Используйте доверенную сеть.",
         "No password required. Use a trusted network.");
    FullUpdate();
}

static void stop_sharing(void) {
    ClearTimer(check_connection);
    ClearTimer(watch_server);
    if (mode == SHARING) session_close();
    mode = STOPPED;
    free(url); url = NULL;
    qr_side = 0;
    free(start_error); start_error = NULL;
    notice = NULL;
}

static const char *network_error(int code) {
    switch (code) {
    case -12: return "Подключение отменено. Нажмите «Запустить».\nConnection cancelled. Tap Start to try again.";
    case -37: return "Проверьте пароль сети Wi-Fi.\nCheck your Wi-Fi password.";
    case -36: return "Нет IP-адреса. Переподключитесь к Wi-Fi.\nNo IP address. Reconnect to Wi-Fi.";
    default:  return "Подключитесь к Wi-Fi и нажмите «Запустить».\nConnect to Wi-Fi and tap Start.";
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
        start_error = session_start(&url);
        if (!start_error) {
            qr_side = load_qr(url);
            mode = SHARING;
            SetHardTimer("PocketFlowHealth",watch_server,1200);
            paint();
            return;
        }
        if (!strstr(start_error, "Wi-Fi") && !strstr(start_error, "IP-адрес")) {
            mode = STOPPED;
            paint();
            return;
        }
    }
    if (++retries < 40) {
        SetHardTimer("PocketFlowWiFi", check_connection, 500);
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
        SetHardTimer("PocketFlowHealth",watch_server,1200);
        return;
    }
    stop_sharing();
    start_error=failure;
    paint();
}

static void start_sharing(void) {
    stop_sharing();
    mode = CONNECTING;
    requested_wifi = retries = 0;
    paint();
    SetHardTimer("PocketFlowWiFi", check_connection, 50);
}

static void toggle(void) {
    if (mode == STOPPED) start_sharing();
    else { stop_sharing(); paint(); }
}

static void leave(void) {
    if (exiting) return;
    exiting = 1;
    stop_sharing();
    CloseApp();
}

static int contains(struct rect r, int x, int y) {
    return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

static int handle(int event, int a, int b) {
    if (exiting && event != EVT_EXIT) return 0;
    switch (event) {
    case EVT_INIT:
        fputs("Инициализация экрана.\n",stderr);
        SetPanelType(PANEL_DISABLED);
        return 1;
    case EVT_SHOW:
    case EVT_FOREGROUND:
        if (exiting) return 1;
        visible = 1;
        if (first_show) {
            first_show = 0;
            fputs("Открытие первого экрана.\n",stderr);
            start_sharing();
        } else {
            paint();
            if (mode == CONNECTING) SetHardTimer("PocketFlowWiFi", check_connection, 50);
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
        close_fonts();
        return 1;
    case EVT_KEYPRESS:
        switch (a) {
        case KEY_BACK: case KEY_HOME: case KEY_LEFT: case KEY_PREV: case KEY_PREV2:
            leave(); return 1;
        case KEY_OK: case KEY_RIGHT: case KEY_NEXT: case KEY_NEXT2:
            toggle(); return 1;
        default: return 0;
        }
    case EVT_POINTERUP:
        if (contains(exit_button, a, b)) { leave(); return 1; }
        if (contains(action, a, b)) { toggle(); return 1; }
        return 0;
    default: return 0;
    }
}

int device_main(void) {
    InkViewMain(handle);
    return first_show ? 73 : 0;
}
