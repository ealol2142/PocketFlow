#define _POSIX_C_SOURCE 200809L
#include "session.h"
#include "language.h"
#include <errno.h>
#include <poll.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { STARTUP_TIMEOUT_MS = 3500, STOP_TIMEOUT_MS = 2000, STOP_POLL_MS = 25 };

static pid_t child = -1;
static int control = -1;

static char *status_text(int status) {
    char line[180];
    if (WIFEXITED(status) && WEXITSTATUS(status) == 0)
        return strdup(ui_text("Доступ остановлен.", "Sharing stopped."));
    if (WIFSIGNALED(status))
        snprintf(line, sizeof(line),
                 ui_text("Сервер остановлен сигналом %d.", "Server stopped by signal %d."), WTERMSIG(status));
    else
        snprintf(line, sizeof(line), ui_text("Сервер завершился с кодом %d.", "Server exited with code %d."),
                 WIFEXITED(status) ? WEXITSTATUS(status) : -1);
    return strdup(line);
}

static pid_t wait_child(int *status, int flags) {
    pid_t rc;
    do {
        rc = waitpid(child, status, flags);
    } while (rc < 0 && errno == EINTR);
    return rc;
}

char *session_failure(void) {
    if (child < 0) return NULL;
    int status = 0;
    pid_t rc = wait_child(&status, WNOHANG);
    if (rc == 0) return NULL;
    close(control);
    control = -1;
    child = -1;
    return rc > 0 ? status_text(status)
                  : strdup(ui_text("Потеряна связь с сервером.", "Lost connection to the server."));
}

void session_close(void) {
    if (child < 0) return;
    close(control); // The worker stops its listener on EOF, also after a UI crash.
    control = -1;
    // Let interrupted transfers remove their temporary files before stopping.
    struct timespec pause = {0, STOP_POLL_MS * 1000000L};
    int status = 0;
    for (int i = 0; i < STOP_TIMEOUT_MS / STOP_POLL_MS; i++) {
        if (wait_child(&status, WNOHANG) != 0) {
            child = -1;
            return;
        }
        nanosleep(&pause, NULL);
    }
    kill(child, SIGKILL);
    (void)wait_child(&status, 0);
    child = -1;
}

char *session_start(char **url, int *retry) {
    *retry = 0;
    *url = NULL;
    int commands[2], reply[2];
    const char *server = getenv("POCKETFLOW_WORKER");
    if (!server || !*server)
        return strdup(ui_text("Не указан путь файлового сервера.", "Server path missing."));
    if (pipe(commands) < 0)
        return strdup(ui_text("Не удалось открыть канал сервера.", "Cannot open the server channel."));
    if (pipe(reply) < 0) {
        close(commands[0]);
        close(commands[1]);
        return strdup(ui_text("Не удалось открыть канал ответа.", "Cannot open the response channel."));
    }
    long maxfd = sysconf(_SC_OPEN_MAX);
    if (maxfd < 0) maxfd = 1024;
    const char *failure = ui_text("ERR Не удалось запустить сервер\n", "ERR Server start failed.\n");
    size_t failure_len = strlen(failure);
    pid_t pid = fork();
    if (pid == 0) {
        if (dup2(commands[0], STDIN_FILENO) < 0 || dup2(reply[1], STDOUT_FILENO) < 0) _exit(126);
        for (long fd = 3; fd < maxfd; fd++)
            close((int)fd);
        execl(server, server, (char *)NULL);
        (void)write(STDOUT_FILENO, failure, failure_len);
        _exit(127);
    }
    close(commands[0]);
    close(reply[1]);
    if (pid < 0) {
        close(commands[1]);
        close(reply[0]);
        return strdup(ui_text("Не удалось создать процесс сервера.", "Cannot create a server process."));
    }
    child = pid;
    control = commands[1];
    struct pollfd pfd = {reply[0], POLLIN, 0};
    int rc;
    do {
        rc = poll(&pfd, 1, STARTUP_TIMEOUT_MS);
    } while (rc < 0 && errno == EINTR);
    char line[768] = {0};
    ssize_t len = 0;
    if (rc > 0) {
        do {
            len = read(reply[0], line, sizeof(line) - 1);
        } while (len < 0 && errno == EINTR);
    }
    close(reply[0]);
    line[strcspn(line, "\r\n")] = 0;
    char addr[128], extra;
    if (len > 0 && sscanf(line, "READY %127s %c", addr, &extra) == 1 && !strncmp(addr, "http://", 7)) {
        *url = strdup(addr);
        if (*url) return NULL;
    }
    char *error = NULL;
    if (!strncmp(line, "RETRY ", 6)) {
        *retry = 1;
        error = strdup(line + 6);
    } else if (!strncmp(line, "ERR ", 4))
        error = strdup(line + 4);
    else if (rc == 0)
        error = strdup(ui_text("Сервер не ответил при запуске.", "Server did not respond at startup."));
    else
        error = session_failure();
    session_close();
    return error ? error
                 : strdup(
                       ui_text("Не удалось получить адрес от сервера.", "Could not get the server address."));
}
