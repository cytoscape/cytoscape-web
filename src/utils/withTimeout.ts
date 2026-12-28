/**
 * Reject after `ms` if `promise` has not settled, with a `TimeoutError`.
 *
 * Bounds the WAIT, not the request: the underlying fetch keeps running because
 * the NDEx client exposes no way to cancel it.
 */
export const withTimeout = async <T>(
  promise: Promise<T>,
  ms: number,
  message: string,
): Promise<T> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const err = new Error(message)
          err.name = 'TimeoutError'
          reject(err)
        }, ms)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}
