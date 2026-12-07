import type {
  ArtifactScope,
  Flashcard,
  FlashcardsPayload,
  QuizPayload,
  QuizQuestion,
} from '@corvus/shared/artifacts'
import { z } from 'zod'

export const MAX_QUESTIONS = 20
export const MAX_CARDS = 40
const MAX_CITATIONS = 6

const citationsSchema = z
  .array(z.string().min(1))
  .min(1)
  .max(MAX_CITATIONS)
  .describe(
    'Refs that ground this item, exactly as the read tool prints them ("source:path#Lstart-end"). ' +
      'Cite the lines you actually read; at least one.',
  )

const studyLogIdsSchema = z
  .array(z.string().regex(/^[0-9a-f]{8}$/, 'study log ids are 8 hex characters'))
  .min(1)
  .max(4)
  .optional()
  .describe(
    'Ids of the study log entries (from list_study_log) this item re-checks: an open ' +
      'misconception it targets, or a resolved one due for a re-check. Omit when none.',
  )

export const scopeSchema = z
  .object({
    refs: z
      .array(z.string().min(1))
      .optional()
      .describe('Files, directories or line ranges the material came from.'),
    changesSince: z
      .string()
      .min(1)
      .optional()
      .describe('Commit SHA or ISO date the work was taken since, for "this week" style scopes.'),
    query: z.string().min(1).optional().describe('Topic or search terms, if the scope is a topic.'),
  })
  .strict()
  .describe('What the artifact covers, as you resolved the request.')

export const quizQuestionSchema = z
  .object({
    prompt: z.string().min(1).describe('The question. Markdown allowed.'),
    choices: z.array(z.string().min(1)).min(2).max(6).describe('2–6 answer choices.'),
    answer: z.number().int().min(0).describe('0-based index of the correct choice in choices.'),
    explanation: z
      .string()
      .min(1)
      .describe('Why the answer is right (and the tempting wrong one wrong), with refs.'),
    citations: citationsSchema,
    studyLogIds: studyLogIdsSchema,
  })
  .strict()
  .refine((q) => q.answer < q.choices.length, {
    message: 'answer must be a valid index into choices',
    path: ['answer'],
  })
  .refine((q) => new Set(q.choices.map((c) => c.trim())).size === q.choices.length, {
    message: 'choices must be distinct',
    path: ['choices'],
  })

export const flashcardSchema = z
  .object({
    front: z.string().min(1).describe('Prompt side: a question, term or code to explain.'),
    back: z.string().min(1).describe('Answer side, concise. Markdown allowed.'),
    citations: citationsSchema,
    studyLogIds: studyLogIdsSchema,
  })
  .strict()

const titleSchema = z.string().min(1).max(120).describe('Short title, e.g. "Chapter 6: inodes".')

const replacesSchema = z
  .string()
  .min(1)
  .optional()
  .describe(
    'Id of an existing quiz or flashcard deck in this notebook to regenerate in place, ' +
      'updating its content and provenance while preserving past attempts and review history.',
  )

export const saveQuizInput = {
  title: titleSchema,
  scope: scopeSchema,
  questions: z.array(quizQuestionSchema).min(1).max(MAX_QUESTIONS),
  replaces: replacesSchema,
}

export const saveFlashcardsInput = {
  title: titleSchema,
  scope: scopeSchema,
  cards: z.array(flashcardSchema).min(1).max(MAX_CARDS),
  replaces: replacesSchema,
}

export const quizPayloadSchema = z.object({ questions: z.array(quizQuestionSchema) })
export const flashcardsPayloadSchema = z.object({ cards: z.array(flashcardSchema) })

// Keep the zod schemas and the shared API types in step.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false
const typesMatch: [
  Same<z.infer<typeof scopeSchema>, ArtifactScope>,
  Same<z.infer<typeof quizQuestionSchema>, QuizQuestion>,
  Same<z.infer<typeof flashcardSchema>, Flashcard>,
  Same<z.infer<typeof quizPayloadSchema>, QuizPayload>,
  Same<z.infer<typeof flashcardsPayloadSchema>, FlashcardsPayload>,
] = [true, true, true, true, true]
void typesMatch
