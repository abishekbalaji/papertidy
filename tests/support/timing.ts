/**
 * Multiplies the speed limits in tests. They're strict on a developer's machine;
 * GitHub's shared machines are at times several times slower, so there a limit
 * only catches something that's stuck.
 */
export const slack = process.env['CI'] ? 10 : 1
