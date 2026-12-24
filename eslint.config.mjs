import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist/**', 'bundle/**', 'node_modules/**', '.isolated/**', '.stryker-tmp/**', 'coverage/**', 'reports/**'],
  },
  ...tseslint.configs.recommended,
  {
    files: ['**/*.ts'],
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': 'error',
      'no-console': ['error', { allow: ['error'] }],
    },
  },
  {
    files: ['core/cli.ts', 'evaluator/run-benchmark.ts', 'core/mutation/run-domain-mutation.ts'],
    rules: {
      'no-console': 'off',
    },
  },
);
