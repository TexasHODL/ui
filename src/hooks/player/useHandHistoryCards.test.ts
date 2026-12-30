import { act, renderHook, waitFor } from "@testing-library/react";
import { PlayerStatus, TexasHoldemStateDTO } from "@block52/poker-vm-sdk";
import type { NetworkEndpoints } from "../../context/NetworkContext";
import type { PlayerHand } from "@block52/poker-ui-core/types/players";
import { encodeStringField1 } from "../../utils/abciQuery";
import { useHandHistoryCards } from "./useHandHistoryCards";
import { useCometRpcApiFactory } from "../../context/CosmosApiContext";

jest.mock("../../context/CosmosApiContext", () => ({ useCometRpcApiFactory: jest.fn() }));

const network: NetworkEndpoints = {
    name: "Localhost",
    rpc: "http://rpc.test",
    rest: "http://rest.test",
    grpc: "http://grpc.test",
    ws: "ws://rpc.test/ws"
};

const hand: PlayerHand = {
    game_id: "0xabc",
    hand_number: 15,
    seat: 1,
    status: "showing",
    won_amount: 0,
    block_height: 80,
    community_cards: ["AH", "KD", "7C", "2S", "9H"],
    winner_count: 1
};

const state = {
    handNumber: 15,
    communityCards: ["AH", "KD", "7C", "2S", "9H"],
    winners: [{ address: "hero", amount: "500" }],
    previousActions: [{ playerId: "hero", seat: 1, action: "show" }],
    players: [
        { seat: 1, address: "hero", status: PlayerStatus.SHOWING, holeCards: ["QH", "QD"] },
        { seat: 2, address: "villain", status: PlayerStatus.SHOWING, holeCards: ["AS", "AD"] },
        { seat: 3, address: "mucked", status: PlayerStatus.MUCKED, holeCards: ["QS", "QC"] }
    ]
} as unknown as TexasHoldemStateDTO;

function abci(json: string) {
    const hex = encodeStringField1(json).slice(2);
    return { result: { response: { code: 0, value: Buffer.from(hex, "hex").toString("base64") } } };
}

describe("useHandHistoryCards", () => {
    it("loads showdown cards from the public end state and hides mucked cards", async () => {
        const abciQuery = jest.fn(async (_path: string, _data: string, height: number) => {
            if (height === 80) return abci(JSON.stringify({ handNumber: 16 }));
            return abci(JSON.stringify(state));
        });
        (useCometRpcApiFactory as jest.Mock).mockReturnValue(() => ({ abciQuery }));

        const { result } = renderHook(() => useHandHistoryCards([hand], "hero", new Map(), [network]));
        act(() => result.current.request("0xabc#15"));
        await waitFor(() => expect(result.current.cards.get("0xabc#15")?.seats).toBeDefined());
        const shown = result.current.cards.get("0xabc#15");
        expect(shown?.board).toEqual(["AH", "KD", "7C", "2S", "9H"]);
        expect(shown?.seats.map(seat => [seat.yours ? "you" : seat.seat, seat.cards])).toEqual([
            ["you", ["QH", "QD"]],
            [2, ["AS", "AD"]]
        ]);
        expect(abciQuery).toHaveBeenCalledTimes(2);
    });

    it("does not ask the chain for a row until the row asks for it", async () => {
        const abciQuery = jest.fn(async () => abci(JSON.stringify(state)));
        (useCometRpcApiFactory as jest.Mock).mockReturnValue(() => ({ abciQuery }));
        const { result } = renderHook(() => useHandHistoryCards([hand], "hero", new Map(), [network]));
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(abciQuery).not.toHaveBeenCalled();
        act(() => result.current.request("0xabc#15"));
        await waitFor(() => expect(result.current.cards.get("0xabc#15")?.seats).toBeDefined());
    });

    it("works out a showdown win the indexer recorded with no winnings", async () => {
        // Table 0x7e98…c96-t1 hand 2: the end frame is the showdown, winners empty,
        // and the next hand (started in the same block) shows the paid stack.
        const end = {
            handNumber: 2,
            round: "showdown",
            communityCards: ["QD", "8C", "2S", "6C", "JS"],
            winners: [],
            previousActions: [
                { playerId: "hero", seat: 4, action: "post-big-blind", amount: "20" },
                { playerId: "hero", seat: 4, action: "raise", amount: "60" },
                { playerId: "villain", seat: 3, action: "call", amount: "120" }
            ],
            players: [
                { seat: 3, address: "villain", status: PlayerStatus.ACTIVE, stack: "5060", sumOfBets: "10", holeCards: ["X", "X"] },
                { seat: 4, address: "hero", status: PlayerStatus.SHOWING, stack: "4380", sumOfBets: "20", holeCards: ["JC", "JD"] }
            ]
        };
        const next = {
            handNumber: 3,
            round: "preflop",
            winners: [],
            players: [{ seat: 4, address: "hero", status: PlayerStatus.ACTIVE, stack: "6120", sumOfBets: "20", holeCards: ["X", "X"] }]
        };
        const abciQuery = jest.fn(async (_path: string, _data: string, height: number) =>
            abci(JSON.stringify(height === 1767313 ? next : end))
        );
        (useCometRpcApiFactory as jest.Mock).mockReturnValue(() => ({ abciQuery }));
        const row: PlayerHand = { ...hand, game_id: "0x7e98", hand_number: 2, seat: 4, block_height: 1767313 };
        const { result } = renderHook(() => useHandHistoryCards([row], "hero", new Map(), [network]));
        act(() => result.current.request("0x7e98#2"));
        await waitFor(() => expect(result.current.cards.get("0x7e98#2")).toBeDefined());
        expect(result.current.cards.get("0x7e98#2")?.wonAmount).toBe(1760);
        expect(result.current.cards.get("0x7e98#2")?.seats.map(seat => [seat.yours, seat.cards])).toEqual([[true, ["JC", "JD"]]]);
    });

    it("uses a recovered snapshot without asking the chain again", async () => {
        const abciQuery = jest.fn();
        (useCometRpcApiFactory as jest.Mock).mockReturnValue(() => ({ abciQuery }));
        const seeded = new Map([["0xabc#15", state]]);
        const { result } = renderHook(() => useHandHistoryCards([hand], "hero", seeded, [network]));
        await waitFor(() => expect(result.current.cards.get("0xabc#15")?.seats[0].yours).toBe(true));
        expect(abciQuery).not.toHaveBeenCalled();
    });
});
