import { useCallback, useEffect, useRef, useState } from "react";
import type { TexasHoldemStateDTO } from "@block52/poker-vm-sdk";
import { useCometRpcApiFactory } from "../../context/CosmosApiContext";
import type { NetworkEndpoints } from "../../context/NetworkContext";
import type { PlayerHand } from "@block52/poker-ui-core/types/players";
import { handKey } from "../../utils/handHistory";
import { cardsForHistoryHand, chainWonAmount, outcomeNeedsChain, type HistoryHandCards } from "../../utils/handHistoryCards";
import { loadPublicHandSnapshots, mapPool } from "../../utils/handHistoryRecover";
import { handEndedQuery, handStartedQuery, parseGameStateJson, parseTxSearchHeight } from "../../utils/handReplay";
import { assignRevealedCards, contestedSeats, handCompletedFromTxSearch, type HandCompletedInfo } from "../../utils/handHistoryReveal";
import { GAME_STATE_PATH, ownHoleCards, parseBlockTime } from "../../utils/replayCards";
import { encodeGameStateRequest, parseAbciStringResponse } from "../../utils/abciQuery";
import { getCosmosAddress, getCosmosMnemonic } from "../../utils/cosmos/storage";
import { signQueryMessage } from "../../utils/cosmos/signing";

/** Chain lookups in flight at once. */
const CONCURRENCY = 4;
/** Rows loaded ahead of the visible ones, so cards are there by the time they scroll in. */
const PREFETCH_ROWS = 10;

export interface HandHistoryCardsResult {
    cards: ReadonlyMap<string, HistoryHandCards>;
    /**
     * Ask for one row's chain data (cards, and the result when the indexer
     * can't tell). Rows ask as they come near the viewport, so a long history
     * only reads the chain for the hands being looked at.
     */
    request: (key: string) => void;
}

/**
 * Revealed cards and chain results for history rows. Recovered hands already
 * carry their snapshot. Indexed rows ask the chain at the recorded end block,
 * once a row asks for them. Folded and mucked cards stay hidden because the
 * public state masks them.
 */
