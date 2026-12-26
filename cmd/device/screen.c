#define _POSIX_C_SOURCE 200809L
#include "screen.h"
#include "inkview_abi.h"
#include "language.h"
#include "logo.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

struct rect {
    int x, y, w, h;
};
enum { QR_MIN = 29, QR_MAX = 65, LOGO_SIDE = sizeof(mark) / sizeof(mark[0]) };
static unsigned char qr[QR_MAX][QR_MAX];
static int qr_side;
static iv_font *headline, *value, *body;
static int font_unit;
static struct rect action, exit_button;

static int min(int a, int b) { return a < b ? a : b; }

void screen_close(void) {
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
    for (int y = 0; y < LOGO_SIDE; y++) {
        int x = 0;
        while (x < LOGO_SIDE) {
            if (!(mark[y] & (1ULL << (LOGO_SIDE - 1 - x)))) {
                x++;
                continue;
            }
            int first = x++;
            while (x < LOGO_SIDE && (mark[y] & (1ULL << (LOGO_SIDE - 1 - x))))
                x++;
            FillArea(left + first * size / LOGO_SIDE, top + y * size / LOGO_SIDE,
                     x * size / LOGO_SIDE - first * size / LOGO_SIDE,
                     (y + 1) * size / LOGO_SIDE - y * size / LOGO_SIDE, BLACK);
        }
    }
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
        if (n != side || n < QR_MIN || n > QR_MAX || (n - QR_MIN) % 4 || row[n] != '\n') goto invalid;
        for (int x = 0; x < n; x++)
            qr[y][x] = row[x] == '1';
        y++;
    } while (y < side);
    if (fgetc(file) != EOF || ferror(file)) goto invalid;
    fclose(file);
    return side;
invalid:
    fclose(file);
    return 0;
}

void screen_set_qr(const char *address) { qr_side = address ? load_qr(address) : 0; }

static void draw_qr(struct rect area) {
    if (!qr_side) return;
    int scale = min(area.w, area.h) / qr_side;
    if (!scale) return;
    int left = area.x + (area.w - scale * qr_side) / 2;
    int top = area.y + (area.h - scale * qr_side) / 2;
    for (int y = 0; y < qr_side; y++) {
        int x = 0;
        while (x < qr_side) {
            if (!qr[y][x]) {
                x++;
                continue;
            }
            int start = x;
            while (x < qr_side && qr[y][x])
                x++;
            FillArea(left + start * scale, top + y * scale, (x - start) * scale, scale, BLACK);
        }
    }
}

/* Row coordinates are percentages of the centered panel, in either orientation. */
static struct rect band(struct rect panel, int start, int end) {
    int offset = panel.h * start / 100;
    return (struct rect){panel.x, panel.y + offset, panel.w, panel.h * end / 100 - offset};
}

void screen_draw(enum mode mode, const char *url, const char *detail) {
    int w = ScreenWidth(), h = ScreenHeight();
    if (w <= 0 || h <= 0) return;
    /* Both tap targets finish above the middle of the physical display. */
    int unit = min(w, h);
    if (unit != font_unit) {
        screen_close();
        headline = open_font(1, unit / 18);
        value = open_font(1, unit / 25);
        body = open_font(0, unit / 32);
        font_unit = unit;
    }
    int margin = w / 21, gap = w / 55, width = w - 2 * margin;
    int inset = h / (w > h ? 20 : 10);
    struct rect panel = {margin, inset, width, h - 2 * inset};
    struct rect header = band(panel, 0, 10);
    action = band(panel, 12, 25);
    action.w = (width - gap) * 3 / 5;
    exit_button = (struct rect){action.x + action.w + gap, action.y, width - action.w - gap, action.h};
    ClearScreen();
    int logo = min(unit / 13, header.h - 6);
    draw_mark(margin, header.y + (header.h - logo) / 2, logo);
    int title_x = margin + logo + unit / 120;
    label(headline, BLACK, (struct rect){title_x, header.y, w / 2 - title_x, header.h}, "PocketFlow",
          ALIGN_LEFT);
    const char *status = mode == SHARING      ? ui_text("Доступ открыт", "Sharing on")
                         : mode == CONNECTING ? ui_text("Подключение…", "Connecting…")
                                              : ui_text("Доступ закрыт", "Sharing off");
    label(body, BLACK, (struct rect){w - margin - width / 3, header.y, width / 3, header.h}, status,
          ALIGN_CENTER);
    FillArea(margin, header.y + header.h, width, 3, BLACK);
    draw_button(action, 1,
                mode == SHARING      ? ui_text("Остановить", "Stop")
                : mode == CONNECTING ? ui_text("Отменить", "Cancel")
                                     : ui_text("Запустить", "Start"));
    draw_button(exit_button, 0, ui_text("Выход", "Exit"));

    if (mode == SHARING && qr_side) {
        label(body, BLACK, band(panel, 26, 30),
              ui_text("Отсканируйте QR-код или откройте адрес в браузере.",
                      "Scan the QR code or open the address in your browser."),
              ALIGN_CENTER);
        int radius = panel.h / 5;
        draw_qr((struct rect){margin, h / 2 - radius, width, 2 * radius + h % 2});
        label(headline, BLACK, band(panel, 70, 79), url, ALIGN_CENTER);
    } else if (mode == SHARING) {
        label(body, BLACK, band(panel, 38, 45), ui_text("Откройте в браузере", "Open in your browser"),
              ALIGN_CENTER);
        label(headline, BLACK, band(panel, 45, 55), url, ALIGN_CENTER);
    } else {
        label(value, BLACK, band(panel, 38, 47),
              mode == CONNECTING ? ui_text("Подключение к Wi-Fi…", "Connecting to Wi-Fi…")
                                 : ui_text("Передача остановлена", "Sharing stopped"),
              ALIGN_CENTER);
        if (!detail && mode == STOPPED)
            detail =
                ui_text("Нажмите «Запустить», чтобы возобновить доступ.", "Tap Start to share files again.");
        label(body, BLACK, band(panel, 47, 63), detail, ALIGN_CENTER);
    }
    if (mode == SHARING) {
        label(body, BLACK, qr_side ? band(panel, 79, 86) : band(panel, 55, 63),
              ui_text("Оба устройства должны быть в одной сети Wi-Fi.",
                      "Connect both devices to the same Wi-Fi network."),
              ALIGN_CENTER);
    }
    if (mode != SHARING || !qr_side) {
        label(body, BLACK, band(panel, 72, 86),
              ui_text("Назад — выход. Вперёд — запуск или остановка.",
                      "Press Back to exit or Next to toggle sharing."),
              ALIGN_CENTER);
    }
    struct rect footer = band(panel, 89, 100);
    FillArea(margin, footer.y, width, 2, BLACK);
    label(body, BLACK, footer,
          ui_text("Доступ без пароля. Используйте доверенную сеть.",
                  "No password required. Use a trusted network."),
          ALIGN_CENTER);
    FullUpdate();
}

static int contains(struct rect r, int x, int y) {
    return x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
}

enum button screen_button(int x, int y) {
    if (contains(exit_button, x, y)) return EXIT_BUTTON;
    if (contains(action, x, y)) return TOGGLE_BUTTON;
    return NO_BUTTON;
}
