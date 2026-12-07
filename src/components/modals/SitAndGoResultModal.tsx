import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { ModalHeader } from "../common/ModalHeader";
import { formatFlooredPrizeDollars, parsePrizeMicro, prizeMicroIsPositive } from "../../utils/prizeDisplay";
import { PrizeAmount } from "../playPage/PrizeAmount";
import type { ResultDTO } from "@block52/poker-vm-sdk";
import { useGameStateContext } from "../../context/GameStateContext";
import { hasValue, isNullish } from "@block52/ui-sdk/helpers";
import { finisherResult } from "@block52/poker-ui-core/utils/tournamentResult";
import { tournamentIdOf } from "@block52/poker-ui-core/utils/tournamentBlinds";
import { rebuyOffered } from "../../utils/rebuyUtils";
import { getFinishingHand, subscribeFinishingHand } from "../../utils/finishingHand";
import { FinishingHandRecap } from "./FinishingHandRecap";
import { useSitAndGoPlayerResults, type PlayerResultData } from "../../hooks/game/useSitAndGoPlayerResults";
import { STORAGE_KEYS } from "../../constants/storageKeys";
import { useSngPayoutStatus, isSngPayoutAlreadyClaimed } from "../../hooks/game/useSngPayoutStatus";

const PLACE_SUFFIX = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th"];
const ordinal = (place: number): string => PLACE_SUFFIX[place - 1] ?? `${place}th`;
const dismissKey = (tableId: string, userAddress: string) =>
    `viewed_sng_result_${tableId}_${userAddress.toLowerCase()}`;

interface SitAndGoResultModalProps {
    tableId: string | undefined;
    /** Resolves only after the SNG prize settlement succeeds. */
    onClaim: () => Promise<void>;
    /** True while a live finish is still shown on the table (ui#874); the modal waits. */
    held: boolean;
    /** Results from the multi-table tournament record. A directed table has none of its own. */
    tournamentResults?: ResultDTO[];
    /** How many players that tournament started with, for "2nd out of 27". */
    tournamentSize?: number;
    /**
     * Buys the busted player back in (poker-vm#2809): fires the chain register
     * for this tournament, the same action a late entrant uses. Resolves true
     * when the chain accepts. Omitted when the table isn't a rebuy tournament.
     */
    onRebuy?: () => Promise<boolean>;
    /** Whether the tournament allows rebuys, when known from its options (reentries > 0). Undefined = the chain decides. */
    rebuysAllowed?: boolean;
}

/** Opens the finishing hand immediately. Collection and navigation are separate:
 * only Collect sends a transaction; spectating simply dismisses the dialog.
 * Mount with a table-specific key so pending/collected state never crosses tables.
 */
