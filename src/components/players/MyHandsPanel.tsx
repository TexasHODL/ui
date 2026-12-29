import { useEffect, useMemo, useRef } from "react";
import type { TexasHoldemStateDTO } from "@block52/poker-vm-sdk";
import { Link } from "react-router-dom";
import { HandHistoryCards } from "../explorer/HandHistoryCards";
import { ExplorerEmpty, ExplorerError, ExplorerLoading, ExplorerPanel, ExplorerReloadButton } from "../explorer/ExplorerPanel";
import { NETWORK_PRESETS, useNetwork } from "../../context/NetworkContext";
import { useMyHandHistory } from "../../hooks/player/useMyHandHistory";
import { useChainPlayedHands } from "../../hooks/player/useChainPlayedHands";
import { useHandHistoryCards } from "../../hooks/player/useHandHistoryCards";
import { useIndexerStatus } from "../../hooks/player/useIndexerStatus";
import { useTableFormats } from "../../hooks/player/useTableFormats";
import { describeHandOutcome, describeIndexing, handKey, HandOutcomeTone } from "../../utils/handHistory";
import { displayBoard, historyCountLabel, mergeHistoryHands, type HistoryHandCards } from "../../utils/handHistoryCards";
import { historyNetworks } from "../../utils/handReplay";
import { formatTimestampRelative } from "@block52/poker-ui-core/utils/formatUtils";
import { truncateMiddle } from "@block52/poker-ui-core/utils/stringUtils";
import { getCardImageUrl } from "../../utils/cardImages";
import { hasContent, hasElements, isEmpty } from "@block52/ui-sdk/helpers";
import { playerProfilePath } from "../../utils/profileHub";
import { tableUrl } from "@block52/poker-ui-core/utils/tableUrl";
import type { PlayerHand } from "@block52/poker-ui-core/types/players";
import styles from "../../pages/explorer/AllAccountsPage.module.css";

// The indexer allows up to 1000 rows a page. 25 made a long history (900+ hands)
// about 38 requests one after another before the list was complete.
const PAGE_SIZE = 1000;
const NO_SEEDED_STATES: ReadonlyMap<string, TexasHoldemStateDTO> = new Map();
/** Rows whose chain data is asked for before any row reports being on screen. */
const FIRST_ROWS = 12;

const toneClass: Record<HandOutcomeTone, string> = {
    won: "text-green-400 font-semibold",
    lost: "text-red-400",
    neutral: "text-gray-300"
};

interface MyHandsPanelProps {
    /** Wallet whose hands to list. Null shows the create-a-wallet empty state. */
    address: string | null | undefined;
    /**
     * The standalone page links the address back to the profile. The profile
     * tab is already that page, so it leaves the link off.
     */
    linkProfile?: boolean;
}

/**
 * "My Hand History" (ui#721): every indexed hand the wallet played, across
 * tables and sessions, newest first, plus played hands the indexer failed to
 * attach. Each opens its read-only replay. Shared by `/hands` and the profile tab.
 */
