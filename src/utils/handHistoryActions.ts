/**
 * Every hand a wallet played, from its own `action_performed` events on chain.
 *
 * The indexer's wallet list (`hand_players`) only gets a row when the hand-end
 * snapshot it reads has round "showdown" or "end". A hand that ends because
 * everyone else folded is stored without its players, so the list skips it.
 * The chain records each action with the player, table and (on newer blocks)
 * hand number, so the wallet's own actions name every hand it was dealt into.
 */

import type { PlayerHand } from "@block52/poker-ui-core/types/players";
import { isRecord, isString } from "@block52/ui-sdk/helpers";
import { handKey } from "./handHistory";

/** Actions that don't mean the wallet was dealt into the hand. */
const NON_HAND_ACTIONS = new Set([
    "join",
    "leave",
    "new-hand",
    "deal",
    "sit-in",
    "sit-out",
    "sit-in-and-wait",
    "top-up",
    "claim-winnings",
    "force-close",
    "start"
]);

export interface ChainAction {
    gameId: string;
    action: string;
    height: number;
    /** Missing on older blocks, whose events carry no hand number. */
    handNumber?: number;
}

export interface HandStart {
    handNumber: number;
    height: number;
}

export interface PlayedChainHand {
    game_id: string;
    hand_number: number;
    /** Block of the wallet's last action in the hand. */
    lastActionHeight: number;
    folded: boolean;
    mucked: boolean;
}

