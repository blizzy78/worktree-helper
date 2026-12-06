import fsSync, { existsSync } from 'node:fs'
import fs from 'node:fs/promises'

import { describe, expect, it, vi } from 'vitest'

import { createTestRuntime } from './helpers.js'

describe('scoped temporary directories', () => {
  it('removes the directory when the callback completes', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    let activeDirectory = ''

    await runtime.withTempDirectory('wth-test-', (directory) => {
      activeDirectory = directory
      expect(existsSync(directory)).toBe(true)
      return Promise.resolve()
    })

    expect(existsSync(activeDirectory)).toBe(false)
  })

  it('removes the directory when the callback rejects', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    let activeDirectory = ''
    const failure = new Error('callback failed')

    await expect(
      runtime.withTempDirectory('wth-test-', (directory) => {
        activeDirectory = directory
        return Promise.reject(failure)
      }),
    ).rejects.toBe(failure)

    expect(existsSync(activeDirectory)).toBe(false)
  })

  it.each(['SIGINT', 'SIGTERM'] as const)('removes the active directory synchronously on %s', async (signal) => {
    const { runtime } = createTestRuntime(process.cwd())

    await withStubbedProcessExit(async () => {
      await runtime.withTempDirectory('wth-test-', (directory) => {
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
    const { runtime } = createTestRuntime(process.cwd())

    await withStubbedProcessExit(async () => {
      await runtime.withTempDirectory('wth-test-', () => {
        expect(() => process.emit(signal, signal)).toThrow(`process.exit:${code}`)
        return Promise.resolve()
      })
    })
  })

  it('installs cleanup hooks once for nested temporary directories', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    const signals = ['exit', 'SIGINT', 'SIGTERM'] as const
    const initialCounts = signals.map((signal) => process.listenerCount(signal))

    await runtime.withTempDirectory('wth-test-', async () => {
      await runtime.withTempDirectory('wth-test-', () => {
        expect(signals.map((signal) => process.listenerCount(signal))).toEqual(initialCounts.map((count) => count + 1))
        return Promise.resolve()
      })
    })
  })

  it('removes cleanup hooks after the last directory finishes', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    const signals = ['exit', 'SIGINT', 'SIGTERM'] as const
    const initialCounts = signals.map((signal) => process.listenerCount(signal))

    await runtime.withTempDirectory('wth-test-', async () => {
      await runtime.withTempDirectory('wth-test-', () => Promise.resolve())
    })

    expect(signals.map((signal) => process.listenerCount(signal))).toEqual(initialCounts)
  })
})

describe('scoped temporary directory shutdown error reporting', () => {
  it('writes an error line with the full path when deletion fails on exit', async () => {
    const { output, runtime } = createTestRuntime(process.cwd())

    await withStubbedRmSync(
      () => {
        throw new Error('EACCES: permission denied')
      },
      async () => {
        let activeDirectory = ''

        await runtime.withTempDirectory('wth-test-', (directory) => {
          activeDirectory = directory
          process.emit('exit', 0)
          return Promise.resolve()
        })

        expect(output.stderr).toBe(
          `failed to remove temporary directory ${activeDirectory}: EACCES: permission denied\n`,
        )
      },
    )
  })

  it('leaves the process exit code unchanged when deletion fails on exit', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    const previousExitCode = process.exitCode
    process.exitCode = 0

    try {
      await withStubbedRmSync(
        () => {
          throw new Error('EACCES: permission denied')
        },
        async () => {
          await runtime.withTempDirectory('wth-test-', () => {
            process.emit('exit', 0)
            return Promise.resolve()
          })

          expect(process.exitCode).toBe(0)
        },
      )
    } finally {
      process.exitCode = previousExitCode
    }
  })
})

describe('scoped temporary directory signal shutdown errors', () => {
  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)('writes an error line once when deletion fails on %s', async (signal, code) => {
    const { output, runtime } = createTestRuntime(process.cwd())

    await withStubbedRmSync(
      () => {
        throw new Error('EBUSY: resource busy')
      },
      async () => {
        let activeDirectory = ''

        await withStubbedProcessExit(async () => {
          await runtime.withTempDirectory('wth-test-', (directory) => {
            activeDirectory = directory
            try {
              process.emit(signal, signal)
            } catch {
              // Stubbed process.exit throws to halt execution like real process termination.
            }

            process.emit('exit', code)
            return Promise.resolve()
          })
        })

        expect(output.stderr).toBe(`failed to remove temporary directory ${activeDirectory}: EBUSY: resource busy\n`)
      },
    )
  })

  it.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
  ] as const)('preserves the signal exit code when deletion fails on %s', async (signal, code) => {
    const { runtime } = createTestRuntime(process.cwd())

    await withStubbedRmSync(
      () => {
        throw new Error('EBUSY: resource busy')
      },
      async () => {
        await withStubbedProcessExit(async () => {
          await runtime.withTempDirectory('wth-test-', () => {
            expect(() => process.emit(signal, signal)).toThrow(`process.exit:${code}`)
            return Promise.resolve()
          })
        })
      },
    )
  })
})

