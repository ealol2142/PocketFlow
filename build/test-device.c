/* Run this test on the host with:
 * cc -std=c11 -Icmd/device build/test-device.c cmd/device/device.c -o /tmp/test-device
 * for case in touch hardware offline modal retry cancel rotate noqr staleqr; do /tmp/test-device "$case"; done
 * It drives InkView events and checks the actual rendered controls and server lifecycle.
 */
#define _POSIX_C_SOURCE 200809L
#include "device.h"
#include "session.h"
#include "inkview_abi.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static const char *scenario;
static int expect_ru = 1;
#ifndef WITHOUT_MODEL_API
char *GetDeviceModel(void) {
    if (!strcmp(scenario,"nomodel")) return NULL;
    if (!strcmp(scenario,"invalidmodel")) return "PB740-2\nPB700";
    if (!strcmp(scenario,"modelnewline")) return "PB740-2\r\n";
    return "PB740-2";
}
char *GetSoftwareVersion(void) {
    return !strcmp(scenario,"modelnewline") ? "U740-2.6.8.4521\n" : "U740-2.6.8.4521";
}
#endif
const char *currentLang(void) {
    if (!strcmp(scenario, "missing")) return NULL;
    if (!strcmp(scenario, "english") || !strcmp(scenario, "rotate-en")) return "en";
    if (!strcmp(scenario, "other")) return "fr_FR";
    if (!strcmp(scenario, "russian")) return "RU-ru";
    if (!strcmp(scenario, "langchange") && !expect_ru) return "en_GB";
    return "ru";
}
static int w = 1404, h = 1872, connected, open, started, stopped, closed;
static int brand, ru_wifi, en_wifi, show_url, show_qr, show_error, exit_x, exit_y, action_x, action_y;
static int qr_left, qr_top, qr_right, qr_bottom;
static int network_result, network_calls;
static iv_timer timer;
static iv_event_handler dispatch;
static const char *address, *capture_path;
static unsigned char framebuffer[1404 * 1872];
struct device_iv_font { int size; };

static void tick(void) {
    assert(timer);
    iv_timer callback = timer;
    timer = NULL;
    callback();
}

static char *copy(const char *s) {
    char *result = malloc(strlen(s) + 1);
    assert(result);
    return strcpy(result, s);
}
char *session_start(char **url) {
    assert(!open);
    const char *file = getenv("POCKETFLOW_DEVICE_FILE");
    if (file) {
        FILE *f = fopen(file, "r");
        assert(f);
        char language[16], model[100], firmware[100];
        assert(fgets(language,sizeof(language),f));
        assert(fgets(model,sizeof(model),f));
        assert(fgets(firmware,sizeof(firmware),f));
        assert(fgetc(f) == EOF);
        fclose(f);
        assert(!strcmp(language, expect_ru ? "ru\n" : "en\n"));
#ifdef WITHOUT_MODEL_API
        assert(!strcmp(model,"\n") && !strcmp(firmware,"\n"));
#else
        int absent = !strcmp(scenario,"nomodel") || !strcmp(scenario,"invalidmodel");
        assert(!strcmp(model,absent ? "\n" : "PB740-2\n"));
        assert(!strcmp(firmware,"U740-2.6.8.4521\n"));
#endif
    }
    if (!strcmp(scenario, "retry") && started++ == 0) return copy("Ожидание IP-адреса");
    open = 1;
    *url = copy(address);
    return NULL;
}
char *session_failure(void) { return NULL; }
void session_close(void) { assert(open); open = 0; ++stopped; }

