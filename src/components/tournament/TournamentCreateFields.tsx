import React, { forwardRef, useImperativeHandle, useMemo, useState } from "react";
import { AnteControls, BlindPreviewTable, BlindStructureSelect, CustomBlindStructureInput } from "../BlindStructureFields";
import { useBlindStructureForm } from "../../hooks/useBlindStructureForm";
import { ScheduledStartCard } from "../common/ScheduledStartCard";
import { DEFAULT_SNG_BLIND_LEVEL_MINUTES, SNG_BLINDS } from "@block52/poker-ui-core/constants/blindLevels";
import { parseUsdcToMicro } from "@block52/poker-ui-core/constants/currency";
import { choiceUsesFormBlinds, openingBlindsOf, previewBlindLevels } from "@block52/poker-ui-core/utils/blindStructureChoice";
import { LATE_REGISTRATION_LEVEL_OPTIONS, lateRegistrationOptionLabel } from "@block52/poker-ui-core/utils/scheduledSng";
import {
    DEFAULT_TOURNAMENT_FORM_VALUES,
    MTT_SEATS_PER_TABLE_OPTIONS,
    defaultStartTimeLocal,
    tournamentBlindStructure,
    tournamentCreationFeeMicro,
    validateTournamentForm,
    type TournamentFormField,
    type TournamentFormValues
} from "../../utils/tournamentCreate";
import { CREATION_FEE_BIG_BLINDS } from "../../utils/tableCreationFee";
import { hasElements, hasValue, isBlank, isNullish } from "@block52/ui-sdk/helpers";
import { formatMicroUsd } from "@block52/poker-ui-core/utils/moneyDisplay";
import type { CreateTournamentParams } from "../../utils/tournamentTx";
import type { MttFavouriteSetup } from "@block52/poker-ui-core/utils/tableFavourites";

const PREVIEW_LEVELS = 8;

/** Same starting-stack presets as the Sit & Go / Tournament create form. */
const STACK_PRESETS = [
    { value: 1000, label: "Turbo (1000)" },
    { value: 1500, label: "Standard (1500)" },
    { value: 3000, label: "Deep Stack (3000)" }
] as const;

/** The create form's label for a rebuy-until-level choice. 0 follows late registration. */
const rebuyUntilOptionLabel = (level: number): string =>
    level === 0 ? "Same as late registration" : `Until the end of level ${level}`;

/** Sit & Go duration presets, plus the longer 20 and 30 minute multi-table options. */
const DURATION_PRESETS = [
    { value: 3, label: "Hyper (3 min)" },
    { value: 5, label: "Turbo (5 min)" },
    { value: 10, label: "Standard (10 min)" },
    { value: 15, label: "Deep (15 min)" },
    { value: 20, label: "20 min" },
    { value: 30, label: "30 min" }
] as const;

export interface TournamentCreateFieldsHandle {
    /** Validates the fields. Returns the create params, or undefined after showing the errors. */
    submit: () => CreateTournamentParams | undefined;
    /** The fields as they are now, for a Table Favourite (ui#279). Nothing is validated or sent. */
    snapshot: () => MttFavouriteSetup;
}

interface TournamentCreateFieldsProps {
    /** The host form's input class, so these fields match the cash and sit-and-go inputs. */
    controlClassName: string;
    labelClassName: string;
    /** Two columns on the wide tables form; one column in the create dialog. */
    layout: "grid" | "stack";
    /**
     * When the host form shows seats in the Max Players slot, hide the field
     * here and keep this value as the submitted seats-per-table.
     */
    seatsPerTable?: string;
    onSeatsPerTableChange?: (value: string) => void;
    hideSeatsField?: boolean;
    /** Open with a saved Table Favourite's fields (ui#279) instead of the defaults. */
    initial?: MttFavouriteSetup;
}

const Field: React.FC<{ labelClassName: string; label: string; hint?: string; error?: string; children: React.ReactNode; testId: string; className?: string }> = ({
    labelClassName,
    label,
    hint,
    error,
    children,
    testId,
    className
}) => (
    <div className={className}>
        <label className={labelClassName}>{label}</label>
        {children}
        {hint && !error && <p className="text-xs text-gray-400 mt-1">{hint}</p>}
        {error && (
            <p className="text-xs text-red-400 mt-1" data-testid={`${testId}-error`}>
                {error}
            </p>
        )}
    </div>
);

/**
 * The multi-table tournament fields inside a create-table form. Layout and
 * controls follow the Sit & Go / Tournament create modal (scheduled-start
 * card, late-registration select, preset rows). Validation stays in
 * utils/tournamentCreate; submitting goes through the tournament tx hook.
 */
