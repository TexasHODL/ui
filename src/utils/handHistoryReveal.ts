import type { TexasHoldemStateDTO } from "@block52/poker-vm-sdk";
import { isRecord, isString } from "@block52/ui-sdk/helpers";

export interface HandCompletedInfo {
    height: number;
    board: string[];
    revealed: string[];
}

function cards(value: string | undefined): string[] {
    if (!value) return [];
    return value.split(",").map(card => card.trim().toUpperCase()).filter(Boolean);
}

/** Board and shown hole cards from the `hand_completed` event of a hand-end tx_search. */
export function handCompletedFromTxSearch(body: unknown, gameId: string, handNumber: number): HandCompletedInfo | null {
    const result = isRecord(body) && isRecord(body.result) ? body.result : null;
    const txs = result && Array.isArray(result.txs) ? result.txs : [];
    const want = gameId.toLowerCase();
    for (const tx of txs) {
        if (!isRecord(tx) || !isRecord(tx.tx_result) || Number(tx.tx_result.code ?? 0) !== 0) continue;
        const height = Number(tx.height);
        for (const event of Array.isArray(tx.tx_result.events) ? tx.tx_result.events : []) {
            if (!isRecord(event) || event.type !== "hand_completed" || !Array.isArray(event.attributes)) continue;
            const fields: Record<string, string> = {};
            for (const attribute of event.attributes) {
                if (isRecord(attribute) && isString(attribute.key) && isString(attribute.value) && !(attribute.key in fields)) {
                    fields[attribute.key] = attribute.value;
                }
            }
            if ((fields.game_id ?? "").toLowerCase() !== want) continue;
            if (Number(fields.hand_number) !== handNumber) continue;
            const eventHeight = Number(fields.block_height);
            return {
                height: Number.isSafeInteger(eventHeight) && eventHeight > 0 ? eventHeight : height,
                board: cards(fields.community_cards),
                revealed: cards(fields.revealed_hole_cards)
            };
        }
    }
    return null;
}

const CONTESTED = new Set(["active", "all-in", "showing", "mucked"]);

/**
 * Seats that reached the end of the hand without folding, in seat order.
 * Used only to place the hole cards the chain listed as revealed.
 */
export function contestedSeats(state: TexasHoldemStateDTO): Array<{ seat: number; address: string }> {
    return (state.players ?? [])
        .filter(player => CONTESTED.has(String(player.status)))
        .map(player => ({ seat: player.seat, address: (player.address ?? "").toLowerCase() }))
        .sort((a, b) => a.seat - b.seat);
}

/**
 * Place revealed hole cards on the seats that stayed in, when the count matches.
 * The event lists those hands in ascending seat order. Returns [] when the
 * seats cannot be matched, so a card is never shown on the wrong seat.
 */
export function assignRevealedCards(
    revealed: readonly string[],
    seats: ReadonlyArray<{ seat: number; address: string }>,
    holeCards = 2
): Array<{ seat: number; address: string; cards: string[] }> {
    if (revealed.length === 0 || seats.length === 0 || revealed.length !== seats.length * holeCards) return [];
    return seats.map((seat, index) => ({
        seat: seat.seat,
        address: seat.address,
        cards: revealed.slice(index * holeCards, index * holeCards + holeCards)
    }));
}
