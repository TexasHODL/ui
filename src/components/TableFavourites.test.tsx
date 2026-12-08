import { fireEvent, render, screen } from "@testing-library/react";
import { BettingLimit, GameVariant } from "@block52/poker-vm-sdk";
import type { TableFavourite, TableFavouriteSetup } from "@block52/poker-ui-core/utils/tableFavourites";
import { TableFavourites } from "./TableFavourites";

const setup: TableFavouriteSetup = {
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
    blinds: { choice: "ladder", customText: "", ante: { enabled: true, startLevel: 4, percentOfBigBlind: 100 } }
};
const favourite: TableFavourite = { id: "a", name: "Quick SNG", createdAt: 1, updatedAt: 1, setup };
const expired: TableFavourite = { id: "b", name: "Old tourney", createdAt: 1, updatedAt: 1, setup: { ...setup, gameType: "tournament", scheduledStart: "2020-01-01T10:00" } };

const renderList = (overrides: Partial<React.ComponentProps<typeof TableFavourites>> = {}) => {
    const props: React.ComponentProps<typeof TableFavourites> = {
        favourites: [favourite, expired],
        pendingId: null,
        busy: false,
        errors: {},
        balanceUsdc: 10,
        onCreate: jest.fn(),
        onSetStartTime: jest.fn(),
        onEdit: jest.fn(),
        onRename: jest.fn(() => undefined),
        onDelete: jest.fn(),
        onBack: jest.fn(),
        ...overrides
    };
    render(<TableFavourites {...props} />);
    return props;
};

describe("TableFavourites (ui#279)", () => {
    it("explains how to save one when there are none", () => {
        renderList({ favourites: [] });
        expect(screen.getByText(/No favourites yet/)).toBeInTheDocument();
    });

    it("shows each favourite's key settings and fee, and creates in one click", () => {
        const props = renderList();
        expect(screen.getByText("Quick SNG")).toBeInTheDocument();
        expect(screen.getByText("4 seats")).toBeInTheDocument();
        expect(screen.getAllByText("1500 chips")).toHaveLength(2);
        fireEvent.click(screen.getByRole("button", { name: "Create table" }));
        expect(props.onCreate).toHaveBeenCalledWith(favourite);
    });

    it("asks for a new start time instead of reusing one that has passed", () => {
        const props = renderList();
        expect(screen.getByText(/saved start time has passed/)).toBeInTheDocument();
        fireEvent.click(screen.getByRole("button", { name: "Set start time" }));
        expect(props.onSetStartTime).toHaveBeenCalledWith(expired);
    });

    it("disables Create while a creation is pending and shows the error on the card", () => {
        renderList({ busy: true, pendingId: "a", errors: { a: "Chain said no" } });
        expect(screen.getByRole("button", { name: "Creating…" })).toBeDisabled();
        expect(screen.getByRole("alert")).toHaveTextContent("Chain said no");
    });

    it("has a way back to the create form", () => {
        const props = renderList();
        fireEvent.click(screen.getByRole("button", { name: "← Back to create table" }));
        expect(props.onBack).toHaveBeenCalledTimes(1);
    });

    it("disables Create when the balance can't cover the fee", () => {
        renderList({ favourites: [favourite], balanceUsdc: 0 });
        expect(screen.getByRole("button", { name: "Create table" })).toBeDisabled();
        expect(screen.getByText(/You need \$/)).toBeInTheDocument();
    });

    it("renames and deletes after a confirm", () => {
        const props = renderList({ favourites: [favourite] });
        fireEvent.click(screen.getByRole("button", { name: "Rename" }));
        fireEvent.change(screen.getByLabelText("Favourite name"), { target: { value: "Renamed" } });
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
        expect(props.onRename).toHaveBeenCalledWith("a", "Renamed");
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
        expect(props.onDelete).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole("button", { name: "Delete" }));
        expect(props.onDelete).toHaveBeenCalledWith("a");
    });
});