export function useHandHistoryCards(
    hands: PlayerHand[],
    viewer: string | null,
    seeded: ReadonlyMap<string, TexasHoldemStateDTO>,
    networks: NetworkEndpoints[]
): HandHistoryCardsResult {
    const rpcFor = useCometRpcApiFactory();
    const [cards, setCards] = useState<ReadonlyMap<string, HistoryHandCards>>(() => new Map());
    const cache = useRef(new Map<string, HistoryHandCards>());
    // Keys a row has asked for, and keys already looked up (found or not).
    const wanted = useRef(new Set<string>());
    const attempted = useRef(new Set<string>());
    const running = useRef(false);
    const dirty = useRef(false);
    const controller = useRef<AbortController | null>(null);
    const scope = `${viewer ?? ""}|${networks.map(network => network.rpc).join("|")}`;
    const scopeRef = useRef(scope);
    const handsRef = useRef(hands);
    const seededRef = useRef(seeded);
    const networksRef = useRef(networks);
    const viewerRef = useRef(viewer);
    handsRef.current = hands;
    seededRef.current = seeded;
    networksRef.current = networks;
    viewerRef.current = viewer;
    const handsKey = hands.map(handKey).join("\n");
    const seededKey = [...seeded.keys()].sort().join("\n");

    const pump = useCallback(async () => {
        if (running.current || !viewerRef.current) return;
        const signal = controller.current?.signal;
        running.current = true;
        // Set when a row asks while this pass runs; checked once the pass ends.
        dirty.current = false;
        try {
            for (;;) {
                if (signal?.aborted) return;
                const viewerNow = viewerRef.current;
                if (!viewerNow) return;
                const order = handsRef.current.map(handKey);
                const byKey = new Map(handsRef.current.map(hand => [handKey(hand), hand]));
                const todo = new Set<string>();
                for (const key of wanted.current) {
                    const at = order.indexOf(key);
                    if (at < 0) continue;
                    for (let i = at; i < Math.min(order.length, at + 1 + PREFETCH_ROWS); i++) todo.add(order[i]);
                }
                const pending = [...todo].filter(key => !cache.current.has(key) && !attempted.current.has(key));
                if (pending.length === 0) return;
                await mapPool(pending, CONCURRENCY, async key => {
                    const hand = byKey.get(key);
                    if (!hand) return;
                    attempted.current.add(key);
                    let finished = false;
                    try {
                    let completed: HandCompletedInfo | null = null;
                    let endHeight = hand.block_height;
                    try {
                        const query = handEndedQuery(hand.game_id, hand.hand_number);
                        for (const network of networksRef.current) {
                            const body = await rpcFor(network.rpc).txSearch(query, 5, "desc");
                            completed = handCompletedFromTxSearch(body, hand.game_id, hand.hand_number);
                            if (completed) break;
                            const found = parseTxSearchHeight(body);
                            if (found) { endHeight = found; break; }
                        }
                    } catch (err) {
                        console.error("Hand end lookup failed:", err);
                    }
                    if (completed) endHeight = completed.height;
                    const snapshots = await loadPublicHandSnapshots(
                        hand.game_id,
                        hand.hand_number,
                        endHeight,
                        networksRef.current,
                        rpcFor,
                        signal
                    );
                    if (signal?.aborted) { attempted.current.delete(key); return; }
                    const entry = snapshots ? cardsForHistoryHand(snapshots.state, viewerNow) : { board: [], seats: [] };
                    if (completed && completed.board.length > 0 && entry.board.length < completed.board.length) entry.board = completed.board;
                    if (completed && snapshots && completed.revealed.length > 0) {
                        const placed = assignRevealedCards(completed.revealed, contestedSeats(snapshots.state));
                        for (const seat of placed) {
                            const existing = entry.seats.find(item => item.seat === seat.seat);
                            if (existing) {
                                if (existing.cards.length === 0) existing.cards = seat.cards;
                            } else {
                                entry.seats.push({
                                    seat: seat.seat,
                                    address: seat.address,
                                    cards: seat.cards,
                                    yours: seat.address === viewerNow.toLowerCase()
                                });
                            }
                        }
                        entry.seats.sort((a, b) => Number(b.yours) - Number(a.yours) || a.seat - b.seat);
                    }
                    const viewerSeat = snapshots?.state.players?.find(player => player.address?.toLowerCase() === viewerNow.toLowerCase())?.seat;
                    let endedAt: string | undefined;
                    try {
                        for (const network of networksRef.current) {
                            const seconds = parseBlockTime(await rpcFor(network.rpc).block(endHeight));
                            endedAt = new Date(seconds * 1000).toISOString();
                            break;
                        }
                    } catch (err) {
                        console.error("Block time lookup failed:", err);
                    }
                    const connected = getCosmosAddress();
                    const yours = entry.seats.find(seat => seat.yours);
                    if (connected && getCosmosMnemonic() && connected.toLowerCase() === viewerNow.toLowerCase() && (!yours || yours.cards.length === 0)) {
                        try {
                            const startedQuery = handStartedQuery(hand.game_id, hand.hand_number);
                            let startHeight: number | null = null;
                            for (const network of networksRef.current) {
                                startHeight = parseTxSearchHeight(await rpcFor(network.rpc).txSearch(startedQuery, 1, "asc"));
                                if (startHeight) break;
                            }
                            const heights = [startHeight, endHeight > 1 ? endHeight - 1 : endHeight].filter((height): height is number => !!height);
                            for (const height of heights) {
                                let cards: string[] | null = null;
                                for (const network of networksRef.current) {
                                    try {
                                        const rpc = rpcFor(network.rpc);
                                        const timestamp = parseBlockTime(await rpc.block(height));
                                        const signature = await signQueryMessage(timestamp);
                                        if (!signature) break;
                                        const data = encodeGameStateRequest({ gameId: hand.game_id, playerAddress: connected, timestamp, signature });
                                        const state = parseGameStateJson(parseAbciStringResponse(await rpc.abciQuery(GAME_STATE_PATH, data, height))).state;
                                        if (state.handNumber !== hand.hand_number) continue;
                                        cards = ownHoleCards(state, connected);
                                        if (cards) break;
                                    } catch (err) {
                                        console.error("Own hole cards lookup failed:", err);
                                    }
                                }
                                if (cards && cards.length > 0) {
                                    const seatNo = viewerSeat ?? hand.seat;
                                    if (yours) yours.cards = cards;
                                    else entry.seats.unshift({ seat: seatNo, address: viewerNow.toLowerCase(), cards, yours: true });
                                    break;
                                }
                            }
                        } catch (err) {
                            console.error("Own hole cards lookup failed:", err);
                        }
                    }
                    const won = snapshots && outcomeNeedsChain(hand) ? chainWonAmount(snapshots, viewerNow) : undefined;
                    cache.current.set(key, {
                        ...entry,
                        ...(won === undefined ? {} : { wonAmount: won }),
                        ...(endedAt ? { endedAt } : {}),
                        ...(viewerSeat ? { seat: viewerSeat } : {})
                    });
                    finished = true;
                } finally {
                    if (!finished && signal?.aborted) attempted.current.delete(key);
                }
                }, signal);
                if (signal?.aborted) return;
                setCards(new Map(cache.current));
            }
        } finally {
            running.current = false;
        }
        if (dirty.current && !signal?.aborted) void pumpRef.current?.();
    }, [rpcFor]);
    const pumpRef = useRef<typeof pump | null>(null);
    pumpRef.current = pump;

    const request = useCallback((key: string) => {
        if (wanted.current.has(key)) return;
        wanted.current.add(key);
        if (running.current) dirty.current = true;
        void pump();
    }, [pump]);

    useEffect(() => {
        if (scopeRef.current !== scope) {
            scopeRef.current = scope;
            cache.current = new Map();
            attempted.current = new Set();
        }
        controller.current?.abort();
        const current = new AbortController();
        controller.current = current;
        running.current = false;
        const viewerNow = viewer;
        if (!viewerNow) {
            setCards(new Map());
            return;
        }
        const known = seededRef.current;
        for (const hand of handsRef.current) {
            const state = known.get(handKey(hand));
            if (!state) continue;
            const entry = cardsForHistoryHand(state, viewerNow);
            // A recovered hand's own row already carries its chain-derived winnings.
            cache.current.set(handKey(hand), entry);
        }
        setCards(new Map(cache.current));
        void pump();
        return () => {
            current.abort();
        };
    }, [handsKey, seededKey, scope, viewer, pump]);

    return { cards, request };
}
