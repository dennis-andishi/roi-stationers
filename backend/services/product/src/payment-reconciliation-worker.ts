type ReconcileBatch = () => Promise<number>;

/** Run bounded payment reconciliation batches without overlapping provider
 * requests in this process. Database claims protect concurrent instances. */
export function createPaymentReconciliationWorker(reconcileBatch: ReconcileBatch) {
  let active: Promise<number> | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;

  function runNow(): Promise<number> {
    if (stopped) return Promise.resolve(0);
    if (active) return active;

    const task = Promise.resolve().then(reconcileBatch);
    const tracked = task.finally(() => {
      if (active === tracked) active = undefined;
    });
    active = tracked;
    return tracked;
  }

  function reportFailure(error: unknown) {
    console.error("M-Pesa reconciliation worker failed", error instanceof Error ? error.name : "UnknownError");
  }

  function tick() {
    void runNow().then((checked) => {
      if (checked > 0) console.info("M-Pesa attempts scheduled for reconciliation", checked);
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
