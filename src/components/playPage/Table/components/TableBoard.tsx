/**
 * TableBoard Component
 *
 * Displays the central playing surface including:
 * - Club logo
 * - Pot displays (total pot, main pot, and each side pot when a player is all-in)
 * - Community cards
 * - Sit & Go waiting state
 */

import React, { useMemo } from "react";
import { getCardBackUrl, CardBackStyle } from "../../../../utils/cardImages";
import { useCardFaceUrl } from "../../../../theme/useTableStyles";
import { PotDisplayValues } from "@block52/poker-ui-core/utils/potDisplayUtils";
import { useCardAnimations } from "../../../../hooks/animations/useCardAnimations";
import { usePotHeldForAntes } from "../../../../hooks/animations/usePotHeldForAntes";
import { useGameSettings } from "../../../../context/GameSettingsContext";
import OppositePlayerCards from "../../Card/OppositePlayerCards";
import { TotalPotDisplay } from "./TotalPotDisplay";
import { MainPotDisplay } from "./MainPotDisplay";
import type { TableAppearanceId } from "../../../../theme/tableAppearances";
import { dealerDealStyle } from "../../../../utils/dealerDeal";

const DEFAULT_LOGO = "/texas-hodl-logo-sharp.svg";
const COMPACT_LOGO = "/texas-hodl-logo-compact.svg";

export type TableTheme = TableAppearanceId;

export interface TableBoardProps {
    // Display data
    clubLogo: string;
    potDisplayValues: PotDisplayValues;
    communityCards: string[];

    // State flags
    isSitAndGoWaitingForPlayers: boolean;

    // Styling
    cardBackStyle: CardBackStyle;
    tableTheme?: TableTheme;
    isPortrait?: boolean;
    tableSize?: number;

    // Winning hand cards — cards in this set get the lift animation
    winnerCards?: Set<string>;
}

/** What the pot pills show, as one string: a new object with the same amounts is no change. */
const potKey = (pot: PotDisplayValues): string => `${pot.totalPotRaw}|${pot.mainPotRaw}|${pot.pots.map(p => p.raw).join(",")}`;

