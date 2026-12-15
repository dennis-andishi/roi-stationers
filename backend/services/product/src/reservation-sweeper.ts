type ReleaseBatch = () => Promise<number>;

/** Coalesce overlapping ticks, drain full batches, and keep timer failures
 * observable without crashing the HTTP service. */
export function createReservationSweeper(releaseBatch: ReleaseBatch) {
  let active: Promise<number> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  function runNow(): Promise<number> {
    if (stopped) return Promise.resolve(0);
    if (active) return active;

    const task = (async () => {
      let total = 0;
      let released: number;
      do {
        released = await releaseBatch();
        total += released;
      } while (!stopped && released === 100);
      return total;
    })();

    const tracked = task.finally(() => {
      if (active === tracked) active = undefined;
    });
    active = tracked;
    return tracked;
  }

  function reportFailure(error: unknown) {
    console.error("Expired reservation sweep failed", error instanceof Error ? error.name : "UnknownError");
  }

  function tick() {
    void runNow().then((released) => {
      if (released > 0) console.info("Expired reservations released", released);
    }).catch(reportFailure);
  }

  function start(intervalMs: number) {
    if (stopped || timer) return;
    tick();
    timer = setInterval(tick, intervalMs);
    timer.unref();
  }

  async function stop() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = undefined;
    await active?.catch(() => undefined);
  }

  return { runNow, start, stop };
}
