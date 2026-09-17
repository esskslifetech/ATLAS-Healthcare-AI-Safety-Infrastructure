module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    project: './tsconfig.eslint.json',
    tsconfigRootDir: __dirname,
  },
  plugins: ['@typescript-eslint'],
  extends: [
    'eslint:recommended',
    'plugin:@typescript-eslint/recommended',
  ],
  ignorePatterns: ['dist', 'node_modules', '**/*.d.ts'],
  rules: {
    // Ignore unused args/vars explicitly prefixed with `_` (intentional no-ops,
    // placeholder handler params, etc.)
    '@typescript-eslint/no-unused-vars': [
      'error',
      {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        caughtErrorsIgnorePattern: '^_',
      },
    ],
    // `declare global { namespace Express { ... } }` module augmentation is a
    // legitimate and standard pattern.
    '@typescript-eslint/no-namespace': ['error', { allowDeclarations: true }],
    // Worker-pool loops intentionally use `while (true)` with internal breaks.
    'no-constant-condition': ['error', { checkLoops: false }],
  },
};
