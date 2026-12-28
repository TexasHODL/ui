import type { MttFavouriteSetup } from "@block52/poker-ui-core/utils/tableFavourites";
import { buildTournamentCreate } from "./tableFavouriteCreate";
import { summarizeFavouriteSetup } from "./tableFavouriteSummary";

const NOW = Date.parse("2029-12-31T00:00:00Z");

const mtt: MttFavouriteSetup = {
    gameType: "multi-table",
    values: {
        buyIn: "2",
        entryFee: "0.20",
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
    blinds: { choice: "ladder", customText: "", ante: { enabled: true, startLevel: 4, percentOfBigBlind: 100 } }
};

const withValues = (values: Partial<MttFavouriteSetup["values"]>): MttFavouriteSetup => ({
    ...mtt,
    values: { ...mtt.values, ...values }
});

describe("MTT favourite buy-in summary", () => {
    it("shows the buy-in the player pays, with the creator fee included", () => {
        expect(summarizeFavouriteSetup(mtt, NOW).buyIn).toBe("$2 (includes $0.20 creator fee) · rebuys");
        expect(summarizeFavouriteSetup(withValues({ allowRebuys: false }), NOW).buyIn).toBe("$2 (includes $0.20 creator fee)");
    });

    it("shows only the buy-in when there is no creator fee", () => {
        expect(summarizeFavouriteSetup(withValues({ entryFee: "0", allowRebuys: false }), NOW).buyIn).toBe("$2");
    });

    it("still sends the buy-in and entry fee as separate values", () => {
        const built = buildTournamentCreate(mtt, NOW);
        expect(built.error).toBeUndefined();
        expect(built.params).toMatchObject({ buyIn: 2_000_000n, entryFee: 200_000n });
    });
});
