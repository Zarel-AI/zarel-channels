// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
module.exports = {
    // A public repository's package takes no preset from outside its root (`lint-a-public-repository-is-self-contained`):
    // ts-jest compiles the tests under `tsconfig.test.json`, the same program that type-checks them.
    transform: {
        '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
    },
    // The preset points ts-jest at `tsconfig.test.json`; its header carries why.
    testEnvironment: 'node',
    roots: ['<rootDir>/src', '<rootDir>/tests'],
    testMatch: ['**/*.test.ts'],
    moduleFileExtensions: ['ts', 'js', 'json'],
    moduleNameMapper: {
        '^(\\.{1,2}/.*)\\.js$': '$1',
    },
    passWithNoTests: true,
};
