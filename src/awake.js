// Time that only passes while the Mac is awake. Ordinary timers count sleep, so closing
// the lid for an hour would otherwise look like a command that hung for an hour.
export function createClock(now = Date.now) {
  let last = now(), total = 0; const timers = new Set();
  return {
    tick() {
      const t = now(); total += Math.min(Math.max(t - last, 0), 3000); last = t;
      for (const x of [...timers]) if (total >= x.at) { timers.delete(x); x.fn(); }
    },
    elapsed() { this.tick(); return total; },
    after(ms, fn) { const x = { at: total + ms, fn }; timers.add(x); return () => timers.delete(x); },
  };
}
const clock = createClock();
setInterval(clock.tick, 500).unref();
export const awakeMs = () => clock.elapsed(), afterAwake = (ms, fn) => clock.after(ms, fn);
