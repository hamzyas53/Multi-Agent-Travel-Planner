/** Stop waiting on an adapter even when its implementation ignores cancellation. */
export function waitFor<T>(
  invoke: () => T | PromiseLike<T>,
  signal: AbortSignal,
) {
  return new Promise<T>((resolve, reject) => {
    signal.throwIfAborted();
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    Promise.resolve()
      .then(() => {
        signal.throwIfAborted();
        return invoke();
      })
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", abort));
  });
}