void SetPanelType(int style) { assert(style == PANEL_DISABLED); }
int ScreenWidth(void) { return w; }
int ScreenHeight(void) { return h; }
void SetOrientation(int dir) { assert(dir == 1); w = 1872; h = 1404; }
void FullUpdate(void) {
    if (show_qr) {
        assert(open && show_url);
        assert(abs(qr_left + qr_right - w) <= 1);
        assert(abs(qr_top + qr_bottom - h) <= 1);
        assert(qr_right - qr_left == qr_bottom - qr_top);
        assert(qr_top > action_y && qr_top > exit_y);
    }
    if (capture_path && open && show_qr) {
        FILE *f = fopen(capture_path, "wb");
        assert(f);
        fprintf(f, "P5\n%d %d\n255\n", w, h);
        assert(fwrite(framebuffer, 1, w * h, f) == (size_t)(w * h));
        assert(fclose(f) == 0);
    }
}
void ClearScreen(void) {
    brand = ru_wifi = en_wifi = show_url = show_qr = show_error = 0;
    qr_left = w;
    qr_top = h;
    qr_right = qr_bottom = 0;
    if (capture_path) memset(framebuffer, 255, sizeof(framebuffer));
}
void FillArea(int x, int y, int width, int height, int color) {
    assert(x >= 0 && y >= 0 && x + width <= w && y + height <= h);
    assert(color == BLACK || color == WHITE);
    if (y >= h / 3 && y + height <= h * 9 / 10 && color == BLACK && height > 3) {
        ++show_qr;
        if (x < qr_left) qr_left = x;
        if (y < qr_top) qr_top = y;
        if (x + width > qr_right) qr_right = x + width;
        if (y + height > qr_bottom) qr_bottom = y + height;
    }
    if (capture_path)
        for (int row = y; row < y + height; row++)
            memset(framebuffer + row * w + x, color == BLACK ? 0 : 255, width);
}
char *iv_get_default_font(int bold) { return bold ? "Bold" : "Regular"; }
iv_font *OpenFont(const char *name, int size, int aa) {
    assert(name && size && aa);
    iv_font *font = malloc(sizeof(*font));
    assert(font);
    font->size = size;
    return font;
}
void CloseFont(iv_font *font) { free(font); }
void SetFont(iv_font *font, int color) { assert(font && (color == BLACK || color == WHITE)); }
char *DrawTextRect(int x, int y, int width, int height, const char *s, int flags) {
    assert(x >= 0 && y >= 0 && x + width <= w && y + height <= h && flags);
    if (!strcmp(s, "PocketFlow")) {
        assert(y >= h / 20);
        brand = 1;
    }
    if (!strcmp(s, "Доступ открыт")) ru_wifi = 1;
    if (!strcmp(s, "Sharing on")) en_wifi = 1;
    assert(!strstr(s, " / ") && !strstr(s, "\n"));
    if (!expect_ru) assert(!strstr(s, "\320") && !strstr(s, "\321"));
    if (!strcmp(s, address)) show_url = 1;
    if (strstr(s, "пароль сети")) show_error = 1;
    int is_exit = !strcmp(s, expect_ru ? "Выход" : "Exit");
    int is_action = !strcmp(s, expect_ru ? "Остановить" : "Stop") ||
                    !strcmp(s, expect_ru ? "Запустить" : "Start") ||
                    !strcmp(s, expect_ru ? "Отменить" : "Cancel");
    if (is_action || is_exit) {
        assert(y + height <= h / 2 && height >= h / 10 && width >= w / 3);
        if (is_exit) { exit_x = x + width / 2; exit_y = y + height / 2; }
        else { action_x = x + width / 2; action_y = y + height / 2; }
    }
    return NULL;
}
void SetHardTimer(const char *name, iv_timer callback, int ms) { assert(name && ms > 0); timer = callback; }
void ClearTimer(iv_timer callback) { if (timer == callback) timer = NULL; }
int QueryNetwork(void) { return connected ? 0x0200 : 0; }
int NetConnect(const char *name) {
    assert(!name);
    ++network_calls;
    if (!strcmp(scenario, "modal")) dispatch(EVT_HIDE, 0, 0);
    return network_result;
}
void CloseApp(void) { assert(!open); closed = 1; }
void InkViewMain(iv_event_handler handler) {
    expect_ru = strcmp(scenario,"english") && strcmp(scenario,"rotate-en") &&
                strcmp(scenario,"other") && strcmp(scenario,"missing");
    dispatch = handler;
    connected = strcmp(scenario, "offline") && strcmp(scenario, "modal") && strcmp(scenario, "cancel");
    network_result = !strcmp(scenario, "offline") ? -37 : 0;
    handler(EVT_INIT, 0, 0);
    handler(EVT_SHOW, 0, 0);
    if (!strcmp(scenario, "cancel")) {
        handler(EVT_POINTERUP, action_x, action_y);
        assert(!open && !timer && !network_calls);
    } else if (!strcmp(scenario, "offline")) {
        tick();
        assert(!open && show_error && !timer && network_calls == 1);
    } else {
        tick();
        if (!strcmp(scenario, "modal")) {
            assert(!timer && !open && network_calls == 1);
            connected = 1;
            handler(EVT_SHOW, 0, 0);
            tick();
        } else if (!strcmp(scenario, "retry")) {
            assert(!open && timer);
            tick();
        }
        assert(open && show_url && brand && ru_wifi == expect_ru && en_wifi == !expect_ru);
        assert(!strcmp(getenv("POCKETFLOW_LANG"), expect_ru ? "ru" : "en"));
        if (!strcmp(scenario, "langchange")) {
            handler(EVT_BACKGROUND, 0, 0);
            expect_ru = 0;
            handler(EVT_FOREGROUND, 0, 0);
            handler(EVT_POINTERUP, action_x, action_y);
            tick();
            assert(open && show_url && !ru_wifi && en_wifi);
        }
        assert((!strcmp(scenario, "noqr") || !strcmp(scenario, "staleqr")) ? show_qr == 0 : show_qr > 30);
        if (!strcmp(scenario, "touch")) {
            handler(EVT_POINTERUP, action_x, action_y);
            assert(!open && !show_url && !show_qr);
            handler(EVT_POINTERUP, action_x, action_y);
            tick();
            assert(open && show_url && show_qr);
            handler(EVT_BACKGROUND, 0, 0);
            assert(!open);
            handler(EVT_FOREGROUND, 0, 0);
            assert(!show_url && !show_qr && !timer);
        } else if (!strcmp(scenario, "rotate") || !strcmp(scenario, "rotate-en")) {
            handler(EVT_ORIENTATION, 1, 0);
            assert(w > h && show_url && show_qr);
        }
    }
    if (!strcmp(scenario, "hardware")) {
        handler(EVT_KEYPRESS, KEY_NEXT, 0);
        assert(!open && !show_qr);
        handler(EVT_KEYPRESS, KEY_NEXT, 0);
        tick();
        assert(open);
        handler(EVT_KEYPRESS, KEY_PREV, 0);
    } else {
        handler(EVT_POINTERUP, exit_x, exit_y);
    }
    assert(closed && !open && !timer);
    handler(EVT_EXIT, 0, 0);
}

int main(int argc, char **argv) {
    assert(argc == 2);
    scenario = argv[1];
    address = getenv("POCKETFLOW_TEST_URL");
    if (!address) address = "http://192.168.1.143:8787";
    if (!strcmp(scenario, "staleqr")) address = "http://192.168.1.42:8787";
    capture_path = getenv("POCKETFLOW_TEST_SCREEN");
    if (!strcmp(scenario, "noqr")) assert(unsetenv("POCKETFLOW_QR") == 0);
    else assert(setenv("POCKETFLOW_QR", "build/test-device-qr.txt", 0) == 0);
    device_main();
    printf("%s passed\n", scenario);
    return 0;
}
