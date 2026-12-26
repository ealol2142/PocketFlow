#include <stdio.h>
#include "device.h"
#include "session.h"

int main(void) {
    fputs("Открытие интерфейса InkView.\n", stderr);
    int status = device_main();
    session_close();
    return status;
}
