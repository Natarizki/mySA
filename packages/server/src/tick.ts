/**
 * SPDX-License-Identifier: MPL-2.0
 *
 * Fixed-interval simulation loop with a rolling budget measurement, so a
 * regressing tick shows up as a number rather than as lag reports.
 */
export interface TickStats {
  readonly ticks: number;
  readonly lastMs: number;
  readonly p50Ms: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly overruns: number;
}

export class Ticker {
  readonly intervalMs: number;
  #timer: ReturnType<typeof setInterval> | undefined;
  #samples: number[] = [];
  #ticks = 0;
  #overruns = 0;

  constructor(intervalMs = 33) {
    this.intervalMs = intervalMs;
  }

  get running(): boolean {
    return this.#timer !== undefined;
  }

  start(step: (now: number) => void): void {
    if (this.#timer !== undefined) return;
    this.#timer = setInterval(() => {
      const started = performance.now();
      step(Date.now());
      const elapsed = performance.now() - started;

      this.#ticks++;
      if (elapsed > this.intervalMs) this.#overruns++;
      this.#samples.push(elapsed);
      if (this.#samples.length > 1200) this.#samples.shift();
    }, this.intervalMs);
  }

  stop(): void {
    if (this.#timer === undefined) return;
    clearInterval(this.#timer);
    this.#timer = undefined;
  }

  stats(): TickStats {
    const sorted = [...this.#samples].sort((a, b) => a - b);
    const at = (fraction: number): number => {
      if (sorted.length === 0) return 0;
      const index = Math.min(sorted.length - 1, Math.floor(sorted.length * fraction));
      return sorted[index]!;
    };

    return {
      ticks: this.#ticks,
      lastMs: this.#samples[this.#samples.length - 1] ?? 0,
      p50Ms: at(0.5),
      p95Ms: at(0.95),
      maxMs: sorted[sorted.length - 1] ?? 0,
      overruns: this.#overruns,
    };
  }
}
