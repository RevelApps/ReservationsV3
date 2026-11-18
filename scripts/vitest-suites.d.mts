// Types for scripts/vitest-suites.mjs (used by every workspace's vitest.config.ts).
export declare const VITEST_SUITES: readonly string[];
export declare function currentSuite(): string;
export declare function suiteInclude(root?: string, suite?: string): string[];
export declare function suiteExclude(suite?: string): string[];
export declare function fileInSuite(name: string, suite: string): boolean;
export declare function suiteFileParallelism(suite?: string): boolean;