export function MyHandsPanel({ address, linkProfile = false }: MyHandsPanelProps) {
    const wallet = hasContent(address) ? address : null;
    const { currentNetwork } = useNetwork();
    const indexerStatus = useIndexerStatus();
    const networks = useMemo(() => historyNetworks(currentNetwork, NETWORK_PRESETS), [currentNetwork]);
    const { hands, total, loading, error, hasMore, loadMore, reload } = useMyHandHistory(
        wallet,
        `${currentNetwork.name}|${currentNetwork.rest}`,
        PAGE_SIZE
    );
    const recovered = useChainPlayedHands(wallet, networks);
    const displayed = useMemo(() => mergeHistoryHands(hands, recovered.hands), [hands, recovered.hands]);
    const { cards: cardMap, request: requestCards } = useHandHistoryCards(displayed, wallet, NO_SEEDED_STATES, networks);
    // Recovered hands were rebuilt from the chain, so their own won_amount is already right.
    const recoveredKeys = useMemo(() => new Set(recovered.hands.map(handKey).filter(key => !hands.some(hand => handKey(hand) === key))), [recovered.hands, hands]);
    useEffect(() => {
        for (const hand of displayed.slice(0, FIRST_ROWS)) requestCards(handKey(hand));
    }, [displayed, requestCards]);
    const formats = useTableFormats(useMemo(() => displayed.map(h => h.game_id), [displayed]));
    const count = Math.max(total, displayed.length);

    const header = (
        <span className="flex items-center gap-2 min-w-0">
            <span>My hands{count > 0 ? ` · ${count.toLocaleString()}` : ""}</span>
            {linkProfile && hasContent(wallet) && (
                <Link to={playerProfilePath(wallet)} title={wallet} className={`font-mono text-xs truncate hover:underline ${styles.brandText}`}>
                    {truncateMiddle(wallet, 10, 6)}
                </Link>
            )}
        </span>
    );

    return (
        <>
            <ExplorerPanel header={header} action={hasContent(wallet) ? <ExplorerReloadButton onClick={reload} busy={loading} label="Reload hands" /> : null}>
                {!hasContent(wallet) ? (
                    <ExplorerEmpty>
                        <span className="page-empty-symbol" aria-hidden="true">
                            ♠
                        </span>
                        <h2>Your hand history starts here</h2>
                        <p>Create or import your game wallet to see the hands you’ve played.</p>
                        <Link to="/wallet" className="page-button-primary">
                            Set up your wallet
                        </Link>
                    </ExplorerEmpty>
                ) : error && isEmpty(hands) ? (
                    <ExplorerError>{error}</ExplorerError>
                ) : isEmpty(displayed) && (loading || recovered.loading) ? (
                    <ExplorerLoading label="Loading your hands…" />
                ) : isEmpty(displayed) ? (
                    <ExplorerEmpty>
                        <span className="page-empty-symbol" aria-hidden="true">
                            ♠
                        </span>
                        <h2>Your next hand is waiting</h2>
                        <p>No indexed hands for this wallet yet. Once you play, your results and replays will appear here.</p>
                        <Link to="/" className="page-button-primary">
                            Find a table ↗
                        </Link>
                    </ExplorerEmpty>
                ) : (
                    <>
                    {recovered.loading && (
                        <p className="px-3 sm:px-4 py-2 text-xs text-gray-400 border-b border-white/5" role="status">Loading more hands…</p>
                    )}
                    <ul className="divide-y divide-white/5">
                        {displayed.map(hand => (
                            <HandRow
                                key={handKey(hand)}
                                hand={hand}
                                outcome={describeHandOutcome(
                                    hand,
                                    formats.get(hand.game_id),
                                    cardMap.get(handKey(hand))?.wonAmount ?? (recoveredKeys.has(handKey(hand)) ? hand.won_amount : undefined)
                                )}
                                cards={cardMap.get(handKey(hand))}
                                onNear={requestCards}
                            />
                        ))}
                    </ul>
                    </>
                )}

                {hasContent(wallet) && hasElements(displayed) && (
                    <div className="px-3 sm:px-4 py-3 flex flex-col items-center gap-2 border-t border-white/5">
                        {error && <p className="text-sm text-red-400">{error}</p>}
                        <p className="text-xs text-gray-400">{historyCountLabel(displayed.length, total)}</p>
                        {recovered.loading && <p className="text-xs text-gray-400" role="status">Loading more hands…</p>}
                        {hasMore && (
                            <button
                                type="button"
                                onClick={loadMore}
                                disabled={loading}
                                className="px-4 py-1.5 rounded-lg text-sm text-white bg-white/10 hover:bg-white/20 transition-colors disabled:opacity-50"
                            >
                                {loading ? "Loading…" : "Load more"}
                            </button>
                        )}
                    </div>
                )}
            </ExplorerPanel>
            {indexerStatus && <p className="page-index-status">{describeIndexing(indexerStatus)}</p>}
        </>
    );
}

function HandRow({
    hand,
    outcome,
    cards,
    onNear
}: {
    hand: PlayerHand;
    outcome: { label: string; tone: HandOutcomeTone };
    cards?: HistoryHandCards;
    /** Called with the hand's key when the row is on screen or close to it. */
    onNear: (key: string) => void;
}) {
    const replayUrl = `${tableUrl(hand.game_id)}?hand=${hand.hand_number}`;
    const rowRef = useRef<HTMLLIElement | null>(null);
    const key = handKey(hand);
    useEffect(() => {
        const element = rowRef.current;
        if (!element || typeof IntersectionObserver === "undefined") {
            onNear(key);
            return;
        }
        const observer = new IntersectionObserver(
            entries => {
                if (entries.some(entry => entry.isIntersecting)) {
                    onNear(key);
                    observer.disconnect();
                }
            },
            { rootMargin: "600px 0px" }
        );
        observer.observe(element);
        return () => observer.disconnect();
    }, [key, onNear]);
    const board = displayBoard(hand.community_cards, cards?.board);
    return (
        <li ref={rowRef} className="px-3 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
            <div className="flex-1 min-w-0">
                <div className="flex items-baseline gap-2 flex-wrap">
                    <Link to={replayUrl} className="text-white font-semibold hover:underline">
                        Hand #{hand.hand_number}
                    </Link>
                    {(hand.seat > 0 || (cards?.seat ?? 0) > 0) && <span className="text-xs text-gray-400">Seat {hand.seat > 0 ? hand.seat : cards?.seat}</span>}
                    <span className={`text-sm ${toneClass[outcome.tone]}`}>{outcome.label}</span>
                </div>
                <p className="mt-0.5 text-xs text-gray-400 truncate">
                    Table{" "}
                    <span className="font-mono" title={hand.game_id}>
                        {truncateMiddle(hand.game_id, 8, 6)}
                    </span>
                    {" · "}
                    {hand.ended_at || cards?.endedAt ? formatTimestampRelative(hand.ended_at || cards?.endedAt || "") : `block ${hand.block_height.toLocaleString()}`}
                </p>
                <HandHistoryCards seats={cards?.seats ?? []} />
            </div>
            {hasElements(board) && (
                <div className="flex gap-1 shrink-0 flex-wrap" aria-label={`Board ${board.join(" ")}`}>
                    {board.map((card, i) => (
                        <img key={i} src={getCardImageUrl(card.toUpperCase())} alt={card.toUpperCase()} className="w-6 sm:w-7 rounded-sm" />
                    ))}
                </div>
            )}
            <div className="flex gap-3 shrink-0 text-sm">
                <Link to={replayUrl} className={`hover:underline ${styles.brandText}`}>
                    Replay
                </Link>
                <Link to={`/explorer/hand/${hand.game_id}/${hand.hand_number}`} className="text-gray-300 hover:underline">
                    Details
                </Link>
            </div>
        </li>
    );
}
