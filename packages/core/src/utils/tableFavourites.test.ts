import { BettingLimit, GameVariant } from "@block52/poker-vm-sdk";
import {
    addTableFavourite,
    favouriteNeedsStartTime,
    favouriteStartNotice,
    favouriteStartStatus,
    normalizeFavouriteName,
    parseTableFavourites,
    readFavouriteSetup,
    removeTableFavourite,
    renameTableFavourite,
    serializeTableFavourites,
    TABLE_FAVOURITES_MAX,
    TABLE_FAVOURITES_STORAGE_KEY,
    updateTableFavouriteSetup,
    withFavouriteStartTime,
    type MttFavouriteSetup,
    type TableFavourite,
    type TableFavouriteSetup
} from "./tableFavourites";

const blinds = { choice: "ladder" as const, customText: "", ante: { enabled: true, startLevel: 4, percentOfBigBlind: 100 } };

const sng: TableFavouriteSetup = {
    gameType: "sit-and-go",
    variant: GameVariant.TEXAS_HOLDEM,
    bettingLimit: BettingLimit.NO_LIMIT,
    sitAndGoBuyIn: 1,
    playerCount: 4,
    maxPlayers: 9,
    cashBlindLevelIndex: 5,
    minBuyInBB: 20,
    maxBuyInBB: 100,
    startingStack: 1500,
    blindLevelMinutes: 10,
    sngBlindsIndex: 0,
    scheduled: false,
    scheduledStart: "",
    minPlayers: 2,
    lateRegistrationLevels: 0,
    entryFee: 0,
    rakeEnabled: false,
    rakeThreshold: 0,
    rakePercentage: 5,
    rakeCap: 0.1,
    blinds
};

const mtt: MttFavouriteSetup = {
    gameType: "multi-table",
    values: {
        buyIn: "5",
        entryFee: "0",
        startingStack: "1500",
        seatsPerTable: "9",
        minEntrants: "2",
        maxEntrants: "27",
        startTime: "2030-01-01T20:00",
        actionTimeoutSeconds: "25",
        lateRegistrationLevels: "2",
        allowRebuys: true,
        maxRebuys: "1",
        rebuyUntilLevel: "0"
    },
    blindsIndex: 1,
    levelMinutes: 10,
    blinds
};

const fav = (id: string, setup: TableFavouriteSetup | MttFavouriteSetup = sng, name = `Fav ${id}`): TableFavourite => ({ id, name, createdAt: 1, updatedAt: 1, setup });

describe("tableFavourites storage (ui#279)", () => {
    it("uses a versioned key", () => {
        expect(TABLE_FAVOURITES_STORAGE_KEY).toBe("texashodl.tableFavourites.v1");
    });

    it("round-trips favourites of every kind through the stored JSON", () => {
        const cash: TableFavouriteSetup = { ...sng, gameType: "cash", rakeEnabled: true };
        const list = [fav("a"), fav("b", mtt), fav("c", cash)];
        expect(parseTableFavourites(serializeTableFavourites(list))).toEqual(list);
    });

    it("reads nothing from missing, blank, broken or non-list data", () => {
        expect(parseTableFavourites(null)).toEqual([]);
        expect(parseTableFavourites(undefined)).toEqual([]);
        expect(parseTableFavourites("")).toEqual([]);
        expect(parseTableFavourites("{not json")).toEqual([]);
        expect(parseTableFavourites("42")).toEqual([]);
        expect(parseTableFavourites(JSON.stringify({ version: 1, favourites: "nope" }))).toEqual([]);
    });

    it("ignores data written by a newer version", () => {
        expect(parseTableFavourites(JSON.stringify({ version: 99, favourites: [fav("a")] }))).toEqual([]);
    });

    it("accepts a bare list (unversioned data)", () => {
        expect(parseTableFavourites(JSON.stringify([fav("a")]))).toEqual([fav("a")]);
    });

    it("skips bad entries and repeated ids but keeps the good ones", () => {
        const bad = [
            null,
            "text",
            { ...fav("x"), id: "" },
            { ...fav("y"), name: "   " },
            { ...fav("z"), setup: { ...sng, variant: "chess" } },
            { ...fav("w"), setup: { ...sng, playerCount: 12 } },
            { ...fav("v"), setup: { ...sng, sngBlindsIndex: 99 } },
            { ...fav("u"), setup: { ...sng, blinds: { ...blinds, choice: "mystery" } } },
            { ...fav("t"), setup: { ...mtt, values: { ...mtt.values, buyIn: 5 } } },
            { ...fav("s"), setup: { ...sng, startingStack: "1500" } },
            { ...fav("r"), setup: { ...sng, gameType: "poker" } }
        ];
        const stored = JSON.stringify({ version: 1, favourites: [fav("a"), ...bad, { ...fav("a"), name: "dupe" }, fav("b")] });
        expect(parseTableFavourites(stored).map(f => f.id)).toEqual(["a", "b"]);
    });

    it("drops a betting limit the variant can't be created with", () => {
        expect(readFavouriteSetup({ ...sng, variant: GameVariant.OMAHA, bettingLimit: BettingLimit.FIXED_LIMIT })).toBeUndefined();
        expect(readFavouriteSetup({ ...sng, variant: GameVariant.OMAHA, bettingLimit: BettingLimit.POT_LIMIT })).toBeDefined();
    });

    it("keeps at most the limit", () => {
        const many = Array.from({ length: TABLE_FAVOURITES_MAX + 5 }, (_, i) => fav(`id${i}`));
        expect(parseTableFavourites(JSON.stringify(many))).toHaveLength(TABLE_FAVOURITES_MAX);
    });

    it("drops extra fields it does not know", () => {
        const [read] = parseTableFavourites(JSON.stringify([{ ...fav("a"), extra: 1, setup: { ...sng, tableName: "friday" } }]));
        expect(read).toEqual(fav("a"));
        expect(read.setup).not.toHaveProperty("tableName");
    });
});