export const TournamentCreateFields = forwardRef<TournamentCreateFieldsHandle, TournamentCreateFieldsProps>(function TournamentCreateFields(
    { controlClassName, labelClassName, layout, seatsPerTable, onSeatsPerTableChange, hideSeatsField = false, initial },
    ref
) {
    const [values, setValues] = useState<TournamentFormValues>(() => ({
        ...DEFAULT_TOURNAMENT_FORM_VALUES,
        startTime: defaultStartTimeLocal(Date.now()),
        ...initial?.values,
        ...(hasValue(seatsPerTable) ? { seatsPerTable } : {})
    }));
    const [blindsIndex, setBlindsIndex] = useState(initial?.blindsIndex ?? 1);
    const [levelMinutes, setLevelMinutes] = useState(initial?.levelMinutes ?? DEFAULT_SNG_BLIND_LEVEL_MINUTES);
    const [submitted, setSubmitted] = useState(false);
    const blindForm = useBlindStructureForm({ ...SNG_BLINDS[blindsIndex], durationMinutes: levelMinutes }, initial?.blinds);
    const choice = blindForm.choice;
    const plan = blindForm.plan;

    const formValues: TournamentFormValues = hasValue(seatsPerTable) ? { ...values, seatsPerTable } : values;
    const blindStructure = tournamentBlindStructure(plan);
    const previewRows = useMemo(() => (plan.preview ? previewBlindLevels(plan.preview, PREVIEW_LEVELS) : []), [plan.preview]);
    const result = validateTournamentForm({ values: formValues, blindStructure, blindError: plan.error, nowMs: Date.now() });

    const creationFee = useMemo(() => {
        if (isNullish(plan.preview)) return null;
        try {
            return tournamentCreationFeeMicro(
                parseUsdcToMicro(values.buyIn),
                BigInt(isBlank(values.startingStack) ? "0" : values.startingStack),
                BigInt(openingBlindsOf(plan.preview).bigBlind)
            );
        } catch {
            return null;
        }
    }, [plan.preview, values.buyIn, values.startingStack]);

    useImperativeHandle(ref, () => ({
        submit: () => {
            setSubmitted(true);
            return result.params;
        },
        snapshot: () => ({ gameType: "multi-table", values: formValues, blindsIndex, levelMinutes, blinds: blindForm.saved })
    }), [result.params, formValues, blindsIndex, levelMinutes, blindForm.saved]);

    const set = (field: keyof TournamentFormValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
        const value = e.target.value;
        if (field === "seatsPerTable") onSeatsPerTableChange?.(value);
        setValues(current => ({ ...current, [field]: value }));
    };
    const setStack = (stack: number | string) => setValues(current => ({ ...current, startingStack: String(stack) }));
    const err = (field: TournamentFormField): string | undefined => (submitted ? result.errors[field] : undefined);
    const lateRegLevels = Number(values.lateRegistrationLevels);
    const innerLabel = "block text-gray-300 text-xs mb-1";
    const stackValue = Number(values.startingStack);

    return (
        <div className={layout === "stack" ? "creation-span space-y-4" : "mb-4 space-y-4"} data-testid="mtt-create-fields">
            <ScheduledStartCard locked checked onChange={() => undefined} testId="tournament-start">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Field labelClassName={innerLabel} label="Starts at" error={err("startTime")} testId="startTime">
                        <input
                            data-testid="tournament-start-input"
                            type="datetime-local"
                            aria-label="Scheduled start time"
                            className={controlClassName}
                            value={values.startTime}
                            onChange={set("startTime")}
                        />
                    </Field>
                    <Field
                        labelClassName={innerLabel}
                        label="Minimum players"
                        error={err("minEntrants")}
                        testId="minEntrants"
                        hint="Cancelled with refunds if fewer have registered at the start."
                    >
                        <input
                            className={controlClassName}
                            inputMode="numeric"
                            aria-label="Minimum players"
                            value={values.minEntrants}
                            onChange={set("minEntrants")}
                        />
                    </Field>
                    <Field
                        labelClassName={innerLabel}
                        label="Maximum entrants"
                        error={err("maxEntrants")}
                        testId="maxEntrants"
                        hint="Registration closes at this many. Up to 180."
                    >
                        <input
                            className={controlClassName}
                            inputMode="numeric"
                            aria-label="Maximum entrants"
                            value={values.maxEntrants}
                            onChange={set("maxEntrants")}
                        />
                    </Field>
                    <Field
                        labelClassName={innerLabel}
                        label="Action timeout (seconds)"
                        error={err("actionTimeoutSeconds")}
                        testId="actionTimeoutSeconds"
                        hint="Every table's action clock."
                    >
                        <input
                            className={controlClassName}
                            inputMode="numeric"
                            aria-label="Action timeout"
                            value={values.actionTimeoutSeconds}
                            onChange={set("actionTimeoutSeconds")}
                        />
                    </Field>
                    <Field
                        className="sm:col-span-2"
                        labelClassName={innerLabel}
                        label="Late registration"
                        error={err("lateRegistrationLevels")}
                        testId="lateRegistrationLevels"
                    >
                        <select
                            data-testid="late-registration"
                            aria-label="Late registration"
                            className={controlClassName}
                            value={values.lateRegistrationLevels}
                            onChange={set("lateRegistrationLevels")}
                        >
                            {LATE_REGISTRATION_LEVEL_OPTIONS.map(n => (
                                <option key={n} value={n}>
                                    {lateRegistrationOptionLabel(n)}
                                </option>
                            ))}
                        </select>
                    </Field>
                    <div className="sm:col-span-2">
                        <label className={innerLabel}>Rebuys</label>
                        <label className="flex items-center gap-2 text-white text-sm cursor-pointer select-none">
                            <input
                                data-testid="tournament-allow-rebuys"
                                type="checkbox"
                                checked={values.allowRebuys}
                                onChange={e => setValues(current => ({ ...current, allowRebuys: e.target.checked }))}
                            />
                            Allow rebuys
                        </label>
                        <p className="text-xs text-gray-400 mt-1">Let a busted player buy back in, up to the cap and the rebuy window below.</p>
                    </div>
                    {values.allowRebuys && (
                        <>
                            <Field
                                labelClassName={innerLabel}
                                label="Max rebuys per player"
                                error={err("maxRebuys")}
                                testId="maxRebuys"
                                hint="How many times each player may buy back in. At least 1."
                            >
                                <input
                                    data-testid="tournament-max-rebuys"
                                    className={controlClassName}
                                    inputMode="numeric"
                                    aria-label="Max rebuys per player"
                                    value={values.maxRebuys}
                                    onChange={set("maxRebuys")}
                                />
                            </Field>
                            <Field
                                labelClassName={innerLabel}
                                label="Rebuys until (blind level)"
                                error={err("rebuyUntilLevel")}
                                testId="rebuyUntilLevel"
                            >
                                <select
                                    data-testid="tournament-rebuy-until"
                                    aria-label="Rebuys until (blind level)"
                                    className={controlClassName}
                                    value={values.rebuyUntilLevel}
                                    onChange={set("rebuyUntilLevel")}
                                >
                                    {LATE_REGISTRATION_LEVEL_OPTIONS.map(n => (
                                        <option key={n} value={n}>
                                            {rebuyUntilOptionLabel(n)}
                                        </option>
                                    ))}
                                </select>
                            </Field>
                        </>
                    )}
                    <p className="sm:col-span-2 text-gray-400 text-xs">
                        Starts at the start time with at least the minimum. Cancelled with refunds if fewer have registered at the start.
                        {lateRegLevels > 0 && " Late entrants take an empty seat with a full starting stack until the window closes or someone finishes in the money."}
                    </p>
                </div>
            </ScheduledStartCard>

            <div className={layout === "grid" ? "creation-tournament-fields" : "space-y-4"}>
                {layout === "stack" ? (
                <div className="creation-field-pairs">
                    <Field labelClassName={labelClassName} label="Tournament Buy-In ($)" error={err("buyIn")} testId="buyIn" hint="All players pay the same buy in">
                        <input data-testid="tournament-buyin-input" className={controlClassName} inputMode="decimal" value={values.buyIn} onChange={set("buyIn")} />
                    </Field>
                    <Field
                        labelClassName={labelClassName}
                        label="Entry Fee ($)"
                        error={err("entryFee")}
                        testId="entryFee"
                        hint="Comes out of the buy-in and goes to you. 0 for none."
                    >
                        <input data-testid="tournament-entryfee-input" className={controlClassName} inputMode="decimal" value={values.entryFee} onChange={set("entryFee")} />
                    </Field>
                </div>
                ) : (
                <>
                    <Field labelClassName={labelClassName} label="Tournament Buy-In ($)" error={err("buyIn")} testId="buyIn" hint="All players pay the same buy in">
                        <input data-testid="tournament-buyin-input" className={controlClassName} inputMode="decimal" value={values.buyIn} onChange={set("buyIn")} />
                    </Field>
                    <Field
                        labelClassName={labelClassName}
                        label="Entry Fee ($)"
                        error={err("entryFee")}
                        testId="entryFee"
                        hint="Comes out of the buy-in and goes to you. 0 for none."
                    >
                        <input data-testid="tournament-entryfee-input" className={controlClassName} inputMode="decimal" value={values.entryFee} onChange={set("entryFee")} />
                    </Field>
                </>
                )}

                <div className={layout === "stack" ? "creation-span" : undefined}>
                    <label className={labelClassName}>Starting Stack (chips)</label>
                    <div className="creation-preset-row" role="group" aria-label="Starting stack">
                        {STACK_PRESETS.map(preset => (
                            <button
                                key={preset.value}
                                type="button"
                                onClick={() => setStack(preset.value)}
                                className={stackValue === preset.value ? "creation-preset-active" : "creation-preset"}
                            >
                                {preset.label}
                            </button>
                        ))}
                    </div>
                    <div className="creation-custom-field">
                        <label htmlFor="mtt-custom-stack">Custom stack (chips)</label>
                        <input
                            id="mtt-custom-stack"
                            className={controlClassName}
                            inputMode="numeric"
                            value={values.startingStack}
                            onChange={set("startingStack")}
                            placeholder="e.g. 1500"
                            aria-invalid={Boolean(err("startingStack"))}
                        />
                        {err("startingStack") && (
                            <p className="text-xs text-red-400 mt-1" data-testid="startingStack-error">
                                {err("startingStack")}
                            </p>
                        )}
                    </div>
                </div>

                {!hideSeatsField && (
                    <Field labelClassName={labelClassName} label="Seats per table" error={err("seatsPerTable")} testId="seatsPerTable" hint="2 to 9.">
                        <select className={controlClassName} aria-label="Seats per table" value={formValues.seatsPerTable} onChange={set("seatsPerTable")}>
                            {MTT_SEATS_PER_TABLE_OPTIONS.map(option => (
                                <option key={option.value} value={option.value}>
                                    {option.label}
                                </option>
                            ))}
                        </select>
                    </Field>
                )}

                <div className={layout === "stack" ? "creation-span" : undefined}>
                    <BlindStructureSelect value={choice} onChange={blindForm.setChoice} className={controlClassName} labelClassName={labelClassName} />
                    {choiceUsesFormBlinds(choice) && (
                        <>
                            <div className="mt-3" data-testid="sng-blinds">
                                <label className={labelClassName}>Starting Blinds (chips)</label>
                                <div className="creation-preset-row" role="group" aria-label="Starting blinds">
                                    {SNG_BLINDS.map((b, i) => (
                                        <button
                                            key={b.bigBlind}
                                            type="button"
                                            onClick={() => setBlindsIndex(i)}
                                            className={blindsIndex === i ? "creation-preset-active" : "creation-preset"}
                                        >
                                            {b.smallBlind} / {b.bigBlind}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div className="mt-3" data-testid="sng-level-duration">
                                <label className={labelClassName}>Blind Level Duration</label>
                                <div className="creation-preset-row" role="group" aria-label="Blind level duration">
                                    {DURATION_PRESETS.map(preset => (
                                        <button
                                            key={preset.value}
                                            type="button"
                                            onClick={() => setLevelMinutes(preset.value)}
                                            className={levelMinutes === preset.value ? "creation-preset-active" : "creation-preset"}
                                        >
                                            {preset.label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </>
                    )}
                    {choice === "custom" && <CustomBlindStructureInput value={blindForm.customText} onChange={blindForm.setCustomText} error={plan.error} />}
                    <AnteControls
                        value={blindForm.anteForm}
                        onChange={blindForm.setAnteForm}
                        disabled={blindForm.anteControlsDisabled}
                        customAntes={blindForm.customAntes}
                        labelClassName={labelClassName}
                        className={controlClassName}
                    />
                    <BlindPreviewTable rows={previewRows} />
                    {err("blindStructure") && choice !== "custom" && <p className="text-xs text-red-400 mt-1">{err("blindStructure")}</p>}
                </div>
            </div>

            <div className="creation-fee creation-span" data-testid="tournament-create-fee">
                <span className="text-gray-400">Table Creation Fee ({CREATION_FEE_BIG_BLINDS.toString()} big blinds)</span>
                <span className="text-white font-mono">{isNullish(creationFee) ? "—" : `$${formatMicroUsd(creationFee)}`}</span>
            </div>

            {submitted && hasElements(Object.keys(result.errors)) && (
                <p className="text-sm text-red-400 mt-2" role="alert" data-testid="tournament-create-summary">
                    Fix the {Object.keys(result.errors).length === 1 ? "field" : `${Object.keys(result.errors).length} fields`} marked in red to create the tournament.
                </p>
            )}
        </div>
    );
});
