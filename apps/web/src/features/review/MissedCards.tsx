import { CopyPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAddMissedCards, useMissedCards } from '../../api/artifacts.ts'
import { navigate } from '../../state/route.ts'
import { addedNote, missedCardsView } from './missedCards.logic.ts'

export function MissedCards({ quizId, missed }: { quizId: string; missed: number[] }) {
  const query = useMissedCards(quizId, missed.length > 0)
  const add = useAddMissedCards(quizId)
  const view = missedCardsView(missed, query.data)
  if (view.kind === 'none' || query.isPending) return null

  if (view.kind === 'in-deck') {
    return (
      <p className="study-missed-note">
        {add.data ? addedNote(add.data.added) : 'In'}{' '}
        <Button
          type="button"
          variant="text-link"
          size="inline"
          onClick={() => void navigate({ view: 'review', artifactId: view.deckId })}
        >
          {view.deckTitle}
        </Button>
      </p>
    )
  }

  return (
    <>
      <button
        type="button"
        className="study-drill"
        disabled={add.isPending}
        title="Missed questions come back as flashcards in spaced review"
        onClick={() => add.mutate(view.questions)}
      >
        <CopyPlus size={14} aria-hidden="true" />
        {add.isPending ? 'Adding…' : view.label}
      </button>
      {add.isError && (
        <p className="study-missed-error" role="alert">
          Couldn't add them ({add.error.message}).
        </p>
      )}
    </>
  )
}