describe("tableFavourites list edits", () => {
    it("normalises names", () => {
        expect(normalizeFavouriteName("  Friday   night  ")).toBe("Friday night");
        expect(normalizeFavouriteName("x".repeat(60))).toHaveLength(40);
    });

    it("adds at the top and refuses a blank name", () => {
        const added = addTableFavourite([fav("a")], { id: "b", name: " Mine ", setup: sng, nowMs: 5 });
        expect(added.ok && added.favourites.map(f => f.id)).toEqual(["b", "a"]);
        expect(added.ok && added.favourite).toEqual({ id: "b", name: "Mine", createdAt: 5, updatedAt: 5, setup: sng });
        expect(addTableFavourite([], { id: "c", name: "  ", setup: sng, nowMs: 5 })).toEqual({ ok: false, error: "Give the favourite a name." });
    });

    it("refuses to add past the limit", () => {
        const full = Array.from({ length: TABLE_FAVOURITES_MAX }, (_, i) => fav(`id${i}`));
        expect(addTableFavourite(full, { id: "new", name: "One more", setup: sng, nowMs: 1 }).ok).toBe(false);
    });

    it("renames, updates and removes without touching the input", () => {
        const list = [fav("a"), fav("b")];
        const renamed = renameTableFavourite(list, "b", "New name", 9);
        expect(renamed.ok && renamed.favourites[1]).toEqual({ ...fav("b"), name: "New name", updatedAt: 9 });
        expect(renameTableFavourite(list, "b", " ", 9).ok).toBe(false);
        expect(renameTableFavourite(list, "zz", "x", 9).ok).toBe(false);
        const updated = updateTableFavouriteSetup(list, "a", mtt, 7);
        expect(updated.ok && updated.favourites[0]).toEqual({ ...fav("a"), setup: mtt, updatedAt: 7 });
        expect(removeTableFavourite(list, "a")).toEqual([fav("b")]);
        expect(removeTableFavourite(list, "missing")).toEqual(list);
        expect(list).toEqual([fav("a"), fav("b")]);
    });
});

describe("tableFavourites start times", () => {
    const now = new Date("2026-12-07T20:00").getTime();

    it("knows which setups need a start time", () => {
        expect(favouriteNeedsStartTime(sng)).toBe(false);
        expect(favouriteNeedsStartTime({ ...sng, scheduled: true })).toBe(true);
        expect(favouriteNeedsStartTime({ ...sng, gameType: "tournament" })).toBe(true);
        expect(favouriteNeedsStartTime({ ...sng, gameType: "cash", scheduled: true })).toBe(false);
        expect(favouriteNeedsStartTime(mtt)).toBe(true);
    });

    it("never reuses a start time that has passed", () => {
        const tournament: TableFavouriteSetup = { ...sng, gameType: "tournament" };
        expect(favouriteStartStatus(sng, now)).toBe("unscheduled");
        expect(favouriteStartStatus({ ...tournament, scheduledStart: "2026-12-07T21:00" }, now)).toBe("ready");
        expect(favouriteStartStatus({ ...tournament, scheduledStart: "2026-12-07T19:00" }, now)).toBe("expired");
        expect(favouriteStartStatus({ ...tournament, scheduledStart: "" }, now)).toBe("missing");
        expect(favouriteStartStatus({ ...tournament, scheduledStart: "garbage" }, now)).toBe("missing");
        // A start inside the lead time is treated as passed.
        expect(favouriteStartStatus(withFavouriteStartTime(mtt, "2026-12-07T20:00"), now, 60)).toBe("expired");
        expect(favouriteStartStatus(withFavouriteStartTime(mtt, "2026-12-07T20:05"), now, 60)).toBe("ready");
    });

    it("replaces or clears the start time and explains what to fix", () => {
        expect(withFavouriteStartTime(mtt, "").values.startTime).toBe("");
        expect(withFavouriteStartTime({ ...sng, scheduled: true, scheduledStart: "2026-01-01T10:00" }, "").scheduledStart).toBe("");
        expect(favouriteStartNotice("expired")).toMatch(/passed/);
        expect(favouriteStartNotice("missing")).toMatch(/No start time/);
        expect(favouriteStartNotice("ready")).toBeUndefined();
        expect(favouriteStartNotice("unscheduled")).toBeUndefined();
    });
});
