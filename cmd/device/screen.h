#ifndef POCKETFLOW_SCREEN_H
#define POCKETFLOW_SCREEN_H

enum mode { STOPPED, CONNECTING, SHARING };
enum button { NO_BUTTON, TOGGLE_BUTTON, EXIT_BUTTON };

void screen_set_qr(const char *address);
void screen_draw(enum mode mode, const char *url, const char *detail);
enum button screen_button(int x, int y);
void screen_close(void);

#endif
