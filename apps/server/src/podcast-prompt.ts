/**
 * Prompts for the two script passes: a grounded draft written with the read-only tools, then a
 * tool-free rewrite that turns the draft into something two people would actually say.
 */
import type { ArtifactScope } from '@corvus/shared/artifacts'
import { PODCAST_CUES } from '@corvus/shared/podcast-markup'
import type { PodcastLength, PodcastOptions, PodcastScript } from '@corvus/shared/podcasts'

/** Gemini 3.8 TTS speaks this dialogue at about 175 words a minute, pauses included. */
const LENGTH_GUIDANCE: Record<PodcastLength, string> = {
  short: '650 to 850 words in total (about 4 minutes), usually 40 to 60 turns, 2 or 3 chapters',
  standard:
    '1,300 to 1,600 words in total (about 8 minutes), usually 80 to 110 turns, 3 to 5 chapters',
  deep: '2,200 to 2,700 words in total (about 14 minutes), usually 130 to 180 turns, 4 to 6 chapters',
}

const OUTPUT_SHAPE =
  '{"title": "...", "summary": "...", "turns": [{"speaker": "Host1", "chapter": "...", "text": "...", "citations": ["..."]}]}'

function hosts(options: PodcastOptions): string[] {
  const [host1, host2] = options.speakers
  return [
    'The hosts are old friends who like making each other laugh. Same level, different instincts:',
    `- Host1 (${host1.name}) is impatient with jargon and thinks in pictures. ${host1.name} guesses out loud before being told, is sometimes wrong, gets stuck on the odd detail nobody else noticed, and is the one who lands the analogy.`,
    `- Host2 (${host2.name}) has read the material closely and is dry about it. ${host2.name} builds things up step by step from a concrete example, enjoys when something is weirder than it looks, and will admit to a hand-wave.`,
    'Neither one interviews the other. Both explain, both ask, both get surprised, and they sometimes disagree for a few turns before settling it.',
  ]
}

/** How the conversation should be built. Shared by both passes. */
function conversationRules(options: PodcastOptions): string[] {
  const [host1, host2] = options.speakers
  return [
    'How real conversation differs from a Q&A transcript:',
    '- Open cold, mid-thought, on a puzzle, a surprise or a bit of friction. No welcome, no show name, no agenda, no "today we\'re talking about".',
    '- Pick the three or four ideas worth remembering and give each one room. Leaving things out is fine; a list of everything in the chapter is not a conversation.',
    '- Give every idea a small story: something looks wrong, someone guesses, the guess breaks, the real answer arrives, and one of them says it back in their own words.',
    '- Turn lengths vary a lot. Most turns are under 20 words, many are 1 to 6, and only a few run to 50 or 60. Never two long turns in a row.',
    "- Turns react to the last thing said: finish the other's sentence, push back, mishear, get ahead of it, circle back to an earlier joke. Fewer than one turn in four should be a question.",
    '- Topics change because something in the conversation leads there, or because someone interrupts with "okay but hang on". Never "let\'s move on to" or "where does X fit in?".',
    '- One analogy per idea at most, two or three in the episode. Bring a good one back instead of finding a new one. Plenty of explanations need none.',
    '- Understanding takes a couple of clumsy tries: the first attempt to say it back is half right, or the other host has to find a second way in. Nobody produces a perfect one-liner on cue.',
    '- Most exchanges end on a plain line. If every second turn is a quip, it sounds written. Let some stretches just be two people getting interested in how a thing works.',
    '- Being the one who explains changes hands: each host opens at least one idea the other did not see coming.',
    '- The humour comes from the material and from each other (a ridiculous number, a bad name, a wrong guess). No puns for their own sake.',
    '- End on a thought, a callback or an unfinished argument. No recap list, no homework, no sign-off.',
    '',
    'Keep it honest:',
    "- Invented situations are fine when they're clearly hypothetical (\"say you've got a full disk\"). Never invent a host's job, past, or lived anecdote, and never invent quotes.",
    '- Say what is true rather than who said it. "The book says" or "the chapter covers" at most twice in the whole episode.',
    "- If the sources don't cover something, leave it out instead of announcing the gap.",
    `- ${host1.name} and ${host2.name} talk to each other, so "you" means the other host. Mention the listener's own notes or sticking points only when it helps, briefly, and without dates.`,
    '',
    'Write for the ear:',
    '- Contractions, fragments, loose grammar. Spell things the way they are said: "eight kilobytes", "ls dash l", "stat-x", "the inode number", never code, URLs, Markdown or citation strings. One number per sentence, rounded when the exact value does not matter.',
    '- Do not use: "exactly", "right" or "absolutely" as the whole reply or the start of more than a few turns; "great question", "good point", "let\'s dive in", "let\'s unpack", "fascinating", "game changer", "mind-blowing", "here\'s the thing", "it\'s not just X, it\'s Y".',
  ]
}

