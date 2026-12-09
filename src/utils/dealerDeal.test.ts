import { FLOP_MOVE_MS, FLOP_DONE_MS, FLOP_FIRST_FLIP_MS, FLOP_FLIP_GAP_MS, SINGLE_DONE_MS, SINGLE_FLIP_AT_MS, dealerDealStyle } from "./dealerDeal";

describe("dealerDealStyle", () => {
    it("piles the flop on the first card's spot", () => {
        expect(dealerDealStyle(0).pileSlots).toBe(0);
        expect(dealerDealStyle(1).pileSlots).toBe(1);
        expect(dealerDealStyle(2).pileSlots).toBe(2);
    });
    it("turns the flop over left to right: first, second, third", () => {
        expect(dealerDealStyle(0).flipAtMs).toBe(FLOP_FIRST_FLIP_MS);
        expect(dealerDealStyle(1).flipAtMs).toBe(FLOP_FIRST_FLIP_MS + FLOP_FLIP_GAP_MS);
        expect(dealerDealStyle(2).flipAtMs).toBe(FLOP_FIRST_FLIP_MS + 2 * FLOP_FLIP_GAP_MS);
        expect(dealerDealStyle(0).kind).toBe("flop");
    });
    it("drops the turn and the river on their own spot, then turns them", () => {
        for (const slot of [3, 4]) {
            expect(dealerDealStyle(slot)).toEqual({ kind: "single", pileSlots: 0, flipAtMs: SINGLE_FLIP_AT_MS, pileTurnDeg: 0 });
        }
    });
    it("lies in a neat pile, with no twist", () => {
        for (const slot of [0, 1, 2]) expect(dealerDealStyle(slot).pileTurnDeg).toBe(0);
    });
    it("uses the upstream #1061 flop timings", () => {
        expect([FLOP_MOVE_MS, FLOP_FIRST_FLIP_MS, FLOP_FLIP_GAP_MS]).toEqual([900, 920, 150]);
    });
    it("finishes each street inside the bus's street budget", () => {
        // CARD_STAGGER_MS × cards + CARD_DROP_MS: 1600ms for the flop, 1200ms for a turn or river.
        expect(FLOP_DONE_MS).toBeLessThanOrEqual(1600);
        expect(SINGLE_DONE_MS).toBeLessThanOrEqual(1200);
    });
});
