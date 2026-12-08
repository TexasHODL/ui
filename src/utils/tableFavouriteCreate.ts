/**
 * Turns a create-form setup (the lobby create modal's fields, or a saved Table
 * Favourite, ui#279) into what the existing create flows submit: the
 * CreateTableOptions useNewTable sends, or the CreateTournamentParams the
 * tournament tx hook sends. The lobby modal and the favourites list both go
 * through here, so a favourite creates exactly what the modal would.
 */
import { GameFormat } from "@block52/poker-vm-sdk";
import { hasValue, isBlank, isNullish } from "@block52/ui-sdk/helpers";
import { BLIND_LEVELS, DEFAULT_BLIND_LEVEL_INDEX, SNG_BLINDS } from "@block52/poker-ui-core/constants/blindLevels";
import { parseUsdcToMicro } from "@block52/poker-ui-core/constants/currency";
import { calculateBuyIn } from "@block52/poker-ui-core/utils/buyInUtils";
import { openingBlindsOf, resolveBlindStructureChoice, sngBlindFields, type BlindPlan } from "@block52/poker-ui-core/utils/blindStructureChoice";
import { isTournamentFormat } from "@block52/poker-ui-core/utils/gameFormatUtils";
import { localDateTimeToUnixSeconds, scheduledStartRejection } from "@block52/poker-ui-core/utils/scheduledSng";
import type { FavouriteBlinds, MttFavouriteSetup, TableFavouriteSetup } from "@block52/poker-ui-core/utils/tableFavourites";
import type { CreateTableOptions } from "../hooks/game/useNewTable";
import { createdTableFormat, createGameTypeFormat, isScheduledCreateType } from "./createGameType";
import { computeTableCreationFeeMicro } from "./tableCreationFee";
import { tournamentBlindStructure, tournamentCreationFeeMicro, validateTournamentForm, type TournamentFormErrors } from "./tournamentCreate";
import type { CreateTournamentParams } from "./tournamentTx";

/** The same blind plan the create form's useBlindStructureForm resolves. */
export const favouriteBlindPlan = (blinds: FavouriteBlinds, doubling: { smallBlind: number; bigBlind: number; durationMinutes: number }): BlindPlan =>
    resolveBlindStructureChoice(blinds.choice, blinds.customText, doubling, blinds.ante);

export interface ResolvedTableSetup {
    format: GameFormat;
    isTournament: boolean;
    blindPlan: BlindPlan;
    smallBlind: number;
    bigBlind: number;
    minBuyIn: number;
    maxBuyIn: number;
    /** The creation fee the chain debits, micro-USDC; null when it can't be priced. */
    feeMicro: bigint | null;
    /** Starting stack, entry fee or rake values the form would refuse. */
    extrasInvalid: boolean;
}

/** The blinds, buy-ins and creation fee a single-table setup works out to (the modal's live values). */
export function resolveTableSetup(setup: TableFavouriteSetup): ResolvedTableSetup {
    const format = createGameTypeFormat(setup.gameType);
    const isTournament = isTournamentFormat(format);
    const sng = SNG_BLINDS[setup.sngBlindsIndex] ?? SNG_BLINDS[0];
    const cash = BLIND_LEVELS[setup.cashBlindLevelIndex] ?? BLIND_LEVELS[DEFAULT_BLIND_LEVEL_INDEX];
    const blindPlan = favouriteBlindPlan(setup.blinds, { smallBlind: sng.smallBlind, bigBlind: sng.bigBlind, durationMinutes: setup.blindLevelMinutes });
    const opening = blindPlan.preview ? openingBlindsOf(blindPlan.preview) : undefined;
    const smallBlind = isTournament ? (opening?.smallBlind ?? sng.smallBlind) : cash.smallBlind;
    const bigBlind = isTournament ? (opening?.bigBlind ?? sng.bigBlind) : cash.bigBlind;
    const { minBuyIn, maxBuyIn } = calculateBuyIn({ minBuyInBB: setup.minBuyInBB, maxBuyInBB: setup.maxBuyInBB, bigBlind });
    const feeMicro = computeTableCreationFeeMicro(format, smallBlind, bigBlind, isTournament ? setup.sitAndGoBuyIn : minBuyIn, isTournament ? setup.startingStack : undefined);
    const { rakeEnabled, rakeThreshold, rakeCap, rakePercentage } = setup;
    const extrasInvalid = isTournament
        ? !Number.isInteger(setup.startingStack) || setup.startingStack <= 0 || !Number.isFinite(setup.entryFee) || setup.entryFee < 0
        : rakeEnabled && (![rakeThreshold, rakeCap, rakePercentage].every(Number.isFinite) || rakeThreshold < 0 || rakeCap < 0 || rakePercentage < 1 || rakePercentage > 10);
    return { format, isTournament, blindPlan, smallBlind, bigBlind, minBuyIn, maxBuyIn, feeMicro, extrasInvalid };
}

