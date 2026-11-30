import { describe, expect, it } from 'vitest'
import { at } from '../kit/lookup.ts'
import {
  BOOK_MASK,
  PROFILES,
  returnedMask,
  STATX_BTIME,
  STATX_CTIME,
  STATX_MTIME,
  STATX_SIZE,
} from './statxMask.logic.ts'

describe('returnedMask', () => {
  const [ls, up, nu] = [at(PROFILES, 0), at(PROFILES, 1), at(PROFILES, 2)]

  it.each([
    [ls, 0, 0x9f3f],
    [ls, STATX_SIZE, 0x9f3f],
    [ls, STATX_BTIME, 0x9f3f],
    [ls, STATX_MTIME, 0x9fff],
    [ls, STATX_CTIME, 0x9fff],
    [ls, BOOK_MASK, 0x9fff],
    [up, 0, 0x17ff],
    [up, STATX_BTIME, 0x17ff],
    [up, BOOK_MASK, 0x17ff],
    [nu, 0, 0x17ff],
    [nu, STATX_BTIME, 0x1fff],
    [nu, BOOK_MASK, 0x1fff],
  ])('%s with request %i returns the measured mask', (profile, request, mask) => {
    expect(returnedMask(profile, request)).toBe(mask)
  })

  it("names the book's mask", () => {
    expect(BOOK_MASK).toBe(0xfff)
  })
})
