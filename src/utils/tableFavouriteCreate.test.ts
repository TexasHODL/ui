import { BettingLimit, GameFormat, GameVariant } from "@block52/poker-vm-sdk";
import type { MttFavouriteSetup, TableFavouriteSetup } from "@block52/poker-ui-core/utils/tableFavourites";
import { buildTableCreateOptions, buildTournamentCreate, resolveTableSetup } from "./tableFavouriteCreate";
import { summarizeFavouriteSetup } from "./tableFavouriteSummary";

const blinds = { choice: "ladder" as const, customText: "", ante: { enabled: true, startLevel: 4, percentOfBigBlind: 100 } };
const base: TableFavouriteSetup = {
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
const owner = "b521owner";
const nowSeconds = Math.floor(new Date("2026-12-07T20:00").getTime() / 1000);

describe("buildTableCreateOptions (ui#279)", () => {
    it("builds a sit-and-go the way the create modal does", () => {
        const built = buildTableCreateOptions(base, { rakeOwner: owner, nowSeconds });
        expect(built.ok).toBe(true);
        if (!built.ok) return;
        expect(built.options).toMatchObject({
            format: GameFormat.SIT_AND_GO,
            variant: GameVariant.TEXAS_HOLDEM,
            bettingLimit: BettingLimit.NO_LIMIT,
            minBuyIn: 1,
            maxBuyIn: 1,
            minPlayers: 4,
            maxPlayers: 4,
            smallBlind: 10,
            bigBlind: 20,
            name: undefined,
            sng: { startingStack: 1500, entryFee: 0, blindLevelDuration: 10 }
        });
        expect(built.options.sng?.startTime).toBeUndefined();
        expect(built.options.sng?.blindStructure).toBeDefined();
        expect(built.options.rake).toBeUndefined();
    });

    it("builds a cash game with its BB buy-ins and rake", () => {
        const built = buildTableCreateOptions({ ...base, gameType: "cash", rakeEnabled: true, maxPlayers: 6 }, { rakeOwner: owner, name: "friday", nowSeconds });
        expect(built.ok).toBe(true);
        if (!built.ok) return;
        const { smallBlind, bigBlind } = built.options;
        expect(built.options).toMatchObject({ format: GameFormat.CASH, minPlayers: 2, maxPlayers: 6, name: "friday", rake: { rakeFreeThreshold: 0, rakePercentage: 5, rakeCap: 0.1, owner } });
        expect(bigBlind).toBeGreaterThan(smallBlind);
        expect(built.options.minBuyIn).toBeCloseTo(20 * bigBlind);
        expect(built.options.maxBuyIn).toBeCloseTo(100 * bigBlind);
        expect(built.options.sng).toBeUndefined();
        expect(built.resolved.feeMicro).not.toBeNull();
    });

    it("sends the start time and late registration for a tournament", () => {
        const start = "2026-12-07T21:00";
        const built = buildTableCreateOptions({ ...base, gameType: "tournament", scheduledStart: start, minPlayers: 3, lateRegistrationLevels: 2 }, { rakeOwner: owner, nowSeconds });
        expect(built.ok).toBe(true);
        if (!built.ok) return;
        expect(built.options.format).toBe(GameFormat.TOURNAMENT);
        expect(built.options.minPlayers).toBe(3);
        expect(built.options.sng?.startTime).toBe(Math.floor(new Date(start).getTime() / 1000));
        expect(built.options.sng?.lateRegistrationLevels).toBe(2);
    });

    it("refuses a start time that has passed or is missing", () => {
        const past = buildTableCreateOptions({ ...base, gameType: "tournament", scheduledStart: "2026-12-07T19:00" }, { rakeOwner: owner, nowSeconds });
        expect(past).toMatchObject({ ok: false, error: "Pick a start time in the future for a scheduled tournament." });
        const scheduledSng = buildTableCreateOptions({ ...base, scheduled: true, scheduledStart: "" }, { rakeOwner: owner, nowSeconds });
        expect(scheduledSng.ok).toBe(false);
    });

    it("refuses a custom blind structure that does not parse", () => {
        const built = buildTableCreateOptions({ ...base, blinds: { ...blinds, choice: "custom", customText: "not a structure" } }, { rakeOwner: owner, nowSeconds });
        expect(built.ok).toBe(false);
        if (built.ok) return;
        expect(built.error).toMatch(/^Blind structure: /);
    });

    it("refuses a bad starting stack", () => {
        expect(buildTableCreateOptions({ ...base, startingStack: 0 }, { rakeOwner: owner, nowSeconds }).ok).toBe(false);
    });

    it("prices the creation fee like the modal (10 big blinds at the buy-in's chip price)", () => {
        // 10 × 20 chips × $1 / 1500 chips = $0.1333… → 133333 micro-USDC
        expect(resolveTableSetup(base).feeMicro).toBe(133333n);
    });
});

describe("buildTournamentCreate (ui#279)", () => {
    const mtt: MttFavouriteSetup = {
        gameType: "multi-table",
        values: {
            buyIn: "5",
            entryFee: "0",
            startingStack: "1500",
            seatsPerTable: "9",
            minEntrants: "2",
            maxEntrants: "27",
            startTime: "2026-12-07T21:00",
            actionTimeoutSeconds: "25",
            lateRegistrationLevels: "2",
            allowRebuys: true,
            maxRebuys: "2",
            rebuyUntilLevel: "0"
        },
        blindsIndex: 1,
        levelMinutes: 10,
        blinds
    };
    const nowMs = nowSeconds * 1000;

    it("validates with the tournament form's rules and returns the params", () => {
        const built = buildTournamentCreate(mtt, nowMs);
        expect(built.error).toBeUndefined();
        expect(built.params).toMatchObject({ seatsPerTable: 9, minEntrants: 2, maxEntrants: 27, lateRegistrationLevels: 2, reentries: 2 });
        expect(built.params?.startTime).toBe(Math.floor(new Date("2026-12-07T21:00").getTime() / 1000));
        expect(built.feeMicro).not.toBeNull();
    });

    it("gives no params and says why when the start has passed", () => {
        const built = buildTournamentCreate({ ...mtt, values: { ...mtt.values, startTime: "2026-12-07T19:00" } }, nowMs);
        expect(built.params).toBeUndefined();
        expect(built.error).toBeDefined();
        expect(built.errors.startTime).toBeDefined();
    });
});

describe("summarizeFavouriteSetup (ui#279)", () => {
    const nowMs = nowSeconds * 1000;

    it("lists a sit-and-go's key settings", () => {
        const summary = summarizeFavouriteSetup(base, nowMs);
        expect(summary).toMatchObject({ type: "Sit & Go", game: "Texas Hold'em", seats: "4 seats", buyIn: "$1.00", startingStack: "1500 chips", feeMicro: 133333n });
        expect(summary.blinds).toMatch(/^10\/20 · Ladder · 10 min levels$/);
        expect(summary.start).toBeUndefined();
    });

    it("lists a cash game's blinds and buy-in range in dollars", () => {
        const summary = summarizeFavouriteSetup({ ...base, gameType: "cash", variant: GameVariant.OMAHA, bettingLimit: BettingLimit.POT_LIMIT }, nowMs);
        expect(summary.type).toBe("Cash Game");
        expect(summary.game).toBe("Pot-Limit Omaha");
        expect(summary.buyIn).toMatch(/^\$[\d.]+ – \$[\d.]+$/);
        expect(summary.startingStack).toBeUndefined();
    });

    it("shows a scheduled setup's start, or Not set", () => {
        expect(summarizeFavouriteSetup({ ...base, scheduled: true, scheduledStart: "" }, nowMs).start).toBe("Not set");
        expect(summarizeFavouriteSetup({ ...base, gameType: "tournament", scheduledStart: "2026-12-07T21:00" }, nowMs).start).not.toBe("Not set");
    });
});
