import assert from 'node:assert/strict'
import test from 'node:test'
import { checkFile } from '../deploy/bundle.ts'

test('部署自检拒绝环境文件、测试、评测、夹具、缓存目录与日志', () => {
  for (const path of ['.env.local', 'a/.env', 'a.test.ts', 'test/a.ts', '__tests__/a.ts', 'eval/run.ts',
    'fixtures/data.ts', 'fixture.ts', 'cache/result.ts', 'logs/req.ts', 'req.log']) {
    assert.throws(() => checkFile(path, ''), /非运行时文件/)
  }
  checkFile('server/zhihu-compare/src/cache.ts', 'export {}')
})

test('部署自检拒绝有值的凭证赋值和长令牌，只报告文件名', () => {
  const token = 'Ab7_'.repeat(12)
  for (const value of ['ZHIHU_ACCESS_SECRET=abc', 'LLM_API_KEY = "abc"', token, 'a'.repeat(40), 'sk-' + 'a'.repeat(20)]) {
    assert.throws(() => checkFile('VERSION', value), { message: '部署文件疑含凭证：VERSION' })
  }
  checkFile('部署说明.md', '| `LLM_API_KEY` | 在控制台填写 |')
  checkFile('answers.ts', '/api/v1/content/question_answers')
  checkFile('routes.ts', '/service/v2/reference/questions/')
})
