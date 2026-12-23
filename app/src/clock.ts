// One time source for the progress indicator and the slide change.
export function slideClock(duration: number) {
  let elapsed = 0
  let started: number | undefined
  function time(now: number) {
    return elapsed + (started === undefined ? 0 : Math.max(0, now - started))
  }
  return {
    resume(now: number) {
      started ??= now
    },
    pause(now: number) {
      elapsed = time(now)
      started = undefined
    },
    reset(now: number) {
      elapsed = 0
      if (started !== undefined) started = now
    },
    progress(now: number) {
      return Math.min(1, time(now) / duration)
    },
  }
}
