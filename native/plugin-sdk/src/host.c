/* SPDX-License-Identifier: MPL-2.0 */
/*
 * Minimal native plugin host: load shared objects, validate the ABI, dispatch
 * tick events and unload in reverse order.
 *
 * The TypeScript server loads this library with bun:ffi, so every export here
 * is part of the host ABI.
 */
#include "mysa/plugin.h"

#include <dlfcn.h>
#include <stdio.h>

#define MYSA_MAX_PLUGINS 64

typedef struct loaded_plugin {
    void *handle;
    const mysa_plugin_v1 *plugin;
} loaded_plugin;

static loaded_plugin g_plugins[MYSA_MAX_PLUGINS];
static int g_plugin_count = 0;
static uint32_t g_player_count = 0;

static void api_log(int level, const char *message) {
    static const char *names[] = {"debug", "info", "warn", "error"};
    const char *name = (level >= 0 && level <= 3) ? names[level] : "log";
    fprintf(stderr, "[mysa:%s] %s\n", name, message ? message : "(null)");
}

static void api_broadcast(const char *message) {
    /* Wired to the chat layer once the sync protocol lands. */
    (void)message;
}

static uint32_t api_player_count(void) {
    return g_player_count;
}

static const mysa_host_api_v1 g_api = {
    MYSA_PLUGIN_ABI_VERSION,
    NULL,
    api_log,
    api_broadcast,
    api_player_count,
};

void mysa_host_set_player_count(uint32_t count) {
    g_player_count = count;
}

uint32_t mysa_host_get_player_count(void) {
    return g_player_count;
}

const char *mysa_host_load(const char *path) {
    if (path == NULL) return "null path";
    if (g_plugin_count >= MYSA_MAX_PLUGINS) return "plugin limit reached";

    void *handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
    if (handle == NULL) return dlerror();

    mysa_plugin_entry_fn entry =
        (mysa_plugin_entry_fn)dlsym(handle, "mysa_plugin_entry");
    if (entry == NULL) {
        dlclose(handle);
        return "missing mysa_plugin_entry";
    }

    const mysa_plugin_v1 *plugin = entry();
    if (plugin == NULL) {
        dlclose(handle);
        return "entry returned NULL";
    }
    if (plugin->abi_version == 0 ||
        plugin->abi_version > MYSA_PLUGIN_ABI_VERSION) {
        dlclose(handle);
        return "unsupported ABI version";
    }
    if (plugin->on_load != NULL && plugin->on_load(&g_api) != 0) {
        dlclose(handle);
        return "on_load rejected the host";
    }

    g_plugins[g_plugin_count].handle = handle;
    g_plugins[g_plugin_count].plugin = plugin;
    g_plugin_count++;
    return NULL;
}

void mysa_host_tick(uint64_t now_ms) {
    for (int i = 0; i < g_plugin_count; i++) {
        const mysa_plugin_v1 *plugin = g_plugins[i].plugin;
        if (plugin->on_tick != NULL) plugin->on_tick(now_ms);
    }
}

int mysa_host_plugin_count(void) {
    return g_plugin_count;
}

void mysa_host_unload_all(void) {
    for (int i = g_plugin_count - 1; i >= 0; i--) {
        const mysa_plugin_v1 *plugin = g_plugins[i].plugin;
        if (plugin->on_unload != NULL) plugin->on_unload();
        dlclose(g_plugins[i].handle);
        g_plugins[i].handle = NULL;
        g_plugins[i].plugin = NULL;
    }
    g_plugin_count = 0;
}