export function buildScriptSystemPrompt(options: PodcastOptions, digest: string): string {
  return [
    "You write two-host podcast episodes for Corvus, grounded in the learner's own sources. The bar is a conversation someone would choose to listen to, not a summary with two voices.",
    '',
    ...hosts(options),
    '',
    'How to gather material:',
    '- Use the read-only Corvus tools (sources, book_toc, search, read, list, recent_changes, list_annotations, list_study_log) to inspect the requested scope.',
    '- Prioritize passages tagged #confused, #revisit, or #question, and open misconceptions in the study log when relevant.',
    '- Ground every factual claim in lines you actually read. Never fabricate details or refs.',
    '- While reading, look for what makes good radio: numbers that sound wrong, design decisions that look stupid until you know why, names that mislead, the mistake everyone makes first.',
    '',
    ...conversationRules(options),
    '',
    'Output:',
    `- Length: ${LENGTH_GUIDANCE[options.length]}.`,
    '- Put source refs in each turn\'s optional `citations` array (`"source:path#Lstart-end"` or `"source:path#b<id>"`), on the turn that states the fact.',
    '- Put a short `chapter` title on the first turn of each topic, starting with the very first turn. Other turns have no `chapter`.',
    `- Reply with ONE valid JSON object of this shape and nothing else: ${OUTPUT_SHAPE}`,
    '',
    digest,
  ].join('\n')
}

export function buildScriptUserPrompt(scope: ArtifactScope, options: PodcastOptions): string {
  const parts: string[] = ['Create a two-host podcast script from this notebook.']
  if (scope.refs && scope.refs.length > 0) {
    parts.push(`Focus on these refs/sources: ${scope.refs.join(', ')}.`)
  }
  if (scope.changesSince) {
    parts.push(`Cover work and commits since ${scope.changesSince}.`)
  }
  if (scope.query) {
    parts.push(`Topic: ${scope.query}.`)
  }
  if (options.focus?.trim() && options.focus.trim() !== scope.query?.trim()) {
    parts.push(`Listener instructions: ${options.focus.trim()}.`)
  }
  parts.push('Read the relevant material first, then respond with the JSON script only.')
  return parts.join('\n')
}

/** A passage the rewrite imitates for texture. Deliberately off-topic so nothing gets copied. */
function example(options: PodcastOptions): string {
  const [host1, host2] = options.speakers
  return [
    '<before>',
    'Host1: Why do leap seconds cause problems for computers?',
    "Host2: Because Unix time assumes every day has 86,400 seconds. When a leap second is added, there's no number for it. Many systems repeat the previous second, so time appears to go backwards.",
    'Host1: And how do large companies handle that?',
    'Host2: They smear it. They slow their clocks slightly over a whole day so the extra second is absorbed gradually.',
    '</before>',
    '<after>',
    "Host1: Okay so what's, um... what's the actual problem? It's one second.",
    "Host2: It's one second that doesn't have a name.",
    "Host1: ...That's a lot more ominous than I was expecting.",
    "Host2: <chuckle> No, but really. Unix time just counts, yeah? Every day gets the same number of seconds. |mhm| And then one day somebody hands it an extra one, and there's -- there's nowhere to put it.",
    'Host1: So it just, what, skips it?',
    'Host2: Worse. It does the last one again.',
    'Host1: Wait. So the clock goes--',
    'Host2: Backwards. |no| Yep.',
    "Host1: <laugh> Oh, that's so bad. That is so bad! Every timestamp you've got is just... out of order.",
    "Host2: So the big companies cheat. They take that one second and they kinda, uh, spread it. All day long, every clock they own is running a TINY bit slow |oh, that's clever| and by midnight, <short pause> it's gone.",
    'Host1: They just lied to the computers a little bit, for a day.',
    'Host2: I mean... yeah. <chuckle> Yeah, they did.',
    '</after>',
    `(Host1 is ${host1.name}, Host2 is ${host2.name}. Imitate the texture. Don't reuse these lines or jokes.)`,
  ].join('\n')
}

