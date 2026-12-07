import { act, createRef, type RefObject } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { TournamentCreateFields, type TournamentCreateFieldsHandle } from "./TournamentCreateFields";
import type { CreateTournamentParams } from "../../utils/tournamentTx";

const submit = (ref: RefObject<TournamentCreateFieldsHandle | null>): CreateTournamentParams | undefined => {
    const box: { params?: CreateTournamentParams } = {};
    act(() => {
        box.params = ref.current?.submit();
    });
    return box.params;
};

const control = "w-full";
const label = "block";

test("default multi-table fields submit a create payload", () => {
    const ref = createRef<TournamentCreateFieldsHandle>();
    render(<TournamentCreateFields ref={ref} controlClassName={control} labelClassName={label} layout="stack" />);
    const params = submit(ref);
    expect(params?.buyIn).toBe(5_000_000n);
    expect(params?.entryFee).toBe(0n);
    expect(params?.seatsPerTable).toBe(9);
    expect(params?.minEntrants).toBe(2);
    expect(params?.maxEntrants).toBe(27);
    expect(params?.actionTimeoutSeconds).toBe(25);
    expect(params?.blindStructure).toBeDefined();
    // The chain is charged the exact micro fee (1,666,666). The label ceilings to the next cent.
    expect(screen.getByTestId("tournament-create-fee")).toHaveTextContent("Table Creation Fee (10 big blinds)");
    expect(screen.getByTestId("tournament-create-fee")).toHaveTextContent("$1.67");
});

test("an empty buy-in is shown on the field and does not submit", () => {
    const ref = createRef<TournamentCreateFieldsHandle>();
    render(<TournamentCreateFields ref={ref} controlClassName={control} labelClassName={label} layout="grid" />);
    fireEvent.change(screen.getByTestId("tournament-buyin-input"), { target: { value: "" } });
    expect(submit(ref)).toBeUndefined();
    expect(screen.getByTestId("buyIn-error")).toHaveTextContent("Buy-in");
});

test("the scheduled-start card shows the late-registration select defaulted to off, like the Tournament form", () => {
    const ref = createRef<TournamentCreateFieldsHandle>();
    render(<TournamentCreateFields ref={ref} controlClassName={control} labelClassName={label} layout="stack" />);
    const select = screen.getByTestId("late-registration") as HTMLSelectElement;
    expect(select).toHaveValue("0");
    expect(screen.getByTestId("tournament-start")).toBeInTheDocument();
    // Default is off (0); the SDK refuses 0, so params leaves it out.
    expect(submit(ref)).not.toHaveProperty("lateRegistrationLevels");
    fireEvent.change(select, { target: { value: "6" } });
    expect(select).toHaveValue("6");
    // A value above 0 must reach the SDK params, or the tournament is created with late registration off.
    const params = submit(ref);
    expect(params).toBeDefined();
    expect(params?.lateRegistrationLevels).toBe(6);
});

test("a host form can own seats-per-table in the Max Players slot", () => {
    const ref = createRef<TournamentCreateFieldsHandle>();
    const onSeats = jest.fn();
    render(
        <TournamentCreateFields
            ref={ref}
            controlClassName={control}
            labelClassName={label}
            layout="stack"
            hideSeatsField
            seatsPerTable="6"
            onSeatsPerTableChange={onSeats}
        />
    );
    expect(screen.queryByLabelText("Seats per table")).not.toBeInTheDocument();
    const params = submit(ref);
    expect(params?.seatsPerTable).toBe(6);
});

test("rebuys are off by default and send nothing; turning them on shows the cap and window and sends both", () => {
    const ref = createRef<TournamentCreateFieldsHandle>();
    render(<TournamentCreateFields ref={ref} controlClassName={control} labelClassName={label} layout="stack" />);
    const allow = screen.getByTestId("tournament-allow-rebuys") as HTMLInputElement;
    expect(allow.checked).toBe(false);
    expect(screen.queryByTestId("tournament-max-rebuys")).not.toBeInTheDocument();
    const off = submit(ref);
    expect(off).toBeDefined();
    expect(off).not.toHaveProperty("reentries");
    expect(off).not.toHaveProperty("rebuyUntilLevel");

    fireEvent.click(allow);
    const until = screen.getByTestId("tournament-rebuy-until") as HTMLSelectElement;
    expect(until).toHaveValue("0");
    expect(Array.from(until.options).map(option => [option.value, option.textContent])).toEqual([
        ["0", "Same as late registration"],
        ["1", "Until the end of level 1"],
        ["2", "Until the end of level 2"],
        ["3", "Until the end of level 3"],
        ["4", "Until the end of level 4"],
        ["6", "Until the end of level 6"]
    ]);
    // Default window of 0 follows late registration: the cap is sent, the window is left out.
    fireEvent.change(screen.getByTestId("tournament-max-rebuys"), { target: { value: "2" } });
    const follow = submit(ref);
    expect(follow?.reentries).toBe(2);
    expect(follow).not.toHaveProperty("rebuyUntilLevel");

    fireEvent.change(until, { target: { value: "3" } });
    const on = submit(ref);
    expect(on?.reentries).toBe(2);
    expect(on?.rebuyUntilLevel).toBe(3);
});

test("a rebuy cap of 0 is refused on the field and does not submit", () => {
    const ref = createRef<TournamentCreateFieldsHandle>();
    render(<TournamentCreateFields ref={ref} controlClassName={control} labelClassName={label} layout="stack" />);
    fireEvent.click(screen.getByTestId("tournament-allow-rebuys"));
    fireEvent.change(screen.getByTestId("tournament-max-rebuys"), { target: { value: "0" } });
    expect(submit(ref)).toBeUndefined();
    expect(screen.getByTestId("maxRebuys-error")).toHaveTextContent("at least 1");
});
