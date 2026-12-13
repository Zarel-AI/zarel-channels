#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Nicolas Moreno
import { logBootFailure } from './boot-failure.js';
import { main } from './main.js';

main().catch((error: unknown) => {
    logBootFailure(error);
    process.exit(1);
});
