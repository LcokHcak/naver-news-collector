function seoulDay(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

class ApiKeyPool {
  constructor(keys, options = {}) {
    this.keys = keys.map((key) => ({ ...key }));
    this.now = options.now || (() => new Date());
    this.usage = new Map(options.usage || []);
    this.cooldowns = new Map();
    this.store = options.store || null;
    this.onUsage = options.onUsage || null;
  }

  usageKey(id, day = seoulDay(this.now())) {
    return `${id}|${day}`;
  }

  callsFor(id) {
    const key = this.usageKey(id);
    if (this.usage.has(key)) return this.usage.get(key);
    if (this.store) {
      const calls = this.store.getApiUsage(id, seoulDay(this.now()));
      this.usage.set(key, calls);
      return calls;
    }
    return 0;
  }

  recordCall(id) {
    const key = this.usageKey(id);
    const calls = this.callsFor(id) + 1;
    this.usage.set(key, calls);
    if (this.store) this.store.setApiUsage(id, seoulDay(this.now()), calls);
    if (this.onUsage) this.onUsage(id, seoulDay(this.now()), calls);
  }

  cooldown(id, milliseconds) {
    this.cooldowns.set(id, this.now().getTime() + Math.max(0, milliseconds));
  }

  acquire() {
    const now = this.now().getTime();
    const available = this.keys
      .map((key, index) => ({
        key,
        index,
        calls: this.callsFor(key.id),
        cooldownUntil: this.cooldowns.get(key.id) || 0
      }))
      .filter(({ key, calls, cooldownUntil }) => calls < key.dailyLimit && cooldownUntil <= now)
      .sort((a, b) => a.calls - b.calls || a.index - b.index);
    return available.length ? available[0].key : null;
  }

  summary() {
    const now = this.now().getTime();
    const keys = this.keys.map((key) => {
      const calls = this.callsFor(key.id);
      const cooldownUntilMs = this.cooldowns.get(key.id) || 0;
      return {
        id: key.id,
        label: key.label || key.id,
        used: calls,
        limit: key.dailyLimit,
        remaining: Math.max(0, key.dailyLimit - calls),
        coolingDown: cooldownUntilMs > now
      };
    });
    return {
      keys,
      totalLimit: keys.reduce((sum, key) => sum + key.limit, 0),
      totalRemaining: keys.reduce((sum, key) => sum + key.remaining, 0)
    };
  }
}

module.exports = { ApiKeyPool, seoulDay };