function positiveInt(value: unknown): number | undefined {
    const n = typeof value === "number" ? value : isString(value) && /^\d+$/.test(value) ? Number(value) : NaN;
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** The wallet's own successful `action_performed` events in one tx_search page. */
export function actionsFromTxSearch(body: unknown, address: string): { actions: ChainAction[]; total: number; txs: number } {
    const result = isRecord(body) && isRecord(body.result) ? body.result : null;
    const txs = result && Array.isArray(result.txs) ? result.txs : [];
    const total = result ? Number(result.total_count ?? 0) : 0;
    const want = address.toLowerCase();
    const actions: ChainAction[] = [];
    for (const tx of txs) {
        if (!isRecord(tx) || !isRecord(tx.tx_result)) continue;
        if (Number(tx.tx_result.code ?? 0) !== 0) continue;
        const txHeight = positiveInt(tx.height);
        const events = Array.isArray(tx.tx_result.events) ? tx.tx_result.events : [];
        for (const event of events) {
            if (!isRecord(event) || event.type !== "action_performed" || !Array.isArray(event.attributes)) continue;
            const fields: Record<string, string> = {};
            for (const attribute of event.attributes) {
                if (isRecord(attribute) && isString(attribute.key) && isString(attribute.value)) fields[attribute.key] = attribute.value;
            }
            if ((fields.player ?? "").toLowerCase() !== want || !isString(fields.game_id) || !isString(fields.action)) continue;
            const height = positiveInt(fields.block_height) ?? txHeight;
            if (!height) continue;
            actions.push({ gameId: fields.game_id, action: fields.action, height, handNumber: positiveInt(fields.hand_number) });
        }
    }
    return { actions, total: Number.isFinite(total) ? total : 0, txs: txs.length };
}

/** `hand_started` rows of one table from a tx_search page. */
export function handStartsFromTxSearch(body: unknown, gameId: string): { starts: HandStart[]; total: number; txs: number } {
    const result = isRecord(body) && isRecord(body.result) ? body.result : null;
    const txs = result && Array.isArray(result.txs) ? result.txs : [];
    const total = result ? Number(result.total_count ?? 0) : 0;
    const want = gameId.toLowerCase();
    const starts: HandStart[] = [];
    for (const tx of txs) {
        if (!isRecord(tx) || !isRecord(tx.tx_result) || Number(tx.tx_result.code ?? 0) !== 0) continue;
        const txHeight = positiveInt(tx.height);
        for (const event of Array.isArray(tx.tx_result.events) ? tx.tx_result.events : []) {
            if (!isRecord(event) || event.type !== "hand_started" || !Array.isArray(event.attributes)) continue;
            const fields: Record<string, string> = {};
            for (const attribute of event.attributes) {
                if (isRecord(attribute) && isString(attribute.key) && isString(attribute.value)) fields[attribute.key] = attribute.value;
            }
            if ((fields.game_id ?? "").toLowerCase() !== want) continue;
            const handNumber = positiveInt(fields.hand_number);
            const height = positiveInt(fields.block_height) ?? txHeight;
            if (handNumber && height) starts.push({ handNumber, height });
        }
    }
    return { starts, total: Number.isFinite(total) ? total : 0, txs: txs.length };
}

/** `hand_ended` rows of one table, used when a table has no `hand_started` events. */
export function handEndsFromTxSearch(body: unknown, gameId: string): HandStart[] {
    const result = isRecord(body) && isRecord(body.result) ? body.result : null;
    const txs = result && Array.isArray(result.txs) ? result.txs : [];
    const want = gameId.toLowerCase();
    const ends: HandStart[] = [];
    for (const tx of txs) {
        if (!isRecord(tx) || !isRecord(tx.tx_result) || Number(tx.tx_result.code ?? 0) !== 0) continue;
        const txHeight = positiveInt(tx.height);
        for (const event of Array.isArray(tx.tx_result.events) ? tx.tx_result.events : []) {
            if (!isRecord(event) || event.type !== "hand_ended" || !Array.isArray(event.attributes)) continue;
            const fields: Record<string, string> = {};
            for (const attribute of event.attributes) {
                if (isRecord(attribute) && isString(attribute.key) && isString(attribute.value)) fields[attribute.key] = attribute.value;
            }
            if ((fields.game_id ?? "").toLowerCase() !== want) continue;
            const handNumber = positiveInt(fields.hand_number);
            const height = positiveInt(fields.block_height) ?? txHeight;
            if (handNumber && height) ends.push({ handNumber, height });
        }
    }
    return ends;
}

export function isHandAction(action: string): boolean {
    return !NON_HAND_ACTIONS.has(action);
}

/**
 * Hand number of an older action that carries none. The hand in play is the
 * latest `hand_started` at or before the action's block. An action before the
 * first recorded start belongs to hand 1, which older tables never announced
 * with `hand_started`. With no starts at all, a table that ended exactly one
 * hand is that hand.
 */
export function handNumberAt(height: number, starts: readonly HandStart[], ends: readonly HandStart[] = []): number | undefined {
    const ordered = [...starts].sort((a, b) => a.height - b.height || a.handNumber - b.handNumber);
    let current: HandStart | undefined;
    for (const start of ordered) {
        if (start.height <= height) current = start;
        else break;
    }
    if (current) return current.handNumber;
    if (ordered.length > 0) return ordered[0].handNumber === 2 ? 1 : undefined;
    const ended = [...new Set(ends.map(end => end.handNumber))];
    return ended.length === 1 ? ended[0] : undefined;
}

/**
 * Hands the wallet acted in. `startsByGame` / `endsByGame` place older actions
 * that have no hand number; such an action stays out until its table is known.
 */
export function playedHandsFromActions(
    actions: readonly ChainAction[],
    startsByGame: ReadonlyMap<string, HandStart[]>,
    endsByGame: ReadonlyMap<string, HandStart[]> = new Map()
): PlayedChainHand[] {
    const byHand = new Map<string, PlayedChainHand>();
    for (const action of actions) {
        if (!isHandAction(action.action)) continue;
        const handNumber =
            action.handNumber ??
            handNumberAt(action.height, startsByGame.get(action.gameId) ?? [], endsByGame.get(action.gameId) ?? []);
        if (!handNumber) continue;
        const key = handKey({ game_id: action.gameId, hand_number: handNumber });
        const current = byHand.get(key);
        if (!current) {
            byHand.set(key, {
                game_id: action.gameId,
                hand_number: handNumber,
                lastActionHeight: action.height,
                folded: action.action === "fold",
                mucked: action.action === "muck"
            });
            continue;
        }
        current.lastActionHeight = Math.max(current.lastActionHeight, action.height);
        if (action.action === "fold") current.folded = true;
        if (action.action === "muck") current.mucked = true;
    }
    return [...byHand.values()];
}

/**
 * A history row for a hand found on chain. Seat 0 means "not read yet": the
 * row fills it from the hand's end state when that loads. The block is the
 * wallet's last action, which keeps the hand in time order with indexed rows.
 */
export function chainHandRow(hand: PlayedChainHand): PlayerHand {
    return {
        game_id: hand.game_id,
        hand_number: hand.hand_number,
        seat: 0,
        status: hand.folded ? "folded" : hand.mucked ? "mucked" : "active",
        won_amount: 0,
        block_height: hand.lastActionHeight,
        community_cards: [],
        winner_count: 0
    };
}
