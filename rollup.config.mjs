import { builtinModules } from 'node:module'

import commonjs from '@rollup/plugin-commonjs'
import json from '@rollup/plugin-json'
import nodeResolve from '@rollup/plugin-node-resolve'
import typescript from '@rollup/plugin-typescript'
import { defineConfig } from 'rollup'

const externalModules = new Set([...builtinModules, ...builtinModules.map((moduleName) => `node:${moduleName}`)])

export default defineConfig({
  input: 'src/main.ts',
  output: {
    banner: '#!/usr/bin/env node',
    file: 'dist/worktree-helper.js',
    format: 'esm',
    sourcemap: false,
  },
  external(id) {
    return externalModules.has(id)
  },
  plugins: [
    nodeResolve({
      preferBuiltins: true,
    }),
    commonjs(),
    json(),
    typescript({
      compilerOptions: {
        outDir: './dist',
      },
      tsconfig: './tsconfig.json',
    }),
  ],
})
