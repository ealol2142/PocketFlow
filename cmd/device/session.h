#ifndef POCKETFLOW_SESSION_H
#define POCKETFLOW_SESSION_H
char *session_start(char **url);
void session_close(void);
char *session_failure(void);
#endif
