import { execFile } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';

type Options = {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  locale?: string;
  input?: string;
  timeout?: number;
  accept?: number[];
  limit?: number;
  signal?: AbortSignal;
};

function requestFailure(program: string, stderr: Buffer, code: unknown) {
  if (program === 'codex') {
    const reason = stderr.toString();
    if (/not logged in|authentication|unauthorized|sign in|401\b/i.test(reason))
      return 'authentication failed. Check codex login status on the harness.';
    if (/rate limit|quota|429\b/i.test(reason))
      return 'usage limit reached. Check the account quota or try later.';
    if (/schema/i.test(reason))
      return 'the provider rejected the output schema. Check structured output support.';
    if (/model/i.test(reason)) return 'generation failed. Check the model name and access on the harness.';
  }
  return 'request failed (exit ' + code + ')';
}

export function decode(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error('Input is not valid UTF-8. Use a UTF-8 diff to preserve source text.');
  }
}

// Keep private prompts on stdin. A failed provider must never echo the command,
// the prompt, or unbounded child output into an artifact or a browser error.
export function run(program: string, args: string[], options: Options): Promise<string> {
  return runBytes(program, args, options).then(decode);
}

export function runBytes(program: string, args: string[], options: Options): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const processHandle = execFile(
      program,
      args,
      {
        cwd: options.cwd,
        encoding: 'buffer',
        maxBuffer: options.limit ?? 12 * 1024 * 1024,
        timeout: options.timeout ?? 90_000,
        signal: options.signal,
        killSignal: 'SIGKILL',
        windowsHide: true,
        env: {
          ...(options.env ?? process.env),
          ...(options.locale && { LC_ALL: options.locale }),
          GIT_OPTIONAL_LOCKS: '0',
          GIT_TERMINAL_PROMPT: '0',
          GH_PROMPT_DISABLED: '1',
          NO_COLOR: '1',
        },
      },
      (error, stdout, stderr) => {
        if (!error || (typeof error.code === 'number' && options.accept?.includes(error.code))) {
          resolve(stdout);
          return;
        }
        const detail =
          error.code === 'ENOENT'
            ? 'executable unavailable or directory missing'
            : error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
              ? 'output too large, narrow the comparison'
              : error.killed
                ? 'timed out'
                : options.input
                  ? requestFailure(program, stderr, error.code)
                  : stripVTControlCharacters(stderr.toString()).trim().slice(0, 500) || 'exit ' + error.code;
        reject(new Error(program + ' · ' + detail));
      }
    );
    processHandle.stdin?.on('error', err => {
      if ((err as NodeJS.ErrnoException).code !== 'EPIPE') reject(err);
    });
    processHandle.stdin?.end(options.input);
  });
}
