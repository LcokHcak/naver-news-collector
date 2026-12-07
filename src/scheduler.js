function recommendedIntervalMs({ baseIntervalMs, callsPerMinuteAtBase, totalLimit, maxIntervalMs = 300000 }) {
  if (!totalLimit || totalLimit <= 0) return baseIntervalMs;
  const target = Math.floor(totalLimit * 0.85);
  const fasterInterval = Math.max(15000, Math.min(baseIntervalMs / 2, 30000, maxIntervalMs));
  const callsAtFaster = callsPerMinuteAtBase * Math.ceil(86400000 / fasterInterval);
  if (callsAtFaster <= target) return fasterInterval;
  const callsAtBase = callsPerMinuteAtBase * Math.ceil(86400000 / baseIntervalMs);
  if (callsAtBase <= target) return baseIntervalMs;
  const minimumInterval = Math.ceil((callsPerMinuteAtBase * 86400000) / target);
  return Math.min(maxIntervalMs, Math.max(baseIntervalMs, minimumInterval));
}
class Scheduler {
  constructor({ intervalMs, run, logger = console }) {
    this.intervalMs = intervalMs;
    this.run = run;
    this.logger = logger;
    this.timer = null;
    this.running = null;
    this.lastResult = null;
    this.lastStartedAt = null;
    this.lastFinishedAt = null;
  }

  async runNow() {
    if (this.running) return { skipped: true, reason: 'already-running' };
    this.lastStartedAt = new Date().toISOString();
    this.running = Promise.resolve()
      .then(() => this.run())
      .then((result) => {
        this.lastResult = result;
        return result;
      })
      .catch((error) => {
        this.lastResult = { error: error.message };
        this.logger.error?.(`[scheduler] ${error.message}`);
        throw error;
      })
      .finally(() => {
        this.running = null;
        this.lastFinishedAt = new Date().toISOString();
      });
    return this.running;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.runNow().catch(() => {});
    }, this.intervalMs);
    this.timer.unref?.();
    this.runNow().catch(() => {});
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status() {
    return {
      running: Boolean(this.running),
      lastStartedAt: this.lastStartedAt,
      lastFinishedAt: this.lastFinishedAt,
      lastResult: this.lastResult
    };
  }
}

module.exports = { Scheduler, recommendedIntervalMs };


