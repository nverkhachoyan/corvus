import type { StudyLogKind } from '@corvus/shared/study-log'
import { CircleAlert, Lightbulb, ListTodo, type LucideIcon, Signpost } from 'lucide-react'

export const KIND_ICON: Record<StudyLogKind, LucideIcon> = {
  misconception: CircleAlert,
  insight: Lightbulb,
  exercise: ListTodo,
  decision: Signpost,
}
