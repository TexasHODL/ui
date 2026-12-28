import { BettingLimit, GameVariant } from "@block52/poker-vm-sdk";
import { isBlank } from "@block52/ui-sdk/helpers";
import { BLIND_STRUCTURE_CHOICES, choiceUsesFormBlinds, openingBlindsOf, type BlindStructureChoice } from "@block52/poker-ui-core/utils/blindStructureChoice";
import { formatTableGameDisplay } from "@block52/poker-ui-core/utils/gameFormatUtils";
import { formatUsd } from "@block52/poker-ui-core/utils/moneyDisplay";
import { localDateTimeToUnixSeconds } from "@block52/poker-ui-core/utils/scheduledSng";
import { favouriteNeedsStartTime, favouriteStartTime, isMttFavouriteSetup, type FavouriteSetup } from "@block52/poker-ui-core/utils/tableFavourites";
import { SNG_BLINDS } from "@block52/poker-ui-core/constants/blindLevels";
import { createGameTypeLabel } from "./createGameType";
import { buildTournamentCreate, resolveTableSetup } from "./tableFavouriteCreate";

/** What a Table Favourite card lists (ui#279). */
export interface TableFavouriteSummary {
    type: string;
    game: string;
    seats: string;
    blinds: string;
    buyIn: string;
    /** Tournaments only. */
    startingStack?: string;
    /** Scheduled setups only: the saved start, or "Not set". */
    start?: string;
    /** The creation fee, micro-USDC; null when it can't be priced. */
    feeMicro: bigint | null;
}

const structureName = (choice: BlindStructureChoice): string => {
    const label = BLIND_STRUCTURE_CHOICES.find(option => option.value === choice)?.label ?? choice;
    return label.split(" — ")[0];
};

const blindText = (smallBlind: number, bigBlind: number, choice: BlindStructureChoice, minutes: number): string =>
    `${smallBlind}/${bigBlind} · ${structureName(choice)}${choiceUsesFormBlinds(choice) ? ` · ${minutes} min levels` : ""}`;

/** A saved datetime-local start in the viewer's own time, e.g. "Mon 8 Dec, 19:00". */
export const formatFavouriteStart = (local: string): string => {
    if (isBlank(local)) return "Not set";
    const seconds = localDateTimeToUnixSeconds(local);
    if (!Number.isFinite(seconds)) return "Not set";
    return new Date(seconds * 1000).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** The key settings of a saved setup, for its card in the lobby. */
export function summarizeFavouriteSetup(setup: FavouriteSetup, nowMs: number): TableFavouriteSummary {
    const start = favouriteNeedsStartTime(setup) ? formatFavouriteStart(favouriteStartTime(setup)) : undefined;
    if (isMttFavouriteSetup(setup)) {
        const built = buildTournamentCreate(setup, nowMs);
        const opening = built.blindPlan.preview ? openingBlindsOf(built.blindPlan.preview) : SNG_BLINDS[setup.blindsIndex];
        const { values } = setup;
        const entryFee = Number(values.entryFee);
        return {
            type: createGameTypeLabel("multi-table"),
            game: formatTableGameDisplay(GameVariant.TEXAS_HOLDEM, BettingLimit.NO_LIMIT),
            seats: `${values.seatsPerTable} per table · ${values.minEntrants}–${values.maxEntrants} entrants`,
            blinds: blindText(opening?.smallBlind ?? 0, opening?.bigBlind ?? 0, setup.blinds.choice, setup.levelMinutes),
            buyIn: `$${values.buyIn}${Number.isFinite(entryFee) && entryFee > 0 ? ` (includes $${values.entryFee} creator fee)` : ""}${values.allowRebuys ? " · rebuys" : ""}`,
            startingStack: `${values.startingStack} chips`,
            start,
            feeMicro: built.feeMicro
        };
    }
    const resolved = resolveTableSetup(setup);
    const scheduledSng = setup.gameType === "sit-and-go" && setup.scheduled;
    if (!resolved.isTournament) {
        return {
            type: createGameTypeLabel(setup.gameType),
            game: formatTableGameDisplay(setup.variant, setup.bettingLimit),
            seats: `${setup.maxPlayers} seats`,
            blinds: `$${formatUsd(resolved.smallBlind)} / $${formatUsd(resolved.bigBlind)}${setup.rakeEnabled ? ` · ${setup.rakePercentage}% rake` : ""}`,
            buyIn: `$${formatUsd(resolved.minBuyIn)} – $${formatUsd(resolved.maxBuyIn)}`,
            feeMicro: resolved.feeMicro
        };
    }
    return {
        type: `${createGameTypeLabel(setup.gameType)}${scheduledSng ? " (scheduled)" : ""}`,
        game: formatTableGameDisplay(setup.variant, setup.bettingLimit),
        seats: `${setup.playerCount} seats${favouriteNeedsStartTime(setup) ? ` · min ${setup.minPlayers}` : ""}`,
        blinds: blindText(resolved.smallBlind, resolved.bigBlind, setup.blinds.choice, setup.blindLevelMinutes),
        buyIn: `$${formatUsd(setup.sitAndGoBuyIn)}${setup.entryFee > 0 ? ` + $${formatUsd(setup.entryFee)} fee` : ""}`,
        startingStack: `${setup.startingStack} chips`,
        start,
        feeMicro: resolved.feeMicro
    };
}
