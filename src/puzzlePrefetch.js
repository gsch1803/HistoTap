/**
 * Prefetch today's committed /api/puzzle while the title screen is up, so
 * Today's Quest can paint without waiting on the network.
 */

/**
 * @typedef {{ items: object[], source?: string, message?: string }} PuzzleFetchResult
 */

/** @type {{ puzzleNumber: number, promise: Promise<PuzzleFetchResult> } | null} */
let inflight = null;

/**
 * @param {number} puzzleNumber
 * @param {(n: number) => Promise<PuzzleFetchResult>} fetcher
 */
export function prefetchCommittedPuzzle(puzzleNumber, fetcher) {
  const n = Math.floor(Number(puzzleNumber));
  if (!Number.isFinite(n) || n < 0) return;
  if (inflight?.puzzleNumber === n) return;
  inflight = {
    puzzleNumber: n,
    promise: Promise.resolve()
      .then(() => fetcher(n))
      .catch((err) => {
        console.error(err);
        return {
          items: [],
          message: "No puzzle today — check back tomorrow!",
        };
      }),
  };
}

/**
 * Prefer an in-flight/completed prefetch for this puzzle number.
 * @param {number} puzzleNumber
 * @returns {Promise<PuzzleFetchResult> | null}
 */
export function takePrefetchedPuzzle(puzzleNumber) {
  const n = Math.floor(Number(puzzleNumber));
  if (!inflight || inflight.puzzleNumber !== n) return null;
  const { promise } = inflight;
  return promise;
}

/** @internal tests */
export function resetPuzzlePrefetchForTests() {
  inflight = null;
}
