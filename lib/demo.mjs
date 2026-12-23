// Scripted replies for the free Demo agent. No network, no tokens.
const PITCH = {
  optimist: ['Ship a tiny version this week', 'Real users beat guesses. Put the smallest useful version in front of ten people.'],
  skeptic: ['Test the riskiest assumption first', 'If the core assumption is wrong, everything built on it is wasted.'],
  builder: ['Build one end-to-end slice', 'One thin path through the whole system exposes the hard parts early.'],
};

export async function demoAsk(member, prompt, signal) {
  await new Promise((ok, no) => {
    const timer = setTimeout(ok, Number(process.env.HUDDLE_DEMO_DELAY ?? 700 + Math.random() * 900));
    signal?.addEventListener('abort', () => { clearTimeout(timer); no(new Error('stopped')); }, { once: true });
  });
  const [title, why] = PITCH[member.model] ?? PITCH.builder;
  const usage = { input: 0, output: 0 };
  if (prompt.includes('Propose your single best idea')) return { text: `IDEA: ${title}\n${why}`, usage };
  const ids = [...prompt.matchAll(/^#(\d+) (.+?) \(by /gm)].map(m => ({ id: m[1], title: m[2] }));
  const round = Number(prompt.match(/Round (\d+)\./)?.[1] ?? 1);
  // Everyone holds their ground in round 1, then comes round to the riskiest-assumption idea.
  const target = (round < 2 && ids.find(i => i.title === title)) || ids.find(i => i.title === PITCH.skeptic[0]) || ids[0];
  const line = round < 2 ? `I still think "${title.toLowerCase()}" wins. ${why}` : `Fair point. "${target.title}" should come first; the rest follows from it.`;
  return { text: `${line}\nVOTE: ${target.id}`, usage };
}
