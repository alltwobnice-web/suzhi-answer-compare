import { existsSync, readFileSync } from 'node:fs'
import { validateHeaderName } from 'node:http'
import { readPromptVersion } from './prompt.ts'

export function loadLocalEnv(file = process.env.ZHIHU_ENV_FILE) {
  if (file) return process.loadEnvFile(file)
  if (!existsSync(new URL('../../../.git', import.meta.url))) return
  const local = new URL('../../../../.env', import.meta.url)
  if (existsSync(local)) process.loadEnvFile(local)
}

function integer(env: NodeJS.ProcessEnv, name: string, fallback?: number) {
  const raw = env[name]?.trim()
  if (raw === undefined && fallback !== undefined) return fallback
  if (!raw || !/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    throw new Error(`${name} 必须设置为非负安全整数。`)
  }
  return Number(raw)
}

function baseUrl(value: string, name: string) {
  const base = URL.parse(value)
  if (!base || !['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error(`${name} 必须为有效的 HTTP(S) 基址。`)
  }
  return base.href.replace(/\/+$/, '')
}

export function readModelConfig(env: NodeJS.ProcessEnv, defaultCompareCap?: number) {
  const secret = env.ZHIHU_ACCESS_SECRET?.trim() ?? ''
  if (/[^\x21-\x7e]/.test(secret)) throw new Error('请设置有效的 ZHIHU_ACCESS_SECRET。')
  const glmBase = env.LLM_BASE_URL?.trim()
  const glmKey = env.LLM_API_KEY?.trim()
  const glmModel = env.LLM_MODEL?.trim() ?? ''
  const thinking = env.LLM_THINKING?.trim() ?? 'disabled'
  if (thinking !== 'enabled' && thinking !== 'disabled') throw new Error('LLM_THINKING 必须为 enabled 或 disabled。')
  return {
    secret, apiBase: baseUrl(env.ZHIHU_API_BASE ?? 'https://developer.zhihu.com', 'ZHIHU_API_BASE'),
    glmModel, glm: glmBase && glmKey && glmModel ? { base: baseUrl(glmBase, 'LLM_BASE_URL'), key: glmKey, thinking } : undefined,
    compareCap: integer(env, 'DAILY_COMPARE_CAP', defaultCompareCap), glmCap: integer(env, 'DAILY_GLM_CAP', 100),
  }
}
export type ModelConfig = ReturnType<typeof readModelConfig>

export function readConfig(env: NodeJS.ProcessEnv) {
  if (!env.ZHIHU_ACCESS_SECRET?.trim()) throw new Error('请设置有效的 ZHIHU_ACCESS_SECRET。')
  const models = readModelConfig(env)
  const port = integer(env, 'PORT', 3000)
  if (port < 1 || port > 65535) throw new Error('PORT 必须在 1–65535 之间。')
  const proxyHeader = env.TRUSTED_PROXY_HEADER?.trim().toLowerCase()
  if (proxyHeader) {
    try { validateHeaderName(proxyHeader) } catch { throw new Error('TRUSTED_PROXY_HEADER 必须是合法的 HTTP 头名。') }
  }
  const versionFile = new URL('../../../VERSION', import.meta.url)
  return {
    ...models, port, proxyHeader, cacheDir: env.CACHE_DIR, promptVersion: readPromptVersion(env.PROMPT_VERSION),
    version: existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : 'dev',
    caps: {
      answers: { perIpPerHour: integer(env, 'PER_IP_ANSWERS_PER_HOUR', 30), daily: integer(env, 'DAILY_ANSWERS_CAP') },
      compare: { perIpPerHour: integer(env, 'PER_IP_COMPARE_PER_HOUR', 20), daily: models.compareCap },
    },
  }
}

export type Config = ReturnType<typeof readConfig>