export const TableBoard: React.FC<TableBoardProps> = ({
    clubLogo,
    potDisplayValues: livePot,
    communityCards,
    isSitAndGoWaitingForPlayers,
    cardBackStyle,
    tableTheme = "modern",
    isPortrait = false,
    tableSize = 9,
    winnerCards
}) => {
    // Phase 5 pilot: mounting useCardAnimations here (the always-mounted board)
    // drives the WS-bus animation ack — when the staggered flop/turn/river reveal
    // completes it calls bus.ackAnimation, releasing the drain's next commit. The
    // per-slot flags gate each card's drop-in below: a freshly-dealt card drops
    // into place when its staggered flag turns on, one after another. Late mount /
    // replay reveals already-dealt slots immediately.
    // The board is dealt like a dealer, on every table appearance (utils/dealerDeal): the
    // flop drops as a pile, fans out and turns over left to right; the turn and river drop and turn.
    // dealtSlots marks the cards a live deal put down; a card already on the board when the
    // page opened or reconnected is shown in place, so the deal never replays on a refresh.
    const { revealedSlots, dealtSlots } = useCardAnimations(undefined, { dealTogether: true });
    const { potAsChips, showMainPot: mainPotSetting } = useGameSettings();
    // The pot keeps its number until the antes' chips reach it (chipMotion ANTE_LAND_MS).
    const { value: potDisplayValues, landed: antesLanded } = usePotHeldForAntes(livePot, potKey);
    // Main Pot shows only if the player turned it on (Settings, default off).
    const showMainPot = mainPotSetting && potDisplayValues.showMainPot;
    // Faces come from the deck chosen in Settings > Cards.
    const getCardImageUrl = useCardFaceUrl();

    // Memoize community cards rendering
    const communityCardsElements = useMemo(() => {
        // Count how many contiguous real cards exist from position 0.
        // Prevents out-of-order reveals when the backend sends intermediate states
        // (e.g. turn revealed before flop during all-in runout).
        let contiguousCount = 0;
        for (let i = 0; i < 5; i++) {
            const c = communityCards[i];
            if (c && c !== "??" && c !== "XX") {
                contiguousCount = i + 1;
            } else {
                break;
            }
        }

        const hasWinningCards = (winnerCards?.size ?? 0) > 0;

        return Array.from({ length: 5 }).map((_, idx) => {
            const card = communityCards[idx];
            // A card shows only once its slot has been revealed by the staggered
            // deal (see useCardAnimations); until then the slot is an empty
            // placeholder, so the flop's cards drop in one after the other.
            const isDealt = idx < contiguousCount && card && card !== "??" && card !== "XX";
            const isVisible = isDealt && revealedSlots[idx] === true;
            const isWinCard = isVisible && hasWinningCards && (winnerCards!.has(card));
            const shouldMute = isVisible && hasWinningCards && !winnerCards!.has(card);

            if (isVisible) {
                const cardClasses = `${isWinCard ? " animate-win-card" : ""}${shouldMute ? " community-card-muted" : ""}`;
                if (dealtSlots?.[idx] === true) {
                    // Dealt live: the card plays the dealer's deal (Table.css .board-deal) when its
                    // slot flag flips. The deal is face down until its turn, then rolls over.
                    const deal = dealerDealStyle(idx);
                    const dealVars = {
                        "--deal-slot": deal.pileSlots,
                        "--deal-flip-at": `${deal.flipAtMs}ms`,
                        "--deal-pile-turn": `${deal.pileTurnDeg}deg`
                    } as React.CSSProperties;
                    return (
                        <div key={`${idx}-${card}`} data-deal-kind={deal.kind} style={dealVars} className={`card board-deal${cardClasses}`}>
                            <OppositePlayerCards frontSrc={getCardImageUrl(card)} backSrc={getCardBackUrl(cardBackStyle)} flipped />
                        </div>
                    );
                }
                // Already on the board (page opened or reconnected mid-hand, or a hand replay): in place.
                return (
                    <div key={`${idx}-${card}`} className={`card${cardClasses}`}>
                        <OppositePlayerCards frontSrc={getCardImageUrl(card)} backSrc={getCardBackUrl(cardBackStyle)} flipped />
                    </div>
                );
            } else {
                return (
                    <div
                        key={idx}
                        className="community-card-slot w-[85px] h-[127px] aspect-square"
                        aria-hidden="true"
                        data-testid="board-slot-empty"
                    />
                );
            }
        });
    }, [communityCards, cardBackStyle, winnerCards, revealedSlots, dealtSlots, getCardImageUrl]);

    // Vertical (portrait) tables use the narrower stacked logo so it can fill more of the felt.
    // Vice Nights uses its own neon wordmark in both orientations; do not swap in the compact brand logo.
    const isViceNights = tableTheme === "vice-nights";
    const useCompactLogo = Boolean(isPortrait) && clubLogo === DEFAULT_LOGO && !isViceNights;
    const logoSrc = isViceNights ? "/vice-nights-logo.svg" : (useCompactLogo ? COMPACT_LOGO : clubLogo);

    return (
        <>
            {/* Club Logo */}
            <div className="table-logo" data-table-theme={tableTheme} data-portrait={(isViceNights ? isPortrait : useCompactLogo) || undefined}>
                <img src={logoSrc} alt="Texas HODL" onError={(event) => {
                    if (event.currentTarget.getAttribute("src") !== DEFAULT_LOGO) {
                        event.currentTarget.src = DEFAULT_LOGO;
                    }
                }} />
            </div>

            {/* Central Display Area */}
            <div className="community-board relative z-[1] flex flex-col items-center justify-center -mt-8" data-portrait-four={isPortrait && tableSize === 4} data-portrait-seats={isPortrait ? tableSize : undefined}>
                {/* Hide pot display when sit-and-go is waiting for players */}
                {/* Fixed-height pot slot (ui#918): the pots grow upward from its bottom edge, so the
                    community cards never move with the pot count, pot-as-chips or street. */}
                <div className="pot-slot" data-testid="pot-slot" data-ante-landed={antesLanded ? "true" : undefined}>
                {!isSitAndGoWaitingForPlayers && (
                    <div className="pot-stack community-pots flex flex-col items-center lg:flex-row lg:items-end lg:gap-6">
                        {potDisplayValues.showTotalPot && (
                            <TotalPotDisplay
                                amount={potDisplayValues.totalPot}
                                rawAmount={potDisplayValues.totalPotRaw}
                                isTournamentStyle={potDisplayValues.isTournamentStyle}
                                hasMainPot={showMainPot || potDisplayValues.showSidePots}
                                asChips={potAsChips}
                            />
                        )}
                        {/* Main Pot only post-flop, and only when it differs from Total Pot (#639) */}
                        {showMainPot && (
                            <MainPotDisplay
                                amount={potDisplayValues.mainPot}
                                rawAmount={potDisplayValues.mainPotRaw}
                                isTournamentStyle={potDisplayValues.isTournamentStyle}
                                asChips={potAsChips}
                            />
                        )}
                        {/* Side pots (ui#918): one pill per pot, main pot first */}
                        {potDisplayValues.showSidePots && (
                            <div className="side-pots-row" data-count={potDisplayValues.pots.length} data-testid="side-pots">
                                {potDisplayValues.pots.map(pot => (
                                    <MainPotDisplay
                                        key={pot.label}
                                        label={pot.label}
                                        amount={pot.amount}
                                        rawAmount={pot.raw}
                                        isTournamentStyle={potDisplayValues.isTournamentStyle}
                                        asChips={potAsChips}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                )}
                </div>

                {/* Community Cards */}
                <div className="community-card-row flex gap-2 mt-8">{communityCardsElements}</div>
            </div>
        </>
    );
};
