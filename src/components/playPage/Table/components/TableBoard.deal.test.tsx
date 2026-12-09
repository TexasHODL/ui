import { render } from "@testing-library/react";
import { TableBoard } from "./TableBoard";
import type { PotDisplayValues } from "@block52/poker-ui-core/utils/potDisplayUtils";
import type { CardBackStyle } from "../../../../utils/cardImages";

let mockDealt: boolean[] = [true, true, true, false, false];
jest.mock("../../../../hooks/game/useGameEvents", () => ({ useGameEvents: () => [] }));
jest.mock("../../../../hooks/animations/useCardAnimations", () => ({
    useCardAnimations: () => ({ revealedSlots: [true, true, true, true, false], dealtSlots: mockDealt })
}));
jest.mock("../../../../utils/cardImages", () => ({ getCardImageUrl: (card: string) => `/cards/${card}.svg`, getCardBackUrl: () => "/back.svg" }));
jest.mock("./TotalPotDisplay", () => ({ TotalPotDisplay: () => <div>Total pot</div> }));
jest.mock("./MainPotDisplay", () => ({ MainPotDisplay: () => <div>Main pot</div> }));
jest.mock("../../../../context/GameSettingsContext", () => ({ useGameSettings: () => ({ potAsChips: false, showMainPot: false }) }));

const props = {
    clubLogo: "/logo.png",
    potDisplayValues: { showTotalPot: true, showMainPot: false, totalPot: "10", mainPot: "10", totalPotRaw: 10n, mainPotRaw: 10n, pots: [], isPreflop: false, showSidePots: false, isTournamentStyle: false } as PotDisplayValues,
    communityCards: ["QD", "8S", "TH", "2C"],
    isSitAndGoWaitingForPlayers: false,
    cardBackStyle: "classic" as CardBackStyle
};

describe("TableBoard dealer deal", () => {
    it("deals live cards as a flop pile and a single drop, on any appearance", () => {
        mockDealt = [true, true, true, true, false];
        for (const tableTheme of ["modern", "vice-nights"] as const) {
            const { container, unmount } = render(<TableBoard {...props} tableTheme={tableTheme} />);
            const dealt = container.querySelectorAll(".community-card-row .card.board-deal");
            expect(dealt).toHaveLength(4);
            expect([...dealt].map(el => el.getAttribute("data-deal-kind"))).toEqual(["flop", "flop", "flop", "single"]);
            expect([...dealt].map(el => (el as HTMLElement).style.getPropertyValue("--deal-slot"))).toEqual(["0", "1", "2", "0"]);
            // flips left to right: first flop card, then second, then third
            const flipAt = [...dealt].map(el => parseInt((el as HTMLElement).style.getPropertyValue("--deal-flip-at"), 10));
            expect(flipAt[0]).toBeLessThan(flipAt[1]);
            expect(flipAt[1]).toBeLessThan(flipAt[2]);
            unmount();
        }
    });
    it("shows only the cards a deal put down with the deal, and the rest in place", () => {
        mockDealt = [false, false, false, true, false];
        const { container } = render(<TableBoard {...props} />);
        expect(container.querySelectorAll(".community-card-row .card.board-deal")).toHaveLength(1);
        expect(container.querySelectorAll(".community-card-row > .card")).toHaveLength(4);
    });
});