export const SitAndGoResultModal: React.FC<SitAndGoResultModalProps> = ({ tableId, onClaim, held, tournamentResults, tournamentSize, onRebuy, rebuysAllowed }) => {
    const navigate = useNavigate();
    const collecting = useRef(false);
    const { isSitAndGo, getPlayerResult } = useSitAndGoPlayerResults();
    const { gameState } = useGameStateContext();
    const tournamentId = tournamentIdOf(gameState);
    const directed = hasValue(tournamentId);
    const userAddress = useMemo(
        () => localStorage.getItem(STORAGE_KEYS.cosmosAddress)?.toLowerCase() ?? null,
        [],
    );
    const currentResult = useMemo(() => {
        if (!userAddress) return null;
        if (directed) return finisherResult(tournamentResults, userAddress);
        if (!isSitAndGo) return null;
        return getPlayerResult(userAddress);
    }, [directed, tournamentResults, isSitAndGo, getPlayerResult, userAddress]);
    // Settlement can remove the live result. Keep the receipt and navigation
    // available until the user explicitly chooses what to do next.
    const [retainedResult, setRetainedResult] = useState<PlayerResultData | null>(null);
    useEffect(() => {
        if (currentResult) setRetainedResult(currentResult);
    }, [currentResult]);
    const playerResult = currentResult ?? retainedResult;
    const finishingHand = useSyncExternalStore(subscribeFinishingHand,
        () => tableId && userAddress ? getFinishingHand(tableId, userAddress) : null);
    const [dismissed, setDismissed] = useState(() =>
        !!tableId && !!userAddress && localStorage.getItem(dismissKey(tableId, userAddress)) === "true");
    const [prizeClaim, setPrizeClaim] = useState<{ kind: "idle" | "claiming" | "done" | "error"; message?: string }>({ kind: "idle" });
    // Rebuy progress: "error" carries the chain's own refusal (e.g. the rebuy window has closed).
    const [rebuyState, setRebuyState] = useState<{ kind: "idle" | "busy" | "error"; message?: string }>({ kind: "idle" });
    const rebuying = useRef(false);
    const payoutStatus = useSngPayoutStatus(tableId, userAddress, !directed && isSitAndGo && !!playerResult && prizeMicroIsPositive(playerResult.payout) && !dismissed);

    if ((!directed && !isSitAndGo) || !playerResult || dismissed || held || !tableId || !userAddress) return null;

    const { place, payout, isWinner } = playerResult;
    const isPaid = prizeMicroIsPositive(payout);
    const showRebuy = hasValue(onRebuy) && rebuyOffered({ tournamentId, payout, rebuysAllowed });
    const prizeMicro = parsePrizeMicro(payout);
    const flooredPrize = hasValue(prizeMicro) ? formatFlooredPrizeDollars(prizeMicro) : null;
    const isBusy = prizeClaim.kind === "claiming";
    // A directed table pays the prize straight to the wallet: nothing to collect.
    const collected = directed || prizeClaim.kind === "done" || payoutStatus.status === "claimed";
    const canNavigate = !isPaid || collected;

    const handleDismiss = () => {
        localStorage.setItem(dismissKey(tableId, userAddress), "true");
        setDismissed(true);
    };
    const handleRebuyClick = async () => {
        if (isNullish(onRebuy) || rebuying.current || rebuyState.kind === "busy") return;
        rebuying.current = true;
        setRebuyState({ kind: "busy" });
        try {
            // On success the player is seated again; dismiss so the result modal
            // clears and the table shows them back in. On refusal, show why.
            if (await onRebuy()) handleDismiss();
            else setRebuyState({ kind: "error", message: "Rebuy was not accepted. The rebuy window may have closed." });
        } catch (e) {
            setRebuyState({ kind: "error", message: e instanceof Error ? e.message : "Rebuy failed. Please try again." });
        } finally {
            rebuying.current = false;
        }
    };
    const handleReturnToLobby = () => {
        handleDismiss();
        navigate("/");
    };
    const handleCollect = async () => {
        if (collecting.current || collected || payoutStatus.status !== "unclaimed") return;
        collecting.current = true;
        try {
            setPrizeClaim({ kind: "claiming" });
            // Recheck immediately before signing: another tab may have collected.
            if (!(await payoutStatus.check())) await onClaim();
            setPrizeClaim({ kind: "done" });
        } catch (e) {
            setPrizeClaim(isSngPayoutAlreadyClaimed(e) ? { kind: "done" } : { kind: "error", message: e instanceof Error ? e.message : "Collection failed. Please try again." });
        } finally {
            collecting.current = false;
        }
    };

    const outOf = directed && hasValue(tournamentSize) ? ` out of ${tournamentSize}` : "";
    const heading = isWinner
        ? "🏆 You won the tournament!"
        : isPaid ? `You finished ${ordinal(place)}${outOf}!` : `You busted out — finished ${ordinal(place)}${outOf}.`;

    return createPortal(
        <div className="sng-result-notice sng-result-expanded" data-testid="sng-result-modal" role="dialog" aria-label="Tournament result">
            <div className="hodl-modal sng-result-panel is-expanded" data-min-fit-zoom="0.91">
                <ModalHeader kicker="Tournament" title={<span data-testid="sng-result-heading">{heading}</span>}
                    subtitle={isPaid ? undefined : "Thanks for playing."}
                    onClose={canNavigate ? handleDismiss : undefined} closeLabel="Close tournament result" />
                <FinishingHandRecap hand={finishingHand} viewerAddress={userAddress} />
                {isPaid && (
                    <div className="bg-green-500/10 border border-green-500/30 rounded-lg p-4 mb-6 text-center">
                        <div className="text-xs text-green-300 font-semibold mb-1">{directed ? "WINNINGS PAID TO YOUR WALLET" : collected ? "WINNINGS COLLECTED" : "YOUR PAYOUT"}</div>
                        <div className="text-3xl text-white font-bold" data-testid="sng-result-payout"><PrizeAmount micro={payout} /></div>
                    </div>
                )}
                {isPaid && !collected && payoutStatus.status === "checking" && <p role="status" className="finish-recap-note">Checking past payouts…</p>}
                {isPaid && !collected && payoutStatus.status === "error" && <div>
                    <p role="alert" className="finish-recap-note">Couldn’t verify past payouts. Please retry before collecting.</p>
                    <button className="hodl-secondary finish-toggle" onClick={payoutStatus.retry}>Retry payout check</button>
                </div>}
                {prizeClaim.kind === "error" && (
                    <p role="alert" className="text-xs text-red-400 text-center mb-3" data-testid="sng-result-prize-claim-error">{prizeClaim.message}</p>
                )}
                {collected && isPaid && (
                    <p role="status" className="finish-recap-note" data-testid="sng-result-prize-collected">
                        {directed ? "Your winnings were paid to your wallet." : "Your winnings have been collected."}
                    </p>
                )}
                <div className="text-center mt-4"><span className="text-xs text-gray-400">Powered by Block52</span></div>
                {/* Sticky footer: next steps stay visible even when the finishing-hand recap scrolls. */}
                {showRebuy && rebuyState.kind === "error" && (
                    <p role="alert" className="text-xs text-red-400 text-center mb-3" data-testid="sng-result-rebuy-error">{rebuyState.message}</p>
                )}
                {((isPaid && !collected && payoutStatus.status === "unclaimed") || canNavigate || showRebuy) && (
                <div className="sng-result-actions" data-testid="sng-result-actions">
                    {showRebuy && (
                        <button onClick={handleRebuyClick} disabled={rebuyState.kind === "busy"} aria-busy={rebuyState.kind === "busy"} data-testid="sng-result-rebuy-btn"
                            className="hodl-primary w-full py-3 px-4 rounded-lg text-sm font-semibold disabled:cursor-not-allowed">
                            {rebuyState.kind === "busy" ? "Rebuying…" : "Rebuy"}
                        </button>
                    )}
                    {isPaid && !directed && !collected && payoutStatus.status === "unclaimed" && (
                        <button onClick={handleCollect} disabled={isBusy} data-testid="sng-result-claim-winnings-btn"
                            className="hodl-primary w-full py-3 px-4 rounded-lg text-sm font-semibold disabled:cursor-not-allowed"
                            aria-label={isBusy ? "Collecting…" : flooredPrize ? `Collect $${flooredPrize}` : "Collect prize"}>
                            {isBusy ? "Collecting…" : flooredPrize ? `Collect $${flooredPrize}` : "Collect prize"}
                        </button>
                    )}
                    {canNavigate && <>
                        <button onClick={handleDismiss} data-testid="sng-result-view-table-btn" className="hodl-secondary rounded-lg text-sm font-semibold">View table</button>
                        <button onClick={handleReturnToLobby} data-testid="sng-result-lobby-btn" className="hodl-primary rounded-lg text-sm font-semibold">Back to lobby</button>
                    </>}
                </div>
                )}
            </div>
        </div>, document.body
    );
};

export default SitAndGoResultModal;
