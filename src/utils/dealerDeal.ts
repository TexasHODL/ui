/**
 * Dealer-style board deal, for every table appearance. Ported from block52/ui
 * #1056 (which made it Flagship-only) and #1061: the flop drops as one face-down
 * pile on the first card's spot; the top card is fanned out to the third spot and
 * the middle one to the second (the bottom card stays on the first), then the
 * flop is turned over left to right: first card, second, third. The turn and the
 * river each drop face down on their spot and turn over.
 *
 * All times in ms from the moment the card is put on the board. The whole flop
 * is done by FLOP_DONE_MS, inside the bus's ack budget for a street
 * (CARD_STAGGER_MS × 3 + CARD_DROP_MS = 1600ms). The matching CSS is in Table.css
 * (`.board-deal`); keep the numbers there in step with these.
 */

/**
 * The flop's drop and fan, one animation: the pile lands by 300ms (33.3%), rests
 * to 360ms (40%), then fans out from 360ms to the end, all three cards together
 * on one smooth ease-in-out, so they spread like a ribbon and reach their spots
 * at the same moment.
 */
export const FLOP_MOVE_MS = 900;
/** When the first flop card (the one on the left) starts to turn over. */
export const FLOP_FIRST_FLIP_MS = 920;
/** Gap between one flop card turning and the next. */
export const FLOP_FLIP_GAP_MS = 150;
/** How long one card takes to turn over. */
export const FLIP_MS = 340;
/** The turn's and the river's drop. */
export const SINGLE_DROP_MS = 420;
/** When a turn or river card starts to turn over, after it has landed. */
export const SINGLE_FLIP_AT_MS = 480;
export const FLOP_DONE_MS = FLOP_FIRST_FLIP_MS + 2 * FLOP_FLIP_GAP_MS + FLIP_MS;
export const SINGLE_DONE_MS = SINGLE_FLIP_AT_MS + FLIP_MS;

export interface DealerDealStyle {
    /** "flop" (drop in a pile, fan, flip) or "single" (drop, flip). */
    kind: "flop" | "single";
    /**
     * How many card spots left of its own spot the card starts: the flop's pile sits
     * on the first spot. The CSS turns this into a distance from the card's own
     * width and the row's gap, so it follows every board size.
     */
    pileSlots: number;
    /** When it starts to turn over. */
    flipAtMs: number;
    /** A twist while the cards lie in the pile (deg). 0: the pile is neat. */
    pileTurnDeg: number;
}

/** How board slot `slot` (0–4) is dealt. */
export const dealerDealStyle = (slot: number): DealerDealStyle => {
    if (slot >= 0 && slot < 3) {
        return {
            kind: "flop",
            pileSlots: slot,
            // Left to right: the first card, then the second, then the third.
            flipAtMs: FLOP_FIRST_FLIP_MS + slot * FLOP_FLIP_GAP_MS,
            // A neat pile, no twist: the first card stays dead still and the other two
            // slide straight out, evenly spaced the whole way.
            pileTurnDeg: 0
        };
    }
    return { kind: "single", pileSlots: 0, flipAtMs: SINGLE_FLIP_AT_MS, pileTurnDeg: 0 };
};
