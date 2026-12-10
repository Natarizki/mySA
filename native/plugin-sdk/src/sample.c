/* SPDX-License-Identifier: MPL-2.0 */
/* Sample plugin used by the ABI gate. */
#include "mysa/plugin.h"

static const mysa_host_api_v1 *g_host = 0;
static uint64_t g_ticks = 0;

static int sample_on_load(const mysa_host_api_v1 *host) {
    if (host == 0 || host->abi_version != MYSA_PLUGIN_ABI_VERSION) return 1;
    g_host = host;
    host->log(MYSA_LOG_INFO, "sample: loaded");
    return 0;
}

static void sample_on_unload(void) {
    if (g_host != 0) g_host->log(MYSA_LOG_INFO, "sample: unloaded");
    g_host = 0;
}

static void sample_on_tick(uint64_t now_ms) {
    (void)now_ms;
    g_ticks++;
}

static const mysa_plugin_v1 g_plugin = {
    MYSA_PLUGIN_ABI_VERSION,
    "sample",
    "0.0.0",
    sample_on_load,
    sample_on_unload,
    sample_on_tick,
};

MYSA_EXPORT const mysa_plugin_v1 *mysa_plugin_entry(void) {
    return &g_plugin;
}

MYSA_EXPORT int mysa_sample_add(int a, int b) {
    return a + b;
}

MYSA_EXPORT uint64_t mysa_sample_ticks(void) {
    return g_ticks;
}
