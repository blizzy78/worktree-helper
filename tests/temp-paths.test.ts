import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import {
  cleanupRegisteredTempPathsSync,
  registerTempPathForCleanup,
  unregisterTempPathForCleanup,
} from '../src/temp-paths.js'

describe('core helpers temp path cleanup', () => {
  it('cleans registered temp directories synchronously', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    registerTempPathForCleanup(tempDirectory)

    cleanupRegisteredTempPathsSync()

    expect(existsSync(tempDirectory)).toBe(false)
  })

  it('cleans registered temp files synchronously', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    const tempFile = path.join(tempDirectory, 'temp.txt')
    writeFileSync(tempFile, 'temp', 'utf8')

    registerTempPathForCleanup(tempFile)

    try {
      cleanupRegisteredTempPathsSync()

      expect(existsSync(tempFile)).toBe(false)
      expect(existsSync(tempDirectory)).toBe(true)
    } finally {
      rmSync(tempDirectory, { force: true, recursive: true })
    }
  })

  it('does not remove unregistered temp directories during cleanup', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    registerTempPathForCleanup(tempDirectory)
    unregisterTempPathForCleanup(tempDirectory)

    try {
      cleanupRegisteredTempPathsSync()

      expect(existsSync(tempDirectory)).toBe(true)
    } finally {
      rmSync(tempDirectory, { force: true, recursive: true })
    }
  })

  it('cleans registered temp paths on SIGINT', () => {
    const tempDirectory = mkdtempSync('/tmp/worktree-helper-temp-')
    const exitSpy = vi.spyOn(process, 'exit').mockImplementation((code?: number | string | null) => {
      throw new Error(`process.exit:${code ?? ''}`)
    })

    registerTempPathForCleanup(tempDirectory)

    try {
      expect(() => process.emit('SIGINT', 'SIGINT')).toThrow('process.exit:130')
      expect(existsSync(tempDirectory)).toBe(false)
    } finally {
      exitSpy.mockRestore()
      cleanupRegisteredTempPathsSync()
    }
  })
})
