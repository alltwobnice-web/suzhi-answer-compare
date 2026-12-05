import { ApiFailure } from './common.ts'

const hour = 3_600_000

export function createDailyLimit(cap: number) {
  let currentDay = -1
  let dailyCount = 0

  function available(now: number) {
    const day = Math.floor((now + 8 * hour) / (24 * hour))
    if (day !== currentDay) {
      currentDay = day
      dailyCount = 0
    }
    return dailyCount < cap
  }
  return { available, take(now: number) {
    if (!available(now)) throw new ApiFailure('service_cap')
    ++dailyCount
  } }
}

export function createIpLimit(cap: number) {
  const visits = new Map<string, number[]>()

  return (ip: string, now: number) => {
    // Entries are ordered by their most recent admission, so only the expired prefix needs scanning.
    const cutoff = now - hour
    for (const [key, times] of visits) {
      if (times[times.length - 1] > cutoff) break
      visits.delete(key)
    }
    const recent = visits.get(ip)?.filter(time => time > cutoff) ?? []
    if (recent.length >= cap) throw new ApiFailure('service_cap')
    recent.push(now)
    visits.delete(ip)
    visits.set(ip, recent)
  }
}
