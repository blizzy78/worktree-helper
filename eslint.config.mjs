// @ts-check

import js from '@eslint/js'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import tseslint from 'typescript-eslint'

const helpAndConfigPropsTestMessage = 'Asserting CLI help or config props output is forbidden in tests.'

const baseRestrictedSyntax = [
  {
    selector: 'ImportExpression',
    message: 'Dynamic imports are not allowed. Use static imports instead.',
  },
  {
    selector: 'TSImportType',
    message: 'typeof import() is not allowed. Use static imports instead.',
  },
  {
    selector: 'WhileStatement[test.type="Literal"][test.value=true]',
    message: 'Use for (;;) instead of while (true) for infinite loops.',
  },
]

export default defineConfig(
  {
    ignores: ['dist/**'],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs,cjs,ts}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
      globals: {
        ...globals.node,
      },
    },
  },
  ...tseslint.configs.recommendedTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,
  {
    rules: {
      'sort-imports': 'off',
      'import/order': 'off',
      '@typescript-eslint/array-type': 'off',
      '@typescript-eslint/consistent-type-definitions': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-inferrable-types': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unnecessary-condition': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/only-throw-error': 'off',
      '@typescript-eslint/require-await': 'error',
      '@typescript-eslint/unbound-method': 'off',
      'no-restricted-syntax': ['error', ...baseRestrictedSyntax],
      'no-else-return': ['error', { allowElseIf: false }],
      'max-depth': ['error', 3],
      curly: 'error',
      'brace-style': ['error', '1tbs', { allowSingleLine: false }],
      'max-lines': ['error', { max: 400, skipBlankLines: false, skipComments: false }],
      'max-lines-per-function': ['error', { max: 100, skipBlankLines: false, skipComments: false }],
      complexity: ['error', { variant: 'modified' }],
    },
  },
  {
    files: ['tests/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...baseRestrictedSyntax,
        {
          selector: 'Literal[value="--help"]',
          message: helpAndConfigPropsTestMessage,
        },
        {
          selector: 'Literal[value="-h"]',
          message: helpAndConfigPropsTestMessage,
        },
        {
          selector: 'ArrayExpression > Literal[value="help"]',
          message: helpAndConfigPropsTestMessage,
        },
        {
          selector: 'ArrayExpression:has(> Literal[value="config"]):has(> Literal[value="props"])',
          message: helpAndConfigPropsTestMessage,
        },
        {
          selector: 'Identifier[name="formatConfigProperties"]',
          message: helpAndConfigPropsTestMessage,
        },
        {
          selector: 'Literal[value=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i]',
          message: 'Generate random UUIDs at runtime instead of hardcoding them.',
        },
      ],
    },
  },
)