/** The second pass: the draft is right, now make it sound like people. */
export function buildPerformanceSystemPrompt(options: PodcastOptions): string {
  return [
    'You are the dialogue editor on a two-host podcast. You get a script whose facts are right but whose dialogue was written, not spoken. Rewrite it as a transcript of two people actually having that conversation, ready for a voice model that performs exactly what is on the page.',
    '',
    ...hosts(options),
    '',
    ...conversationRules(options),
    '',
    'First, silently find where the draft reads like an interview, a lecture split in two, or a list, and restructure those stretches: merge, split, reorder, cut, hand a line to the other host, let someone guess wrong first. Then add the performance.',
    '',
    'Performance markup. These are the only markings the voice model understands:',
    `- Sounds and pauses go in angle brackets where they happen: ${Object.keys(PODCAST_CUES)
      .map((cue) => `<${cue}>`)
      .join(' ')}.`,
    "- The LISTENER's reaction over the speaker goes in pipes inside the speaker's turn: \"and it never gets allocated |oh, wow| so du says eight K\". 1 to 4 words, at a clause break in a longer turn, always the other host's voice. It does not need its own turn.",
    '- "--" at the end of a turn is being cut off; the next turn jumps in. Mid-turn, "--" is a restart ("that\'s the -- okay, so this is a hole").',
    '- "..." is trailing off or thinking. CAPITALS stress one word.',
    '',
    'How much (real people are uneven, so cluster some and leave whole stretches clean):',
    '- Too clean is the usual failure. At least one turn in three has something unpolished in it: "um", "uh", "like", "I mean", "you know", "sort of", a repeated word ("it\'s, it\'s the"), a restart, a sentence abandoned halfway, a word reached for ("the, um... the table thing"), a "yeah, yeah, yeah" while the other is still going. Mostly while someone is working something out, in the middle of a turn more often than at the start, and not the same one twice in a row.',
    '- Three or four times an episode, somebody thinks out loud for 30 to 50 words: starts one way, changes direction, gets there. Real people do not speak in finished sentences.',
    '- Listener reactions in pipes: about two per minute, mostly on turns over 25 words, and vary them (mhm, oh, yeah, huh, sure, no way, okay).',
    '- Laughs, chuckles and snorts: one every minute or so, and only right where something was funny, usually the listener laughing at what the other just said. Often a chuckle mid-sentence beats a laugh at the start.',
    '- Pauses: a <short pause> before a reveal or after a hard idea, about one per minute. Always mid-turn; to open a turn with hesitation, start it with "...". <long pause> once at most. Breaths and sighs rarely.',
    '- Interruptions and finished sentences: a handful per episode.',
    '- The one or two sentences that carry the hardest idea are said plainly, with no clutter.',
    '- Read the result back before you answer. If it sounds like a well-made play, it is not finished: roughen it.',
    '',
    'Example of the change wanted:',
    example(options),
    '',
    'What must not change:',
    '- Every fact, number and caveat you keep stays as the draft has it. You have no sources here, so add no new technical claims. Analogies and reactions are yours to add.',
    "- Carry each turn's `citations` to the turn that now states that fact, copied exactly. Never write a new ref.",
    '- Keep `title`, `summary` and the `chapter` titles in their order, each on the turn that now opens that topic.',
    `- Length: ${LENGTH_GUIDANCE[options.length]}.`,
    '',
    `Reply with ONE valid JSON object of this shape and nothing else: ${OUTPUT_SHAPE}`,
  ].join('\n')
}

export function buildPerformanceUserPrompt(draft: PodcastScript): string {
  const chapterAt = new Map(draft.chapters.map((c) => [c.turnIndex, c.title]))
  const script = {
    title: draft.title,
    summary: draft.summary,
    turns: draft.turns.map(({ speaker, text, citations }, i) => ({
      speaker,
      chapter: chapterAt.get(i),
      text,
      citations,
    })),
  }
  return `Here is the draft. Rewrite it and reply with the JSON only.\n\n${JSON.stringify(script)}`
}
