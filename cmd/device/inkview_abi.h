#ifndef POCKETFLOW_INKVIEW_ABI_H
#define POCKETFLOW_INKVIEW_ABI_H

/* Stable C ABI used by PocketFlow. Types with private fields stay opaque.
 * Reference: PocketBook SDK_481, arm-obreey-linux-gnueabi/sysroot/
 * usr/local/include/inkview.h (commit 02fabae26fdfd80a88d6658192b0d2d034094b24).
 * Linking the official library during the build verifies these symbol names. */
typedef struct device_iv_font iv_font;
typedef void (*iv_timer)(void);
typedef int (*iv_event_handler)(int, int, int);

enum { NET_CANCELLED = -12, NET_NO_ADDRESS = -36, NET_BAD_PASSWORD = -37 };

enum {
    EVT_INIT = 21, EVT_EXIT, EVT_SHOW, EVT_HIDE, EVT_KEYPRESS,
    EVT_POINTERUP = 29, EVT_ORIENTATION = 32,
    EVT_FOREGROUND = 151, EVT_BACKGROUND = 152,
    KEY_OK = 0x0a, KEY_LEFT = 0x13, KEY_RIGHT = 0x14,
    KEY_PREV = 0x18, KEY_NEXT, KEY_HOME, KEY_BACK, KEY_PREV2, KEY_NEXT2,
    ALIGN_LEFT = 1, ALIGN_CENTER = 2, VALIGN_MIDDLE = 32,
    NET_CONNECTED = 0x0f00, PANEL_DISABLED = 0,
    BLACK = 0, WHITE = 0xffffff
};

void InkViewMain(iv_event_handler);
/* These SDK functions may be missing on older firmware. */
const char *currentLang(void) __attribute__((weak));
char *GetDeviceModel(void) __attribute__((weak));
char *GetSoftwareVersion(void) __attribute__((weak));
void CloseApp(void);
void SetPanelType(int);
void SetOrientation(int);
int ScreenWidth(void);
int ScreenHeight(void);
void ClearScreen(void);
void FillArea(int, int, int, int, int);
iv_font *OpenFont(const char *, int, int);
char *iv_get_default_font(int);
void CloseFont(iv_font *);
void SetFont(iv_font *, int);
char *DrawTextRect(int, int, int, int, const char *, int);
void FullUpdate(void);
void SetHardTimer(const char *, iv_timer, int);
void ClearTimer(iv_timer);
int QueryNetwork(void);
int NetConnect(const char *);

#endif
