// One entry per agent CLI: where to find it, which models it offers, how to ask it one question.
import { spawn, execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync, readFileSync } from 'node:fs';
import { join, delimiter } from 'node:path';
import { homedir } from 'node:os';

const WIN = process.platform === 'win32';
const HOME = homedir();
const LOCAL = process.env.LOCALAPPDATA ?? join(HOME, 'AppData', 'Local');

// Model names and efforts end up on a command line, so they are limited to harmless characters.
export const SAFE_MODEL = /^[A-Za-z0-9][\w .:/\-\[\]()=,]{0,80}$/;
export const SAFE_EFFORT = /^[a-z]{0,12}$/;

const LINE = 'You are one member of a group chat of AI agents. Answer in plain text and follow the reply format exactly.';
const est = s => Math.ceil(s.length / 4);
const guess = (prompt, text) => ({ input: est(prompt), output: est(text), estimated: true });

// Windows cuts a command line at 32767 characters. The reply format is at the end, so keep both ends.
const fit = s => (s.length > 28_000 ? `${s.slice(0, 4000)}\n…\n${s.slice(-24_000)}` : s);

const off = features => features.flatMap(f => ['--disable', f]);

function json(out) {
  try { return JSON.parse(out); } catch { return null; }
}

export const AGENTS = {
  claude: {
    name: 'Claude Code',
    color: '#d97757',
    bins: ['claude'],
    dirs: () => [join(HOME, '.local', 'bin')],
    install: 'npm i -g @anthropic-ai/claude-code',
    login: 'claude  (then type /login)',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    // Aliases mean "latest"; the full names pin a version.
    models: async () => ['sonnet', 'opus', 'haiku', 'fable', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5', 'claude-fable-5-2'],
    args: ({ model, effort, lean, repo }) => [
      '-p', '--output-format', 'json', '--no-session-persistence',
      '--tools', repo ? 'Read,Glob,Grep' : '',
      // lean: no CLAUDE.md, plugins, hooks, skills or MCP servers, and a one-line system prompt.
      ...(lean ? ['--safe-mode', '--system-prompt', LINE] : []),
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--effort', effort] : []),
    ],
    parse(out, prompt) {
      const j = json(out);
      if (!j) return { text: out.trim(), usage: guess(prompt, out) };
      if (j.is_error) throw new Error(String(j.result ?? j.subtype ?? 'Claude returned an error'));
      const u = j.usage ?? {};
      return {
        text: String(j.result ?? '').trim(),
        usage: {
          input: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0),
          output: u.output_tokens ?? 0,
        },
      };
    },
  },

  codex: {
    name: 'Codex',
    color: '#10a37f',
    bins: ['codex'],
    // The Codex desktop app ships codex.exe outside PATH, in a folder renamed on every update.
    dirs: () => {
      const root = join(LOCAL, 'OpenAI', 'Codex', 'bin');
      if (!existsSync(root)) return [];
      return readdirSync(root).map(d => join(root, d))
        .filter(d => existsSync(join(d, 'codex.exe')))
        .sort((a, b) => statSync(join(b, 'codex.exe')).mtimeMs - statSync(join(a, 'codex.exe')).mtimeMs);
    },
    install: 'npm i -g @openai/codex',
    login: 'codex login',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    models: async () => {
      const file = join(process.env.CODEX_HOME ?? join(HOME, '.codex'), 'models_cache.json');
      const list = existsSync(file) ? json(readFileSync(file, 'utf8'))?.models ?? [] : [];
      return list.filter(m => m.visibility === 'list').map(m => m.slug);
    },
    args: ({ model, effort, lean, repo }) => [
      'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--sandbox', 'read-only',
      // lean: no user config or plugins, and no shell unless there is a folder to read (about 3k fewer tokens a call).
      ...(lean ? ['--ignore-user-config', ...off(['apps', 'plugins', 'multi_agent', ...(repo ? [] : ['shell_tool', 'unified_exec'])])] : []),
      // Without a sandbox choice Windows cannot read files once the user config is skipped.
      ...(lean && WIN ? ['-c', 'windows.sandbox=unelevated'] : []),
      ...(model ? ['-m', model] : []),
      ...(effort ? ['-c', `model_reasoning_effort=${effort}`] : []),
      '-',
    ],
    parse(out, prompt) {
      let text = '', usage = null, error = '';
      for (const line of out.split('\n')) {
        const e = json(line);
        if (!e) continue;
        if (e.type === 'item.completed' && e.item?.type === 'agent_message') text = e.item.text;
        if (e.type === 'turn.completed') usage = { input: e.usage?.input_tokens ?? 0, output: e.usage?.output_tokens ?? 0 };
        if (e.type === 'turn.failed' || e.type === 'error') error = e.error?.message ?? e.message ?? error;
      }
      if (!text && error) throw new Error(error);
      return { text: text.trim(), usage: usage ?? guess(prompt, text) };
    },
  },

  antigravity: {
    name: 'Antigravity',
    color: '#4285f4',
    bins: ['agy'],
    dirs: () => [join(LOCAL, 'agy', 'bin'), join(HOME, '.local', 'bin')],
    install: WIN ? 'irm https://antigravity.google/cli/install.ps1 | iex' : 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
    login: 'agy  (sign in once in the browser)',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    models: async bin => lines(await exec(bin, ['models'])),
    // agy takes the prompt as an argument, not on stdin.
    promptAsArg: true,
    // --mode plan: without a mode, agy -p may auto-approve file edits in the folder it runs in.
    args: ({ model, effort, prompt }) => [
      '-p', fit(prompt), '--output-format', 'json', '--mode', 'plan', '--sandbox',
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--effort', effort] : []),
    ],
    parse(out, prompt) {
      const j = json(out);
      if (!j) return { text: out.trim(), usage: guess(prompt, out) };
      if (j.status && j.status !== 'SUCCESS') throw new Error(j.error || j.status);
      return { text: String(j.response ?? '').trim(), usage: { input: j.usage?.input_tokens ?? 0, output: j.usage?.output_tokens ?? 0 } };
    },
  },

  cursor: {
    name: 'Cursor',
    color: '#8b5cf6',
    bins: ['cursor-agent'],
    dirs: () => [join(LOCAL, 'cursor-agent'), join(HOME, '.local', 'bin')],
    install: WIN ? "irm 'https://cursor.com/install?win32=true' | iex" : 'curl https://cursor.com/install -fsS | bash',
    login: 'cursor-agent login',
    efforts: [],
    models: async bin => lines(await exec(bin, ['--list-models'])).map(l => l.split(/\s+-\s+/)[0]),
    // The prompt goes through a file: cursor-agent is a .cmd script on Windows, unsafe for long arguments.
    promptAsFile: true,
    args: ({ model, promptFile }) => [
      '-p', `Read the file ${promptFile} and reply exactly as it asks.`,
      '--output-format', 'text', '--mode', 'ask', '--trust',
      ...(model ? ['--model', model] : []),
    ],
    parse: (out, prompt) => ({ text: out.trim(), usage: guess(prompt, out) }),
  },

  muse: {
    name: 'Muse',
    color: '#e1306c',
    bins: ['muse'],
    dirs: () => [join(LOCAL, 'Programs', 'muse')],
    install: 'See https://dev.meta.ai (Muse Spark Code)',
    login: 'muse login',
    efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
    models: async bin => lines(await exec(bin, ['exec', '--list-models'])).map(l => l.split(/\s+/)[0]),
    promptAsFile: true,
    args: ({ model, effort, promptFile }) => [
      'exec', '--prompt-file', promptFile, '--disable-write', '--disable-shell', '--contributor-mode', 'off',
      ...(model ? ['--model', model] : []),
      ...(effort ? ['--reasoning-effort', effort] : []),
    ],
    parse: (out, prompt) => ({ text: out.trim(), usage: guess(prompt, out) }),
  },

  // Pretend agent: no install, no account, no tokens. Lets anyone try the app first.
  demo: {
    name: 'Demo (free)',
    color: '#64748b',
    bins: [],
    dirs: () => [],
    install: '',
    login: '',
    efforts: [],
    models: async () => ['optimist', 'skeptic', 'builder'],
  },
};

