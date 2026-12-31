#!/usr/bin/env node
/**
 * Run E2E test scripts a few at a time, saving each one's output to temp/e2e/.
 * Usage: node .claude/skills/e2e/run.mjs [test-name ...]   (default: every test)
 * Exit code: 0 = all passed, 1 = something failed, 2 = could not run
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_CONCURRENT_TESTS = 3;
const KILL_AFTER_MS = 90000; // The helpers stop a test at 60s; this catches hangs
const DUPLICATE_TESTS = ['test-forest']; // Same as test-forest-ci, but with a visible window

const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
const testDirectory = path.join(projectRoot, 'test/e2e');
const outputDirectory = path.join(projectRoot, 'temp/e2e');
const baseURL = process.env.TEST_BASE_URL ?? `http://localhost:${process.env.TEST_PORT ?? 5173}`;

const availableTests = fs.readdirSync(testDirectory)
    .filter((file) => /^test-.*\.mjs$/.test(file))
    .map((file) => path.basename(file, '.mjs'));
const requestedTests = process.argv.slice(2).map((name) => path.basename(name, '.mjs'));
const unknownTests = requestedTests.filter((name) => !availableTests.includes(name));
if (unknownTests.length > 0) {
    console.error(`Unknown test: ${unknownTests.join(', ')}\nAvailable: ${availableTests.join(', ')}`);
    process.exit(2);
}

const testPage = await fetch(`${baseURL}/test.html`, { signal: AbortSignal.timeout(5000) })
    .then((response) => response.text())
    .catch(() => '');
if (!testPage.includes('Archipelago')) {
    console.error(`No Archipelago dev server at ${baseURL}. Start one with "npm run dev", or set TEST_PORT.`);
    process.exit(2);
}

function runTest(name) {
    return new Promise((resolve) => {
        const startTime = Date.now();
        const outputPath = path.join(outputDirectory, `${name}.txt`);
        const outputFile = fs.openSync(outputPath, 'w');
        const child = spawn(process.execPath, [path.join(testDirectory, `${name}.mjs`)], {
            cwd: projectRoot,
            env: { ...process.env, TEST_BASE_URL: baseURL },
            stdio: ['ignore', outputFile, outputFile],
            timeout: KILL_AFTER_MS,
        });
        child.on('close', (exitCode) => {
            fs.closeSync(outputFile);
            const lines = fs.readFileSync(outputPath, 'utf8').split(/\r?\n/);
            // Some scripts log a failed check with ❌ but still exit 0
            const problems = lines.filter((line) => !line.startsWith('[BROWSER] ') && /❌|Error during test|Closing browser/.test(line));
            const hasPassed = exitCode === 0 && !problems.some((line) => line.includes('❌'));
            const seconds = ((Date.now() - startTime) / 1000).toFixed(0);
            console.log(`${hasPassed ? 'PASS' : 'FAIL'}  ${name}  (exit ${exitCode}, ${seconds}s)  temp/e2e/${name}.txt`);
            if (!hasPassed) {
                problems.slice(0, 4).forEach((line) => console.log(`      ${line.slice(0, 200)}`));
            }
            resolve(hasPassed);
        });
    });
}

fs.mkdirSync(outputDirectory, { recursive: true });
const queue = requestedTests.length > 0
    ? [...new Set(requestedTests)]
    : availableTests.filter((name) => !DUPLICATE_TESTS.includes(name));
const results = [];
async function runQueuedTests() {
    while (queue.length > 0) {
        results.push(await runTest(queue.shift()));
    }
}
await Promise.all(Array.from({ length: MAX_CONCURRENT_TESTS }, runQueuedTests));

const passedCount = results.filter(Boolean).length;
console.log(`\n${passedCount} of ${results.length} E2E tests passed`);
process.exit(passedCount === results.length ? 0 : 1);