export type TableCreateBuild = { ok: true; options: CreateTableOptions; resolved: ResolvedTableSetup } | { ok: false; error: string; resolved: ResolvedTableSetup };

/**
 * The CreateTableOptions for a single-table setup, or why it can't be created.
 * `name` is the optional paid table name; `rakeOwner` receives a cash table's rake.
 */
export function buildTableCreateOptions(setup: TableFavouriteSetup, context: { rakeOwner: string; name?: string; nowSeconds?: number }): TableCreateBuild {
    const resolved = resolveTableSetup(setup);
    const { isTournament, blindPlan } = resolved;
    const sitAndGoScheduleOn = setup.gameType === "sit-and-go" && setup.scheduled;
    const scheduled = isScheduledCreateType(setup.gameType) || sitAndGoScheduleOn;
    const startTime = scheduled ? localDateTimeToUnixSeconds(setup.scheduledStart) : undefined;
    const created = createdTableFormat(setup.gameType, sitAndGoScheduleOn, startTime);
    if (scheduled && hasValue(startTime)) {
        const rejection = scheduledStartRejection(startTime, setup.minPlayers, setup.playerCount, context.nowSeconds);
        if (hasValue(rejection)) return { ok: false, error: rejection, resolved };
    }
    // A custom blind structure must parse before anything is sent (ui#860).
    if (isTournament && hasValue(blindPlan.error)) return { ok: false, error: `Blind structure: ${blindPlan.error}`, resolved };
    if (resolved.extrasInvalid) return { ok: false, error: "Enter a positive whole-number starting stack and valid non-negative fee amounts.", resolved };

    const isCash = resolved.format === GameFormat.CASH;
    const options: CreateTableOptions = {
        format: created.format,
        variant: setup.variant,
        bettingLimit: setup.bettingLimit,
        minBuyIn: isTournament ? setup.sitAndGoBuyIn : resolved.minBuyIn,
        maxBuyIn: isTournament ? setup.sitAndGoBuyIn : resolved.maxBuyIn,
        // Cash tables can start heads-up. A scheduled table is a tournament and
        // may start short; an unscheduled sit-and-go still requires every seat.
        minPlayers: isCash ? 2 : scheduled ? Math.min(setup.playerCount, Math.max(2, setup.minPlayers)) : setup.playerCount,
        maxPlayers: isCash ? setup.maxPlayers : setup.playerCount,
        smallBlind: resolved.smallBlind,
        bigBlind: resolved.bigBlind,
        name: isBlank(context.name) ? undefined : context.name,
        ...(isTournament && {
            sng: {
                startingStack: setup.startingStack,
                // A structure carries its own level times; the opening level's is sent for the lobby.
                ...sngBlindFields(blindPlan, setup.blindLevelMinutes),
                entryFee: setup.entryFee,
                ...(scheduled && { startTime: created.startTime }),
                ...(isScheduledCreateType(setup.gameType) && setup.lateRegistrationLevels > 0 && { lateRegistrationLevels: setup.lateRegistrationLevels })
            }
        }),
        ...(isCash &&
            setup.rakeEnabled && {
                rake: { rakeFreeThreshold: setup.rakeThreshold, rakePercentage: setup.rakePercentage, rakeCap: setup.rakeCap, owner: context.rakeOwner }
            })
    };
    return { ok: true, options, resolved };
}

export interface TournamentCreateBuild {
    params?: CreateTournamentParams;
    errors: TournamentFormErrors;
    /** The first error to show, when there is one. */
    error?: string;
    blindPlan: BlindPlan;
    /** The creation fee, micro-USDC; null when it can't be priced. */
    feeMicro: bigint | null;
}

/** The multi-table tournament form's validation (TournamentCreateFields) run on a saved setup. */
export function buildTournamentCreate(setup: MttFavouriteSetup, nowMs: number): TournamentCreateBuild {
    const sng = SNG_BLINDS[setup.blindsIndex] ?? SNG_BLINDS[0];
    const blindPlan = favouriteBlindPlan(setup.blinds, { smallBlind: sng.smallBlind, bigBlind: sng.bigBlind, durationMinutes: setup.levelMinutes });
    const result = validateTournamentForm({ values: setup.values, blindStructure: tournamentBlindStructure(blindPlan), blindError: blindPlan.error, nowMs });
    let feeMicro: bigint | null = null;
    if (hasValue(blindPlan.preview)) {
        try {
            feeMicro = tournamentCreationFeeMicro(
                parseUsdcToMicro(setup.values.buyIn),
                BigInt(isBlank(setup.values.startingStack) ? "0" : setup.values.startingStack),
                BigInt(openingBlindsOf(blindPlan.preview).bigBlind)
            );
        } catch {
            feeMicro = null;
        }
    }
    const error = Object.values(result.errors).find(hasValue) ?? (isNullish(result.params) ? "Open Edit and check the tournament setup." : undefined);
    return { params: isNullish(error) ? result.params : undefined, errors: result.errors, error, blindPlan, feeMicro };
}
