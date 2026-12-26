#ifndef POCKETFLOW_SESSION_H
#define POCKETFLOW_SESSION_H
/* On failure the caller owns the returned message. A nonzero retry flag
 * means the worker is waiting for an address, independent of UI language. */
char *session_start(char **url, int *retry);
void session_close(void);
char *session_failure(void);
#endif
