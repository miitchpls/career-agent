/**
 * `day` at the time of day of `time`, kept within `min` and `max`: a status moved to another
 * day keeps its hour, and stays between the statuses around it.
 */
export function onDay(day: Date, time: Date, min: Date | undefined, max: Date): Date {
  const at = new Date(day)
  at.setHours(time.getHours(), time.getMinutes(), time.getSeconds(), 0)
  if (min && at < min) return new Date(min)
  return at > max ? new Date(max) : at
}
