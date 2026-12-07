/**
 * Table Favourites (ui#279): saved create-table setups a player can create
 * again in one click. Pure data only: the shape of a saved setup, reading and
 * writing it as the JSON the app keeps in the browser, list edits, and the
 * start-time check for scheduled setups. The app owns storage and the create
 * flow; a favourite never holds a table name (names are one per table).
 */
import { BettingLimit, GameVariant } from "@block52/poker-vm-sdk";
import { hasValue, isBlank, isBoolean, isNullish, isNumber, isRecord, isString } from "@block52/ui-sdk/helpers";
import { BLIND_LEVELS, SNG_BLINDS } from "../constants/blindLevels";
import type { AnteFormState } from "./anteRule";
import { isBlindStructureChoice, type BlindStructureChoice } from "./blindStructureChoice";
import { toCreatableBettingLimit, toGameVariant } from "./gameFormatUtils";
import { localDateTimeToUnixSeconds } from "./scheduledSng";

/** The browser storage key. Bump the version when the saved shape changes. */
export const TABLE_FAVOURITES_VERSION = 1;
export const TABLE_FAVOURITES_STORAGE_KEY = `texashodl.tableFavourites.v${TABLE_FAVOURITES_VERSION}`;
/** Longest favourite name kept. */
export const TABLE_FAVOURITE_NAME_MAX = 40;
/** Most favourites kept in one browser. */
export const TABLE_FAVOURITES_MAX = 30;
/** Longest custom blind structure text kept. */
const CUSTOM_TEXT_MAX = 4000;

/** The blind structure part of a create form: structure choice, custom text and ante controls. */
export interface FavouriteBlinds {
    choice: BlindStructureChoice;
    customText: string;
    ante: AnteFormState;
}

/** A single-table setup: cash game, sit-and-go or single-table tournament. Mirrors the lobby create modal's fields. */
export interface TableFavouriteSetup {
    gameType: "cash" | "sit-and-go" | "tournament";
    variant: GameVariant;
    bettingLimit: BettingLimit;
    /** Sit & Go / tournament buy-in, USDC. */
    sitAndGoBuyIn: number;
    /** Sit & Go / tournament seats. */
    playerCount: number;
    /** Cash game seats. */
    maxPlayers: number;
    /** Index into BLIND_LEVELS (cash blinds, dollars). */
    cashBlindLevelIndex: number;
    minBuyInBB: number;
    maxBuyInBB: number;
    startingStack: number;
    blindLevelMinutes: number;
    /** Index into SNG_BLINDS (tournament opening blinds, chips). */
    sngBlindsIndex: number;
    /** The Sit & Go start-time card is on (a Tournament always has a start time). */
    scheduled: boolean;
    /** datetime-local value; "" when none is set. */
    scheduledStart: string;
    minPlayers: number;
    lateRegistrationLevels: number;
    entryFee: number;
    rakeEnabled: boolean;
    rakeThreshold: number;
    rakePercentage: number;
    rakeCap: number;
    blinds: FavouriteBlinds;
}

/** The multi-table tournament form's values, as the form keeps them (strings, as typed). */
export interface MttFavouriteValues {
    buyIn: string;
    entryFee: string;
    startingStack: string;
    seatsPerTable: string;
    minEntrants: string;
    maxEntrants: string;
    /** datetime-local value; "" when none is set. */
    startTime: string;
    actionTimeoutSeconds: string;
    lateRegistrationLevels: string;
    allowRebuys: boolean;
    maxRebuys: string;
    rebuyUntilLevel: string;
}

/** A multi-table tournament setup. */
export interface MttFavouriteSetup {
    gameType: "multi-table";
    values: MttFavouriteValues;
    /** Index into SNG_BLINDS. */
    blindsIndex: number;
    levelMinutes: number;
    blinds: FavouriteBlinds;
}

export type FavouriteSetup = TableFavouriteSetup | MttFavouriteSetup;

export interface TableFavourite {
    id: string;
    name: string;
    /** Unix ms. */
    createdAt: number;
    /** Unix ms. */
    updatedAt: number;
    setup: FavouriteSetup;
}

export const isMttFavouriteSetup = (setup: FavouriteSetup): setup is MttFavouriteSetup => setup.gameType === "multi-table";

