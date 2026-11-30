/**
 * The item at `index`, for tables an explorer indexes by construction (steps, layers, samples).
 * Throws instead of returning undefined, so a wrong index fails loudly in tests.
 */
export function at<T>(items: readonly T[], index: number): T {
  const item = items[index]
  if (item === undefined) throw new RangeError(`index ${index} is outside 0..${items.length - 1}`)
  return item
}

/** The item a lookup found, for lookups by an id taken from the same table. Throws if it missed. */
export function must<T>(item: T | undefined, what: string): T {
  if (item === undefined) throw new Error(`no ${what}`)
  return item
}

/** `value` as one of `values`, e.g. a `<select>`'s value as the union its options came from. */
export function oneOf<T extends string>(values: readonly T[], value: string): T {
  return must(
    values.find((v) => v === value),
    `option ${value}`,
  )
}