function lines(out) {
  return out.replace(/\x1b\[[0-9;]*m/g, '').split(/\r?\n/).map(l => l.trim().replace(/^[-*•]\s*/, ''))
    .filter(l => l && !/[:…]$/.test(l) && SAFE_MODEL.test(l.split(/\s+-\s+/)[0]) && !/^(available|model|tip|error)/i.test(l));
}

export function findBin(id) {
  const override = process.env[`HUDDLE_${id.toUpperCase()}_BIN`];
  if (override) return existsSync(override) ? override : null;
  const agent = AGENTS[id];
  const dirs = [...(process.env.PATH ?? '').split(delimiter), ...agent.dirs()].filter(Boolean);
  const exts = WIN ? ['.exe', '.cmd', '.bat'] : [''];
  for (const bin of agent.bins)
    for (const dir of dirs)
      for (const ext of exts) {
        const full = join(dir, bin + ext);
        if (existsSync(full)) return full;
      }
  return null;
}

// Windows .cmd shims need a shell, so every argument is quoted; nothing user-typed reaches here unchecked.
function launch(bin, args, options) {
  if (!/\.(cmd|bat)$/i.test(bin)) return spawn(bin, args, options);
  const quoted = [bin, ...args].map(a => `"${String(a).replace(/["%\r\n]/g, ' ')}"`).join(' ');
  return spawn(quoted, { ...options, shell: true });
}

function kill(child) {
  if (WIN) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], () => {});
  else try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
}