/** A favourite name as kept: trimmed, single-spaced, at most {@link TABLE_FAVOURITE_NAME_MAX} characters. */
export const normalizeFavouriteName = (name: string): string => name.trim().replace(/\s+/g, " ").slice(0, TABLE_FAVOURITE_NAME_MAX).trim();

// ---------------------------------------------------------------------------
// Reading saved data. Anything that is not a whole, valid favourite is skipped,
// so old or hand-edited data never breaks the lobby.

const finite = (value: unknown, min = -Infinity): value is number => isNumber(value) && Number.isFinite(value) && value >= min;
const whole = (value: unknown, min: number, max = Infinity): value is number => finite(value, min) && Number.isInteger(value) && value <= max;
const shortString = (value: unknown, max = 64): value is string => isString(value) && value.length <= max;

function readBlinds(raw: unknown): FavouriteBlinds | undefined {
    if (!isRecord(raw) || !isString(raw.choice) || !isBlindStructureChoice(raw.choice)) return undefined;
    if (!shortString(raw.customText, CUSTOM_TEXT_MAX)) return undefined;
    const ante = raw.ante;
    if (!isRecord(ante) || !isBoolean(ante.enabled) || !whole(ante.startLevel, 1) || !finite(ante.percentOfBigBlind, 0)) return undefined;
    return {
        choice: raw.choice,
        customText: raw.customText,
        ante: { enabled: ante.enabled, startLevel: ante.startLevel, percentOfBigBlind: ante.percentOfBigBlind }
    };
}

function readTableSetup(raw: Record<string, unknown>): TableFavouriteSetup | undefined {
    const gameType = raw.gameType;
    if (gameType !== "cash" && gameType !== "sit-and-go" && gameType !== "tournament") return undefined;
    const variant = isString(raw.variant) ? toGameVariant(raw.variant) : undefined;
    if (isNullish(variant)) return undefined;
    const bettingLimit = isString(raw.bettingLimit) ? toCreatableBettingLimit(raw.bettingLimit, variant) : undefined;
    if (isNullish(bettingLimit)) return undefined;
    const blinds = readBlinds(raw.blinds);
    if (isNullish(blinds)) return undefined;
    const numbersOk =
        finite(raw.sitAndGoBuyIn, 0) &&
        whole(raw.playerCount, 2, 9) &&
        whole(raw.maxPlayers, 2, 9) &&
        whole(raw.cashBlindLevelIndex, 0, BLIND_LEVELS.length - 1) &&
        finite(raw.minBuyInBB, 0) &&
        finite(raw.maxBuyInBB, 0) &&
        finite(raw.startingStack) &&
        finite(raw.blindLevelMinutes, 0) &&
        whole(raw.sngBlindsIndex, 0, SNG_BLINDS.length - 1) &&
        whole(raw.minPlayers, 0, 9) &&
        whole(raw.lateRegistrationLevels, 0) &&
        finite(raw.entryFee) &&
        finite(raw.rakeThreshold) &&
        finite(raw.rakePercentage) &&
        finite(raw.rakeCap);
    if (!numbersOk || !isBoolean(raw.scheduled) || !isBoolean(raw.rakeEnabled) || !shortString(raw.scheduledStart)) return undefined;
    return {
        gameType,
        variant,
        bettingLimit,
        sitAndGoBuyIn: raw.sitAndGoBuyIn as number,
        playerCount: raw.playerCount as number,
        maxPlayers: raw.maxPlayers as number,
        cashBlindLevelIndex: raw.cashBlindLevelIndex as number,
        minBuyInBB: raw.minBuyInBB as number,
        maxBuyInBB: raw.maxBuyInBB as number,
        startingStack: raw.startingStack as number,
        blindLevelMinutes: raw.blindLevelMinutes as number,
        sngBlindsIndex: raw.sngBlindsIndex as number,
        scheduled: raw.scheduled,
        scheduledStart: raw.scheduledStart,
        minPlayers: raw.minPlayers as number,
        lateRegistrationLevels: raw.lateRegistrationLevels as number,
        entryFee: raw.entryFee as number,
        rakeEnabled: raw.rakeEnabled,
        rakeThreshold: raw.rakeThreshold as number,
        rakePercentage: raw.rakePercentage as number,
        rakeCap: raw.rakeCap as number,
        blinds
    };
}

