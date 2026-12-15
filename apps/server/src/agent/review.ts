// Omits answers/explanations and card backs until revealed so the agent sees only what's on screen.
import type { ArtifactDto, QuizConfidence } from '@corvus/shared/artifacts'
import type { ReviewContext } from '@corvus/shared/chat'

export function reviewHeader(artifact: ArtifactDto, review: ReviewContext): string {
  const lines = ['[Currently in Review, beside this chat]']
  const item = review.item ?? null
  if (artifact.kind === 'quiz') {
    const questions = artifact.payload.questions
    lines.push(`Quiz: ${artifact.title} (${artifact.id}, ${counted(questions.length, 'question')})`)
    const question = item === null ? undefined : questions[item]
    if (item === null || !question) {
      lines.push('On screen: the quiz cover or its results, no question open.')
      return lines.join('\n')
    }
    lines.push(`Question ${item + 1} of ${questions.length}: ${question.prompt}`)
    const typed = clip(review.typed?.trim() ?? '')
    if (review.choicesHidden && !review.revealed) {
      lines.push(
        typed
          ? `The learner is answering from memory before seeing the choices. Their answer so far: ${typed}`
          : 'The learner is answering from memory before seeing the choices.',
      )
      lines.push("The choices are hidden. Don't list them or give the answer away unless they ask.")
      if (question.citations.length > 0) lines.push(`Cites: ${question.citations.join(', ')}`)
      return lines.join('\n')
    }
    lines.push('Choices:')
    for (const choice of question.choices) lines.push(`- ${choice}`)
    if (typed) lines.push(`Before seeing the choices, the learner wrote: ${typed}`)
    const picked = review.answer ?? null
    const pickedText = picked === null ? undefined : question.choices[picked]
    if (review.revealed) {
      const correct = question.choices[question.answer] ?? ''
      if (pickedText === undefined) lines.push("The learner's answer: none (they didn't know)")
      else {
        const right = picked === question.answer
        const sure = review.confidence ? `, marked ${CONFIDENCE_LABEL[review.confidence]}` : ''
        lines.push(
          `The learner's answer: ${pickedText} (${right ? 'correct' : 'incorrect'}${sure})`,
        )
        const note = review.confidence ? confidenceNote(right, review.confidence) : null
        if (note) lines.push(note)
      }
      lines.push(`Correct answer: ${correct}`)
      lines.push(`Explanation shown: ${question.explanation}`)
    } else {
      lines.push(
        pickedText === undefined
          ? 'Not answered yet.'
          : `The learner picked "${pickedText}" but hasn't checked it yet.`,
      )
      lines.push("Don't give the answer away unless they ask for it.")
    }
    if (question.citations.length > 0) lines.push(`Cites: ${question.citations.join(', ')}`)
    return lines.join('\n')
  }

  const cards = artifact.payload.cards
  lines.push(`Flashcards: ${artifact.title} (${artifact.id}, ${counted(cards.length, 'card')})`)
  const card = item === null ? undefined : cards[item]
  if (item === null || !card) {
    lines.push('On screen: the deck cover or the end of a pass, no card open.')
    return lines.join('\n')
  }
  lines.push(`Card ${item + 1} of ${cards.length}, front: ${card.front}`)
  const typed = clip(review.typed?.trim() ?? '')
  if (review.revealed) {
    if (typed) lines.push(`The learner typed this answer before turning it: ${typed}`)
    lines.push(`Back (turned): ${card.back}`)
  } else {
    if (typed) lines.push(`The learner's answer so far (typed, not checked yet): ${typed}`)
    lines.push("The card isn't turned yet. Don't give the back away unless they ask for it.")
  }
  if (card.citations.length > 0) lines.push(`Cites: ${card.citations.join(', ')}`)
  return lines.join('\n')
}

export const CONFIDENCE_LABEL: Record<QuizConfidence, string> = {
  sure: 'sure',
  unsure: 'unsure',
  guess: 'a guess',
}

function confidenceNote(right: boolean, confidence: QuizConfidence): string | null {
  if (!right && confidence === 'sure') {
    return 'A confident miss: find the belief behind the wrong pick and show why it fails before restating the answer.'
  }
  if (right && confidence === 'guess') {
    return "A lucky guess: they don't know this yet, so treat it like a miss."
  }
  return null
}

const TYPED_LIMIT = 2000

function clip(text: string): string {
  return text.length > TYPED_LIMIT ? `${text.slice(0, TYPED_LIMIT)}… (cut)` : text
}

function counted(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}
