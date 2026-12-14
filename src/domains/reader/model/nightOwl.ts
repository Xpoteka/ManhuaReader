/** The night owl (1.31.0): a chapter finished between 3 and 4 in the morning, on the reader's own clock, gets a word on its end card. */
export function isNightOwl(at: Date): boolean {
  return at.getHours() === 3;
}
