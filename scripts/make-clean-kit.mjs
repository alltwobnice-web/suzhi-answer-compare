// Write delivery/clean-test/: a Windows Sandbox configuration that opens a clean, offline Windows with
// the unpacked package mapped into a folder whose name has Chinese characters and spaces, plus the
// acceptance checklist. Windows Sandbox must be enabled by the user (it is an optional Windows feature).
import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { APP_ROOT, fail } from './lib.mjs'

const pkg = JSON.parse(await readFile(join(APP_ROOT, 'package.json'), 'utf8'))
const NAME = `Suzhi-${pkg.version}-win-x64`
const src = join(APP_ROOT, 'dist', NAME)
if (!existsSync(join(src, 'Suzhi.exe'))) fail('先运行 npm run package')
const out = join(APP_ROOT, 'delivery', 'clean-test')
await mkdir(out, { recursive: true })
const xml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const wsb = `<Configuration>
  <Networking>Disable</Networking>
  <vGPU>Disable</vGPU>
  <MappedFolders>
    <MappedFolder>
      <HostFolder>${xml(src)}</HostFolder>
      <SandboxFolder>C:\\Users\\WDAGUtilityAccount\\Desktop\\溯知 安装位置 含空格</SandboxFolder>
      <ReadOnly>true</ReadOnly>
    </MappedFolder>
  </MappedFolders>
</Configuration>
`
await writeFile(join(out, 'Suzhi-clean-test.wsb'), '\ufeff' + wsb, 'utf8')
await copyFile(join(APP_ROOT, 'build', 'clean-test-checklist.md'), join(out, '干净环境验收清单.md'))
console.log(`已写出 ${out}\n  Suzhi-clean-test.wsb（断网、禁用 GPU，只读映射 ${NAME}）\n  干净环境验收清单.md`)
