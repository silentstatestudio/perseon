import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import prettierConfig from 'eslint-config-prettier'

/**
 * Encodes the project's naming and visibility rules that Prettier cannot check.
 * Formatting (semicolons, quotes, width) is owned by Prettier — see .prettierrc.
 */
export default tseslint.config(
    {
        ignores: ['dist', 'node_modules', 'coverage'],
    },
    {
        files: ['**/*.ts'],
        extends: [js.configs.recommended, ...tseslint.configs.recommended],
        rules: {
            // "Protected and private members start with _"
            '@typescript-eslint/naming-convention': [
                'error',
                {
                    selector: ['classProperty', 'classMethod', 'accessor'],
                    modifiers: ['private'],
                    format: ['camelCase'],
                    leadingUnderscore: 'require',
                },
                {
                    selector: ['classProperty', 'classMethod', 'accessor'],
                    modifiers: ['protected'],
                    format: ['camelCase'],
                    leadingUnderscore: 'require',
                },
                {
                    selector: ['classProperty', 'classMethod', 'accessor'],
                    modifiers: ['public'],
                    format: ['camelCase'],
                    leadingUnderscore: 'forbid',
                },
                { selector: 'typeLike', format: ['PascalCase'] },
            ],

            // "Prefer protected over private, unless it must be deliberately private."
            // A deliberate `private` is opted into with an inline disable + reason.
            'no-restricted-syntax': [
                'error',
                {
                    selector: ':matches(PropertyDefinition, MethodDefinition)[accessibility="private"]',
                    message:
                        'Prefer `protected` over `private` (project convention). If it must be private, add an eslint-disable-next-line comment explaining why.',
                },
            ],

            '@typescript-eslint/no-unused-vars': ['warn', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
            '@typescript-eslint/no-explicit-any': 'warn',
            'no-console': ['warn', { allow: ['warn', 'error'] }],
            'prefer-const': 'warn',
            'no-var': 'error',
        },
    },
    {
        // Test doubles and specs may use `any` freely and log while debugging.
        files: ['**/*.test.ts', 'src/core/testing/**/*.ts'],
        rules: {
            '@typescript-eslint/no-explicit-any': 'off',
            'no-console': 'off',
        },
    },
    prettierConfig,
)