describe('scoped temporary directory shutdown error formatting and multi-path cleanup', () => {
  it('formats a non-Error thrown during shutdown deletion', async () => {
    const { output, runtime } = createTestRuntime(process.cwd())

    await withStubbedRmSync(
      () => {
        throw 'disk locked'
      },
      async () => {
        let activeDirectory = ''

        await runtime.withTempDirectory('wth-test-', (directory) => {
          activeDirectory = directory
          process.emit('exit', 0)
          return Promise.resolve()
        })

        expect(output.stderr).toBe(`failed to remove temporary directory ${activeDirectory}: disk locked\n`)
      },
    )
  })

  it('formats an Error with an empty message during shutdown deletion', async () => {
    const { output, runtime } = createTestRuntime(process.cwd())

    await withStubbedRmSync(
      () => {
        throw new Error('')
      },
      async () => {
        let activeDirectory = ''

        await runtime.withTempDirectory('wth-test-', (directory) => {
          activeDirectory = directory
          process.emit('exit', 0)
          return Promise.resolve()
        })

        expect(output.stderr).toBe(`failed to remove temporary directory ${activeDirectory}: Error\n`)
      },
    )
  })

  it('continues deleting remaining directories after a shutdown deletion failure', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    const realRmSync = fsSync.rmSync.bind(fsSync)
    let failedDirectory = ''

    await withStubbedRmSync(
      (targetPath, options) => {
        if (targetPath === failedDirectory) {
          throw new Error('EPERM: operation not permitted')
        }

        realRmSync(targetPath, options)
      },
      async () => {
        await runtime.withTempDirectory('wth-test-', async (firstDirectory) => {
          failedDirectory = firstDirectory
          await runtime.withTempDirectory('wth-test-', (secondDirectory) => {
            process.emit('exit', 0)
            expect(existsSync(secondDirectory)).toBe(false)
            return Promise.resolve()
          })
        })
      },
    )
  })

  it('writes one error line per failed directory when multiple removals fail on exit', async () => {
    const { output, runtime } = createTestRuntime(process.cwd())

    await withStubbedRmSync(
      () => {
        throw new Error('EPERM: operation not permitted')
      },
      async () => {
        const directories: string[] = []

        await runtime.withTempDirectory('wth-test-', async (firstDirectory) => {
          directories.push(firstDirectory)
          await runtime.withTempDirectory('wth-test-', (secondDirectory) => {
            directories.push(secondDirectory)
            process.emit('exit', 0)
            return Promise.resolve()
          })
        })

        expect(output.stderr).toBe(
          [
            `failed to remove temporary directory ${directories[0]}: EPERM: operation not permitted`,
            `failed to remove temporary directory ${directories[1]}: EPERM: operation not permitted`,
            '',
          ].join('\n'),
        )
      },
    )
  })
})

describe('scoped temporary directory normal teardown failures', () => {
  it('propagates removal failures during normal teardown', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    const failure = new Error('async rm failed')

    await withFailedAsyncRm(failure, async (recordDirectory) => {
      await expect(
        runtime.withTempDirectory('wth-test-', (directory) => {
          recordDirectory(directory)
          return Promise.resolve()
        }),
      ).rejects.toBe(failure)
    })
  })

  it('detaches cleanup hooks when normal teardown removal fails', async () => {
    const { runtime } = createTestRuntime(process.cwd())
    const signals = ['exit', 'SIGINT', 'SIGTERM'] as const
    const initialCounts = signals.map((signal) => process.listenerCount(signal))

    await withFailedAsyncRm(new Error('async rm failed'), async (recordDirectory) => {
      await runtime
        .withTempDirectory('wth-test-', (directory) => {
          recordDirectory(directory)
          return Promise.resolve()
        })
        .catch(() => undefined)

      expect(signals.map((signal) => process.listenerCount(signal))).toEqual(initialCounts)
    })
  })
})

async function withFailedAsyncRm(
  failure: Error,
  callback: (recordDirectory: (directory: string) => void) => Promise<void>,
) {
  const realRm = fs.rm.bind(fs)
  let activeDirectory = ''
  const rmSpy = vi.spyOn(fs, 'rm').mockRejectedValueOnce(failure)

  try {
    await callback((directory) => {
      activeDirectory = directory
    })
  } finally {
    rmSpy.mockRestore()
    if (activeDirectory) {
      await realRm(activeDirectory, { force: true, recursive: true })
    }
  }
}

async function withStubbedRmSync(implementation: typeof fsSync.rmSync, callback: () => Promise<void>) {
  const rmSyncSpy = vi.spyOn(fsSync, 'rmSync').mockImplementation(implementation)

  try {
    await callback()
  } finally {
    rmSyncSpy.mockRestore()
  }
}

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