const MTT_STRING_FIELDS = [
    "buyIn",
    "entryFee",
    "startingStack",
    "seatsPerTable",
    "minEntrants",
    "maxEntrants",
    "startTime",
    "actionTimeoutSeconds",
    "lateRegistrationLevels",
    "maxRebuys",
    "rebuyUntilLevel"
] as const;

function readMttSetup(raw: Record<string, unknown>): MttFavouriteSetup | undefined {
    const values = raw.values;
    if (!isRecord(values) || !isBoolean(values.allowRebuys)) return undefined;
    if (!MTT_STRING_FIELDS.every(field => shortString(values[field]))) return undefined;
    if (!whole(raw.blindsIndex, 0, SNG_BLINDS.length - 1) || !finite(raw.levelMinutes, 0)) return undefined;
    const blinds = readBlinds(raw.blinds);
    if (isNullish(blinds)) return undefined;
    const kept = Object.fromEntries(MTT_STRING_FIELDS.map(field => [field, values[field] as string])) as Omit<MttFavouriteValues, "allowRebuys">;
    return { gameType: "multi-table", values: { ...kept, allowRebuys: values.allowRebuys }, blindsIndex: raw.blindsIndex as number, levelMinutes: raw.levelMinutes as number, blinds };
}

/** One saved setup, or undefined when it is not a whole, valid setup. */
export function readFavouriteSetup(raw: unknown): FavouriteSetup | undefined {
    if (!isRecord(raw)) return undefined;
    return raw.gameType === "multi-table" ? readMttSetup(raw) : readTableSetup(raw);
}

/** One saved favourite, or undefined when any part of it is missing or invalid. */
export function readTableFavourite(raw: unknown): TableFavourite | undefined {
    if (!isRecord(raw) || !shortString(raw.id, 100) || isBlank(raw.id) || !isString(raw.name)) return undefined;
    const name = normalizeFavouriteName(raw.name);
    if (isBlank(name) || !finite(raw.createdAt, 0) || !finite(raw.updatedAt, 0)) return undefined;
    const setup = readFavouriteSetup(raw.setup);
    if (isNullish(setup)) return undefined;
    return { id: raw.id, name, createdAt: raw.createdAt, updatedAt: raw.updatedAt, setup };
}

/**
 * The favourites in a stored JSON string. Takes the versioned
 * `{ version, favourites }` envelope or a bare array; skips bad entries and
 * repeated ids; returns [] for missing, unparseable or newer-version data.
 */
export function parseTableFavourites(stored: string | null | undefined): TableFavourite[] {
    if (isNullish(stored) || isBlank(stored)) return [];
    let raw: unknown;
    try {
        raw = JSON.parse(stored);
    } catch {
        return [];
    }
    let entries: unknown;
    if (Array.isArray(raw)) {
        entries = raw;
    } else if (isRecord(raw) && Array.isArray(raw.favourites)) {
        if (finite(raw.version) && raw.version > TABLE_FAVOURITES_VERSION) return [];
        entries = raw.favourites;
    } else {
        return [];
    }
    const seen = new Set<string>();
    const favourites: TableFavourite[] = [];
    for (const entry of entries as unknown[]) {
        const favourite = readTableFavourite(entry);
        if (isNullish(favourite) || seen.has(favourite.id)) continue;
        seen.add(favourite.id);
        favourites.push(favourite);
        if (favourites.length >= TABLE_FAVOURITES_MAX) break;
    }
    return favourites;
}

/** The JSON to store: the versioned envelope. */
export const serializeTableFavourites = (favourites: readonly TableFavourite[]): string =>
    JSON.stringify({ version: TABLE_FAVOURITES_VERSION, favourites });

// ---------------------------------------------------------------------------
// List edits. Each returns a new list and leaves the input untouched.

export type FavouriteEdit = { ok: true; favourites: TableFavourite[]; favourite: TableFavourite } | { ok: false; error: string };

const nameError = (name: string): string | undefined => (isBlank(name) ? "Give the favourite a name." : undefined);

