/* SPDX-License-Identifier: MPL-2.0 */
/*
 * mySA! native plugin ABI, version 1.
 *
 * Plugins are shared objects loaded by the host. The ABI is versioned and
 * append-only: fields are never reordered, only added behind a version bump.
 * Including this header does not place your plugin under MPL-2.0 (see README).
 */
#ifndef MYSA_PLUGIN_H
#define MYSA_PLUGIN_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define MYSA_PLUGIN_ABI_VERSION 1u

typedef enum mysa_log_level {
    MYSA_LOG_DEBUG = 0,
    MYSA_LOG_INFO = 1,
    MYSA_LOG_WARN = 2,
    MYSA_LOG_ERROR = 3
} mysa_log_level;

/** Services the host offers to a plugin. */
typedef struct mysa_host_api_v1 {
    uint32_t abi_version;
    void *user;

    void (*log)(int level, const char *message);
    void (*broadcast)(const char *message);
    uint32_t (*player_count)(void);
} mysa_host_api_v1;

/** The plugin's entry structure. */
typedef struct mysa_plugin_v1 {
    uint32_t abi_version;
    const char *name;
    const char *version;

    /** Return 0 to accept the load; any other value aborts it. */
    int (*on_load)(const mysa_host_api_v1 *host);
    void (*on_unload)(void);
    void (*on_tick)(uint64_t now_ms);
} mysa_plugin_v1;

typedef const mysa_plugin_v1 *(*mysa_plugin_entry_fn)(void);

/** Every plugin exports exactly this symbol. */
#if defined(_WIN32)
#define MYSA_EXPORT __declspec(dllexport)
#else
#define MYSA_EXPORT __attribute__((visibility("default")))
#endif

#ifdef __cplusplus
}
#endif

#endif /* MYSA_PLUGIN_H */
