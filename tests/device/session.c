/* Host test for the production UI-to-server process control. */
#define _POSIX_C_SOURCE 200809L
#include "session.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

int main(int argc, char **argv) {
    if (argc == 1) {
        const char *mode = getenv("SHELF_TEST_MODE");
        if (!strcmp(mode, "retry")) {
            puts("RETRY Waiting for an address");
            return 1;
        }
        if (!strcmp(mode, "error")) {
            puts("ERR Wi-Fi unavailable");
            return 1;
        }
        puts("READY http://127.0.0.1:8787");
        fflush(stdout);
        if (!strcmp(mode, "crash")) return 134;
        return getchar() == EOF ? 0 : 1;
    }
    assert(setenv("SHELF_TEST_MODE", argv[1], 1) == 0);
    assert(setenv("POCKETFLOW_WORKER", argv[0], 1) == 0);
    char *url = NULL;
    int retry = -1;
    char *error = session_start(&url, &retry);
    if (!strcmp(argv[1], "retry")) {
        assert(retry && !url && error && !strcmp(error, "Waiting for an address"));
        free(error);
        return 0;
    }
    assert(!retry);
    if (!strcmp(argv[1], "error")) {
        assert(error && strstr(error, "Wi-Fi"));
        free(error);
        return 0;
    }
    assert(!error && !strcmp(url, "http://127.0.0.1:8787"));
    if (!strcmp(argv[1], "crash")) {
        for (int i = 0; i < 100 && !error; i++) {
            struct timespec t = {0, 10000000};
            nanosleep(&t, NULL);
            error = session_failure();
        }
        assert(error && strstr(error, "134"));
        free(error);
    }
    session_close();
    free(url);
    return 0;
}