/** Adds a favourite at the top of the list. */
export function addTableFavourite(
    favourites: readonly TableFavourite[],
    input: { id: string; name: string; setup: FavouriteSetup; nowMs: number }
): FavouriteEdit {
    const name = normalizeFavouriteName(input.name);
    const error = nameError(name);
    if (hasValue(error)) return { ok: false, error };
    if (favourites.length >= TABLE_FAVOURITES_MAX) {
        return { ok: false, error: `You can keep up to ${TABLE_FAVOURITES_MAX} favourites. Delete one to save another.` };
    }
    const favourite: TableFavourite = { id: input.id, name, createdAt: input.nowMs, updatedAt: input.nowMs, setup: input.setup };
    return { ok: true, favourite, favourites: [favourite, ...favourites.filter(f => f.id !== input.id)] };
}

function editFavourite(favourites: readonly TableFavourite[], id: string, change: (favourite: TableFavourite) => TableFavourite): FavouriteEdit {
    const current = favourites.find(f => f.id === id);
    if (isNullish(current)) return { ok: false, error: "That favourite no longer exists." };
    const favourite = change(current);
    return { ok: true, favourite, favourites: favourites.map(f => (f.id === id ? favourite : f)) };
}

/** Renames a favourite. */
export function renameTableFavourite(favourites: readonly TableFavourite[], id: string, newName: string, nowMs: number): FavouriteEdit {
    const name = normalizeFavouriteName(newName);
    const error = nameError(name);
    if (hasValue(error)) return { ok: false, error };
    return editFavourite(favourites, id, f => ({ ...f, name, updatedAt: nowMs }));
}

/** Replaces a favourite's setup (tables already created from it are not affected). */
export function updateTableFavouriteSetup(favourites: readonly TableFavourite[], id: string, setup: FavouriteSetup, nowMs: number): FavouriteEdit {
    return editFavourite(favourites, id, f => ({ ...f, setup, updatedAt: nowMs }));
}

/** Removes a favourite; unknown ids leave the list as it is. */
export const removeTableFavourite = (favourites: readonly TableFavourite[], id: string): TableFavourite[] => favourites.filter(f => f.id !== id);

// ---------------------------------------------------------------------------
// Scheduled setups. A saved start time is only reused while it is still ahead.

/** Whether creating this setup needs a start time. */
export const favouriteNeedsStartTime = (setup: FavouriteSetup): boolean =>
    isMttFavouriteSetup(setup) || setup.gameType === "tournament" || (setup.gameType === "sit-and-go" && setup.scheduled);

/** The setup's saved start time (datetime-local), "" when none. */
export const favouriteStartTime = (setup: FavouriteSetup): string => (isMttFavouriteSetup(setup) ? setup.values.startTime : setup.scheduledStart);

/**
 * Whether the saved start time can be used now:
 *   - "unscheduled": the setup has no start time;
 *   - "ready":       the start is at least `minLeadSeconds` ahead;
 *   - "missing":     a start time is needed and none (or an unreadable one) is saved;
 *   - "expired":     the saved start has passed (or is too soon to accept).
 */
export type FavouriteStartStatus = "unscheduled" | "ready" | "missing" | "expired";

export function favouriteStartStatus(setup: FavouriteSetup, nowMs: number, minLeadSeconds = 0): FavouriteStartStatus {
    if (!favouriteNeedsStartTime(setup)) return "unscheduled";
    const start = favouriteStartTime(setup);
    if (isBlank(start)) return "missing";
    const seconds = localDateTimeToUnixSeconds(start);
    if (!Number.isFinite(seconds)) return "missing";
    return seconds * 1000 >= nowMs + minLeadSeconds * 1000 ? "ready" : "expired";
}

/** The setup with its start time replaced ("" clears it). */
export function withFavouriteStartTime<T extends FavouriteSetup>(setup: T, startTime: string): T {
    if (isMttFavouriteSetup(setup)) return { ...setup, values: { ...setup.values, startTime } };
    return { ...setup, scheduledStart: startTime };
}

/** Why a scheduled favourite can't be created as saved, or undefined when it can. */
export function favouriteStartNotice(status: FavouriteStartStatus): string | undefined {
    if (status === "expired") return "The saved start time has passed. Set a new start time to create it.";
    if (status === "missing") return "No start time is saved. Set one to create it.";
    return undefined;
}
