import { spawn } from 'node:child_process'
import process from 'node:process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const node = process.execPath
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const webDir = path.join(rootDir, 'apps', 'erp-web')

const run = (name, args, env = {}, cwd = rootDir) => {
  const child = spawn(node, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
    cwd,
  })
  child.on('exit', (code) => {
    if (typeof code === 'number' && code !== 0) {
      process.exitCode = code
    }
  })
  return child
}

const api = run('api', ['node_modules/tsx/dist/cli.mjs', 'watch', 'api/server.ts'], { PORT: '3001' })
const web = run('web', ['node_modules/next/dist/bin/next', 'dev', '-p', '3100'], {}, webDir)

const shutdown = () => {
  api.kill('SIGTERM')
  web.kill('SIGTERM')
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
