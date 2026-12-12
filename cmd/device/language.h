#ifndef POCKETFLOW_LANGUAGE_H
#define POCKETFLOW_LANGUAGE_H

#include <stdlib.h>
#include <string.h>

/* Only the InkView process has access to the reader language. The worker
 * inherits the normalized choice without changing the process locale. */
static inline const char *ui_text(const char *ru, const char *en) {
    const char *lang = getenv("POCKETFLOW_LANG");
    return lang && !strcmp(lang, "ru") ? ru : en;
}
#endif
