import type { ModelUsage } from 'claude-code'

import type { SuiteConfig } from '../core/config'
import { formatDuration } from '../core/util'
import type { SuperSuiteCache, SuperSuiteTtlSource } from '../../types'

/**
 * Cache Keeper's model. Measured: when the main loop's last request started
 * (the turn's start, or the moment its last tool call returned, after which the
 * engine sends the next request at once) and the token counts the API reported.
 * The TTL comes from the engine (a model switch reports it), the person's
 * config, or an observed hit after a gap longer than five minutes. With none of
 * those the suite shows the cache's age, never an invented countdown.
 */

export const FIVE_MIN = 5 * 60_000
export const ONE_HOUR = 60 * 60_000

export type TtlFacts = {
  /** What the engine last reported (`cache_ttl` on a model switch). */
  engine?: '5m' | '1h'
  /** A one-hour TTL proven by a cache hit after a longer-than-five-minute gap. */
  observed?: '1h'
  isDisabled: boolean
}

export function resolveTtl(config: SuiteConfig, facts: TtlFacts): { ttlMs: number | null; source: SuperSuiteTtlSource } {
  if (config.cacheTtl === '5m') return { ttlMs: FIVE_MIN, source: 'config' }
  if (config.cacheTtl === '1h') return { ttlMs: ONE_HOUR, source: 'config' }
  if (facts.engine !== undefined) return { ttlMs: facts.engine === '1h' ? ONE_HOUR : FIVE_MIN, source: 'engine' }
  if (facts.observed === '1h') return { ttlMs: ONE_HOUR, source: 'observed' }
  return { ttlMs: null, source: 'unknown' }
}

export type CacheView = {
  status: 'off' | 'none' | 'warm' | 'cold' | 'unknown'
  /** Milliseconds left, only when the TTL is known. */
  remainingMs: number | null
  ageMs: number | null
  /** `last read / (read + written + uncached)` of the latest turn, when it had input. */
  hitRatio: number | null
  label: string
}

export function cacheView(cache: SuperSuiteCache, now: number): CacheView {
  const total = cache.lastRead + cache.lastWrite + cache.lastUncached
  const hitRatio = total > 0 ? cache.lastRead / total : null
  if (cache.isDisabled) return { status: 'off', remainingMs: null, ageMs: null, hitRatio, label: 'Cache off' }
  if (cache.lastRequestAt === null) return { status: 'none', remainingMs: null, ageMs: null, hitRatio, label: 'Cache —' }
  const ageMs = Math.max(0, now - cache.lastRequestAt)
  if (cache.ttlMs === null) {
    return { status: 'unknown', remainingMs: null, ageMs, hitRatio, label: `Cache ${formatDuration(ageMs)} old` }
  }
  const remainingMs = cache.ttlMs - ageMs
  if (remainingMs <= 0) return { status: 'cold', remainingMs: 0, ageMs, hitRatio, label: 'Cache cold' }
  const approx = cache.ttlSource === 'observed' ? '≈' : ''
  return { status: 'warm', remainingMs, ageMs, hitRatio, label: `Cache ${approx}${formatDuration(remainingMs)}` }
}

/**
 * When to warn, in ms after `lastRequestAt`: five minutes before a one-hour
 * expiry (configurable), shortly before a five-minute one. With an unknown TTL
 * the shorter TTL is assumed for the warning alone, and said so.
 */
export function warnDelay(cache: SuperSuiteCache, config: SuiteConfig): number | null {
  if (cache.isDisabled || cache.lastRequestAt === null) return null
  const ttl = cache.ttlMs ?? FIVE_MIN
  const lead = ttl >= ONE_HOUR ? config.cacheWarnLead1hMs : config.cacheWarnLead5mMs
  return Math.max(0, ttl - lead)
}

export function warningText(cache: SuperSuiteCache, now: number): string {
  if (cache.ttlMs === null) {
    return `Prompt cache last refreshed ${formatDuration(now - (cache.lastRequestAt ?? now))} ago; on a five-minute TTL it is about to expire. Send your next prompt soon to keep it warm.`
  }
  const left = cache.ttlMs - (now - (cache.lastRequestAt ?? now))
  return `Prompt cache expires in ${formatDuration(left)}. Continue soon to avoid re-caching the conversation.`
}

/** Folds a completed turn's usage into the cache record; observes a 1h TTL when the evidence is clear. */
export function foldTurnUsage(
  cache: SuperSuiteCache,
  usage: ModelUsage,
  turnStartedAt: number,
  previousRequestAt: number | null,
): { cache: SuperSuiteCache; observed1h: boolean } {
  const contextTokens = usage.input_tokens + usage.cache_read_input_tokens + usage.cache_creation_input_tokens
  const gap = previousRequestAt === null ? 0 : turnStartedAt - previousRequestAt
  // A gap past five minutes (with slack), yet the turn wrote far less than the
  // conversation it re-sent: the first request read the old prefix from cache.
  const observed1h =
    previousRequestAt !== null &&
    gap > FIVE_MIN + 30_000 &&
    gap < ONE_HOUR &&
    cache.lastContextTokens > 4000 &&
    usage.cache_read_input_tokens > 0 &&
    usage.cache_creation_input_tokens < cache.lastContextTokens * 0.3

  return {
    observed1h,
    cache: {
      ...cache,
      lastRead: usage.cache_read_input_tokens,
      lastWrite: usage.cache_creation_input_tokens,
      lastUncached: usage.input_tokens,
      totalRead: cache.totalRead + usage.cache_read_input_tokens,
      totalWrite: cache.totalWrite + usage.cache_creation_input_tokens,
      totalUncached: cache.totalUncached + usage.input_tokens,
      lastContextTokens: Math.max(contextTokens, cache.lastContextTokens),
    },
  }
}

export const hitRatioText = (ratio: number | null): string => (ratio === null ? 'n/a' : `${Math.round(ratio * 100)}%`)
