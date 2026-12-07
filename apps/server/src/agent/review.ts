/**
 * The "Currently in Review" header a turn from the companion beside Review carries (M18): the
 * quiz or deck, and the question or card on screen as the learner sees it. A question's answer
 * and explanation go with it only once it was checked, a card's back only once it was turned,
 * so the agent never knows more than the screen shows.
 */
import type { ArtifactDto } from '@corvus/shared/artifacts'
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
    lines.push('Choices:')
    for (const choice of question.choices) lines.push(`- ${choice}`)
    const picked = review.answer ?? null
    const pickedText = picked === null ? undefined : question.choices[picked]
    if (review.revealed) {
      const correct = question.choices[question.answer] ?? ''
      if (pickedText === undefined) lines.push("The learner's answer: none (they didn't know)")
      else {
        lines.push(
          `The learner's answer: ${pickedText} (${picked === question.answer ? 'correct' : 'incorrect'})`,
        )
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
  if (review.revealed) lines.push(`Back (turned): ${card.back}`)
  else lines.push("The card isn't turned yet. Don't give the back away unless they ask for it.")
  if (card.citations.length > 0) lines.push(`Cites: ${card.citations.join(', ')}`)
  return lines.join('\n')
}

function counted(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}