export function exec(bin, args, { cwd, input = '', signal, timeout = 30_000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('stopped'));
    const env = { ...process.env, NO_COLOR: '1' };
    // Started from inside a Claude Code session, the CLI would inherit that session's settings.
    delete env.CLAUDECODE;
    const child = launch(bin, args, { cwd, env, windowsHide: true, detached: !WIN });
    let out = '', err = '', why = '';
    const stop = reason => { why = reason; kill(child); };
    const timer = setTimeout(() => stop(`no answer after ${Math.round(timeout / 1000)}s`), timeout);
    const onAbort = () => stop('stopped');
    signal?.addEventListener('abort', onAbort, { once: true });
    const done = () => { clearTimeout(timer); signal?.removeEventListener('abort', onAbort); };
    child.stdout.setEncoding('utf8').on('data', d => { if (out.length < 5e6) out += d; });
    child.stderr.setEncoding('utf8').on('data', d => { err = (err + d).slice(-2000); });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
    child.on('error', e => { done(); reject(e); });
    child.on('close', code => {
      done();
      if (why) return reject(new Error(why));
      // Some CLIs report the reason inside stdout JSON, so only that is left for the parser.
      if (code !== 0 && !out.trimStart().startsWith('{')) return reject(new Error(err.trim() || out.trim().slice(-2000) || `exit code ${code}`));
      resolve(out);
    });
  });
}

export async function detect() {
  return Promise.all(Object.entries(AGENTS).map(async ([id, a]) => {
    const bin = id === 'demo' ? 'built-in' : findBin(id);
    let models = [], note = '';
    if (bin) {
      try { models = await a.models(bin); } catch (e) { note = `Could not list models: ${e.message.slice(0, 200)}`; }
    }
    return { id, name: a.name, color: a.color, installed: !!bin, path: bin, models, efforts: a.efforts, install: a.install, login: a.login, note };
  }));
}
