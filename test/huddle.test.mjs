import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDebate, parseVote, parseProposal, tally, winner } from '../lib/debate.mjs';
import { AGENTS, exec } from '../lib/agents.mjs';
import { serve, readConfig } from '../server.mjs';

process.env.HUDDLE_DEMO_DELAY = '1';

const config = over => ({
  question: 'q', needed: 3, rounds: 2, fallback: 'user', saver: true, budget: 0, judge: 'm1',
  members: ['A', 'B', 'C'].map((label, i) => ({ id: `m${i + 1}`, label })),
  ...over,
});

// Runs a debate where `vote(member, round)` decides each ballot.
async function play(cfg, vote, choices = []) {
  const events = [];
  let round = 0;
  await runDebate(cfg, {
    signal: new AbortController().signal,
    emit: e => { events.push(e); if (e.type === 'round') round = e.round; },
    waitForUser: async () => choices.shift() ?? null,
    ask: async (m, prompt) => ({
      text: prompt.includes('single best idea') ? `IDEA: idea ${m.label}\nbecause` : `ok\n${vote(m, round)}`,
      usage: { input: 10, output: 5 },
    }),
  });
  return { events, last: events.at(-1), rounds: events.filter(e => e.type === 'round').length - 1 };
}

test('votes and proposals are read from messy replies', () => {
  const ideas = [{ id: 1 }, { id: 2 }];
  assert.deepEqual(parseVote('End with VOTE: 1\nthinking\n**VOTE:** #2', ideas), { id: 2 });
  assert.deepEqual(parseVote('VOTE: 9', ideas), {});
  assert.deepEqual(parseVote('NEW: merge both', ideas), { newTitle: 'merge both' });
  assert.equal(parseProposal('**IDEA:** Cache it\nfast').title, 'Cache it');
});

test('a tie never wins', () => {
  const board = tally({ a: 1, b: 1, c: 2, d: 2 }, [{ id: 1 }, { id: 2 }]);
  assert.equal(winner(board, 2), null);
});

test('stops as soon as enough agree', async () => {
  const run = await play(config({ needed: 2, rounds: 3 }), m => (m.label === 'C' ? 'VOTE: 3' : 'VOTE: 1'));
  assert.equal(run.last.type, 'done');
  assert.equal(run.last.idea.id, 1);
  assert.equal(run.rounds, 1);
});

test('no agreement hands over to the user, who picks', async () => {
  const run = await play(config(), m => `VOTE: ${m.id.slice(1)}`, [{ pick: 2 }]);
  assert.equal(run.events.filter(e => e.type === 'stuck').length, 1);
  assert.equal(run.rounds, 2);
  assert.equal(run.last.how, 'Decided by you.');
  assert.equal(run.last.idea.id, 2);
});

test('the user can ask for one more round', async () => {
  const run = await play(config({ rounds: 1 }), (m, round) => (round === 1 ? `VOTE: ${m.id.slice(1)}` : 'VOTE: 1'), [{ note: 'think again' }]);
  assert.equal(run.rounds, 2);
  assert.equal(run.last.idea.id, 1);
});

test('"until agreed" gives up when nobody moves', async () => {
  const run = await play(config({ rounds: 0 }), m => `VOTE: ${m.id.slice(1)}`);
  assert.equal(run.rounds, 3);
  assert.ok(run.events.some(e => e.type === 'stuck' && /Nobody has changed/.test(e.why)));
});

test('a judge breaks the deadlock', async () => {
  let calls = 0;
  const run = await play(config({ rounds: 1, fallback: 'judge' }), m => (++calls > 3 ? 'VOTE: 3' : `VOTE: ${m.id.slice(1)}`));
  assert.equal(run.last.type, 'done');
  assert.equal(run.last.idea.id, 3);
});

test('the token budget stops further rounds', async () => {
  const run = await play(config({ rounds: 3, budget: 40 }), () => 'VOTE: 1');
  assert.equal(run.rounds, 0);
  assert.ok(run.events.some(e => e.type === 'stuck' && /budget/.test(e.why)));
});

test('a signed-out member does not block agreement', async () => {
  const run = await play(config(), m => {
    if (m.label === 'C') throw new Error('Not logged in');
    return 'VOTE: 1';
  });
  assert.equal(run.last.type, 'done');
  assert.equal(run.last.how, 'Agreed: 2 of 2 votes in round 1.');
});

test('a failed command is an error even if it printed text', async () => {
  const script = 'console.log("Error: not signed in"); process.exit(1)';
  await assert.rejects(exec(process.execPath, ['-e', script]), /not signed in/);
});

test('config is checked before anything is launched', () => {
  const members = [{ agent: 'demo', count: 2 }];
  assert.equal(readConfig({ question: 'q', members }).members[1].label, 'Demo (free) #2');
  assert.throws(() => readConfig({ question: 'q', members: [{ agent: 'demo', model: 'a" & calc', count: 2 }] }), /not allowed/);
  assert.throws(() => readConfig({ question: 'q', members: [{ agent: 'demo' }] }), /between 2/);
});

test('CLI output is parsed, including errors', () => {
  const codex = '{"type":"item.completed","item":{"type":"agent_message","text":"hi"}}\n{"type":"turn.completed","usage":{"input_tokens":3,"output_tokens":1}}';
  assert.deepEqual(AGENTS.codex.parse(codex, 'p'), { text: 'hi', usage: { input: 3, output: 1 } });
  assert.throws(() => AGENTS.claude.parse('{"is_error":true,"result":"Not logged in"}', 'p'), /Not logged in/);
});

test('a whole debate over HTTP, and other websites are refused', async t => {
  const server = await serve(0);
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const body = JSON.stringify({ question: 'What first?', rounds: 3, members: ['optimist', 'skeptic', 'builder'].map(model => ({ agent: 'demo', model })) });
  const headers = { 'content-type': 'application/json' };

  const evil = await fetch(`${base}/api/debate`, { method: 'POST', headers: { ...headers, origin: 'http://evil.example' }, body });
  assert.equal(evil.status, 403);
  assert.equal((await fetch(`${base}/api/debate`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body })).status, 415);
  assert.equal((await fetch(`${base}/../server.mjs`)).status, 404);

  const { id } = await (await fetch(`${base}/api/debate`, { method: 'POST', headers, body })).json();
  const stream = await (await fetch(`${base}/api/debate/${id}/events`)).text();
  assert.match(stream, /"type":"done"/);
  assert.match(stream, /Test the riskiest assumption first/);
});
