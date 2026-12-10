/* SPDX-License-Identifier: MPL-2.0 */
/* Client module stub: proves the cross-compile matrix without touching a game. */
#include <stdint.h>

#if defined(_WIN32)
#define MYSA_EXPORT __declspec(dllexport)
#else
#define MYSA_EXPORT __attribute__((visibility("default")))
#endif

MYSA_EXPORT const char *mysa_client_platform(void) {
#if defined(_WIN32)
    return "windows";
#elif defined(__ANDROID__)
    return "android";
#elif defined(__linux__)
    return "linux";
#else
    return "unknown";
#endif
}

MYSA_EXPORT uint32_t mysa_client_abi(void) {
    return 1;
}
