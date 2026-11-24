import { existsSync } from 'node:fs'

import { describe, expect, it, vi } from 'vitest'

import { withTempDirectory } from '../src/temp-paths.js'

describe('scoped temporary directories', () => {
  it('removes the directory when the callback completes', async () => {
    let activeDirectory = ''

    await withTempDirectory('wth-test-', (directory) => {
      activeDirectory = directory
      expect(existsSync(directory)).toBe(true)
      return Promise.resolve()
    })

    expect(existsSync(activeDirectory)).toBe(false)
  })

  it('returns the callback result', async () => {
    const result = await withTempDirectory('wth-test-', () => Promise.resolve('callback result'))

    expect(result).toBe('callback result')
  })

  it('removes the directory when the callback rejects', async () => {
    let activeDirectory = ''
    const failure = new Error('callback failed')

    await expect(
      withTempDirectory('wth-test-', (directory) => {
        activeDirectory = directory
        return Promise.reject(failure)
      }),
    ).rejects.toBe(failure)

    expect(existsSync(activeDirectory)).toBe(false)
  })

  it.each(['SIGINT', 'SIGTERM'] as const)('removes the active directory synchronously on %s', async (signal) => {
    await withStubbedProcessExit(async () => {
      await withTempDirectory('wth-test-', (directory) => {
        try {
          process.emit(signal, signal)
        } catch {
          // Stubbed process.exit throws to halt execution like real process termination.
        }

        expect(existsSync(directory)).toBe(false)
        return Promise.resolve()
      })
    })
  })

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)('exits with the signal exit code on %s', async (signal, code) => {
    await withStubbedProcessExit(async () => {
      await withTempDirectory('wth-test-', () => {
        expect(() => process.emit(signal, signal)).toThrow(`process.exit:${code}`)
        return Promise.resolve()
      })
    })
  })

  it('installs cleanup hooks once for nested temporary directories', async () => {
    const signals = ['exit', 'SIGINT', 'SIGTERM'] as const
    const initialCounts = signals.map((signal) => process.listenerCount(signal))

    await withTempDirectory('wth-test-', async () => {
      await withTempDirectory('wth-test-', () => {
        expect(signals.map((signal) => process.listenerCount(signal))).toEqual(initialCounts.map((count) => count + 1))
        return Promise.resolve()
      })
    })
  })

  it('removes cleanup hooks after the last directory finishes', async () => {
    const signals = ['exit', 'SIGINT', 'SIGTERM'] as const
    const initialCounts = signals.map((signal) => process.listenerCount(signal))

    await withTempDirectory('wth-test-', async () => {
      await withTempDirectory('wth-test-', () => Promise.resolve())
    })

    expect(signals.map((signal) => process.listenerCount(signal))).toEqual(initialCounts)
  })
})

async function withStubbedProcessExit(callback: () => Promise<void>) {
  const exitSpy = vi.spyOn(process, 'exit').mockImplementation((exitCode) => {
    throw new Error(`process.exit:${exitCode}`)
  })

  try {
    await callback()
  } finally {
    exitSpy.mockRestore()
  }
}
