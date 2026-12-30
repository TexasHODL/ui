import { useEffect, useRef, useState } from "react";
import type { NetworkEndpoints } from "../../context/NetworkContext";
import { useCometRpcApiFactory } from "../../context/CosmosApiContext";
import type { PlayerHand } from "@block52/poker-ui-core/types/players";
import {
    actionsFromTxSearch,
    chainHandRow,
    handEndsFromTxSearch,
    handStartsFromTxSearch,
    isHandAction,
    playedHandsFromActions,
    type ChainAction,
    type HandStart
} from "../../utils/handHistoryActions";
import { mapPool } from "../../utils/handHistoryRecover";

const PAGE = 100;
const CONCURRENCY = 6;

export interface ChainPlayedHands {
    hands: PlayerHand[];
    /** True while the wallet's chain actions are still being read. */
    loading: boolean;
}

/**
 * Hands the wallet acted in, read from its own chain actions, newest first as
 * pages arrive. Unlike the older recovery this does not wait for the indexer
 * list, does not use session windows, and publishes after every page.
 */
export function useChainPlayedHands(address: string | null, networks: NetworkEndpoints[]): ChainPlayedHands {
    const rpcFor = useCometRpcApiFactory();
    const [hands, setHands] = useState<PlayerHand[]>([]);
    const [loading, setLoading] = useState(false);
    const networksKey = networks.map(network => network.rpc).join("|");
    const networksRef = useRef(networks);
    networksRef.current = networks;

    useEffect(() => {
        setHands([]);
        if (!address || !/^[a-z0-9]+$/.test(address)) {
            setLoading(false);
            return;
        }
        let cancelled = false;
        setLoading(true);
        const actions: ChainAction[] = [];
        const starts = new Map<string, HandStart[]>();
        const ends = new Map<string, HandStart[]>();
        const startLoads = new Map<string, Promise<void>>();

        const publish = () => {
            if (cancelled) return;
            setHands(playedHandsFromActions(actions, starts, ends).map(chainHandRow));
        };

        const search = async (query: string, page: number): Promise<unknown> => {
            let lastError: unknown;
            for (const network of networksRef.current) {
                try {
                    return await rpcFor(network.rpc).txSearch(query, PAGE, "desc", page);
                } catch (err) {
                    lastError = err;
                }
            }
            throw lastError ?? new Error("No history node");
        };

        const loadStarts = (gameId: string): Promise<void> => {
            const existing = startLoads.get(gameId);
            if (existing) return existing;
            const load = (async () => {
                if (!/^[A-Za-z0-9._-]+$/.test(gameId)) return;
                const collected: HandStart[] = [];
                let page = 1;
                let total = Number.POSITIVE_INFINITY;
                while ((page - 1) * PAGE < total) {
                    const body = await search(`hand_started.game_id='${gameId}'`, page);
                    const parsed = handStartsFromTxSearch(body, gameId);
                    total = parsed.total;
                    collected.push(...parsed.starts);
                    if (parsed.txs === 0) break;
                    page += 1;
                }
                starts.set(gameId, collected);
                if (collected.length === 0) {
                    const body = await search(`hand_ended.game_id='${gameId}'`, 1);
                    ends.set(gameId, handEndsFromTxSearch(body, gameId));
                }
            })().catch(err => {
                console.error(`Failed to place older actions of ${gameId}:`, err);
            });
            startLoads.set(gameId, load);
            return load;
        };

        (async () => {
            const query = `action_performed.player='${address}'`;
            const first = actionsFromTxSearch(await search(query, 1), address);
            actions.push(...first.actions);
            const pages = Math.max(1, Math.ceil(first.total / PAGE));
            const needStarts = async () => {
                const games = new Set(
                    actions.filter(action => !action.handNumber && isHandAction(action.action)).map(action => action.gameId)
                );
                await Promise.all([...games].map(loadStarts));
            };
            await needStarts();
            publish();
            const rest = Array.from({ length: pages - 1 }, (_, i) => i + 2);
            // Pages are newest first, and a small pool keeps newer pages ahead of older ones.
            await mapPool(rest, CONCURRENCY, async page => {
                if (cancelled) return;
                const parsed = actionsFromTxSearch(await search(query, page), address);
                actions.push(...parsed.actions);
                await needStarts();
                publish();
            });
        })()
            .catch(err => {
                console.error("Failed to read played hands from chain actions:", err);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [address, networksKey, rpcFor]);

    return { hands, loading };
}
