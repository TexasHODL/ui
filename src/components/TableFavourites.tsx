import React, { useState } from "react";
import { formatMicroUsd, formatUsd } from "@block52/poker-ui-core/utils/moneyDisplay";
import { usdcToMicroBigInt } from "@block52/poker-ui-core/constants/currency";
import {
    favouriteStartNotice,
    favouriteStartStatus,
    isMttFavouriteSetup,
    TABLE_FAVOURITE_NAME_MAX,
    type TableFavourite
} from "@block52/poker-ui-core/utils/tableFavourites";
import { hasContent, hasValue, isEmpty, isNullish } from "@block52/ui-sdk/helpers";
import { summarizeFavouriteSetup } from "../utils/tableFavouriteSummary";
import { TOURNAMENT_MIN_LEAD_SECONDS } from "../utils/tournamentCreate";
import styles from "./TableFavourites.module.css";

interface TableFavouritesProps {
    favourites: TableFavourite[];
    /** The favourite being created now, if any. */
    pendingId: string | null;
    /** Any creation is running (only one at a time). */
    busy: boolean;
    errors: Record<string, string>;
    /** Game wallet balance, USDC. */
    balanceUsdc: number;
    onCreate: (favourite: TableFavourite) => void;
    /** Open the create form from this favourite with a new start time to set. */
    onSetStartTime: (favourite: TableFavourite) => void;
    onEdit: (favourite: TableFavourite) => void;
    /** Returns an error to show, or undefined when renamed. */
    onRename: (id: string, name: string) => string | undefined;
    onDelete: (id: string) => void;
    /** Back to the create form in the same modal. */
    onBack: () => void;
}

const FavouriteCard: React.FC<{ favourite: TableFavourite } & Omit<TableFavouritesProps, "favourites" | "onBack" | "errors"> & { error?: string }> = ({
    favourite,
    pendingId,
    busy,
    error,
    balanceUsdc,
    onCreate,
    onSetStartTime,
    onEdit,
    onRename,
    onDelete
}) => {
    const [renaming, setRenaming] = useState(false);
    const [draftName, setDraftName] = useState(favourite.name);
    const [renameError, setRenameError] = useState<string | undefined>();
    const [confirmDelete, setConfirmDelete] = useState(false);

    const nowMs = Date.now();
    const { setup } = favourite;
    const isMtt = isMttFavouriteSetup(setup);
    const summary = summarizeFavouriteSetup(setup, nowMs);
    const startStatus = favouriteStartStatus(setup, nowMs, isMtt ? TOURNAMENT_MIN_LEAD_SECONDS : 0);
    const startNotice = favouriteStartNotice(startStatus);
    const pending = pendingId === favourite.id;
    // Same rule as the create modal: a table that can't be priced, or costs more than the balance, can't be created.
    const shortOfFunds = !isMtt && (isNullish(summary.feeMicro) || summary.feeMicro > usdcToMicroBigInt(balanceUsdc));
    const createLabel = isMtt ? "Create tournament" : "Create table";

    const submitRename = (event: React.FormEvent) => {
        event.preventDefault();
        const problem = onRename(favourite.id, draftName);
        setRenameError(problem);
        if (isNullish(problem)) setRenaming(false);
    };

    return (
        <li className={styles.card} data-testid="table-favourite">
            <div className={styles.cardHead}>
                {renaming ? (
                    <form className={styles.renameForm} onSubmit={submitRename}>
                        <input
                            aria-label="Favourite name"
                            value={draftName}
                            maxLength={TABLE_FAVOURITE_NAME_MAX}
                            onChange={e => setDraftName(e.target.value)}
                            autoFocus
                        />
                        <button type="submit" className={styles.ghost}>
                            Save
                        </button>
                        <button
                            type="button"
                            className={styles.ghost}
                            onClick={() => {
                                setRenaming(false);
                                setDraftName(favourite.name);
                                setRenameError(undefined);
                            }}
                        >
                            Cancel
                        </button>
                    </form>
                ) : (
                    <h3>{favourite.name}</h3>
                )}
                <span className={styles.type}>{summary.type}</span>
            </div>
            {hasValue(renameError) && <p className={styles.error}>{renameError}</p>}

            <dl className={styles.facts}>
                <div>
                    <dt>Game</dt>
                    <dd>{summary.game}</dd>
                </div>
                <div>
                    <dt>Seats</dt>
                    <dd>{summary.seats}</dd>
                </div>
                <div>
                    <dt>Blinds</dt>
                    <dd>{summary.blinds}</dd>
                </div>
                <div>
                    <dt>Buy-in</dt>
                    <dd>{summary.buyIn}</dd>
                </div>
                {hasValue(summary.startingStack) && (
                    <div>
                        <dt>Stack</dt>
                        <dd>{summary.startingStack}</dd>
                    </div>
                )}
                {hasValue(summary.start) && (
                    <div>
                        <dt>Starts</dt>
                        <dd>{summary.start}</dd>
                    </div>
                )}
                <div>
                    <dt>Creation fee</dt>
                    <dd>{isNullish(summary.feeMicro) ? "—" : `$${formatMicroUsd(summary.feeMicro.toString())}`}</dd>
                </div>
            </dl>

            {hasValue(startNotice) && <p className={styles.notice}>{startNotice}</p>}
            {isNullish(startNotice) && shortOfFunds && hasValue(summary.feeMicro) && (
                <p className={styles.notice}>
                    You need ${formatMicroUsd(summary.feeMicro.toString())} to create this table; your balance is ${formatUsd(balanceUsdc)}.
                </p>
            )}
            {hasContent(error) && (
                <p className={styles.error} role="alert">
                    {error}
                </p>
            )}

            <div className={styles.actions}>
                {hasValue(startNotice) ? (
                    <button type="button" className={styles.primary} onClick={() => onSetStartTime(favourite)} disabled={busy}>
                        Set start time
                    </button>
                ) : (
                    <button type="button" className={styles.primary} onClick={() => onCreate(favourite)} disabled={busy || shortOfFunds} data-testid="table-favourite-create">
                        {pending ? "Creating…" : createLabel}
                    </button>
                )}
                <button type="button" className={styles.ghost} onClick={() => onEdit(favourite)} disabled={busy}>
                    Edit
                </button>
                {!renaming && (
                    <button
                        type="button"
                        className={styles.ghost}
                        onClick={() => {
                            setDraftName(favourite.name);
                            setRenaming(true);
                        }}
                    >
                        Rename
                    </button>
                )}
                {confirmDelete ? (
                    <>
                        <button type="button" className={styles.danger} onClick={() => onDelete(favourite.id)} disabled={pending}>
                            Delete
                        </button>
                        <button type="button" className={styles.ghost} onClick={() => setConfirmDelete(false)}>
                            Keep
                        </button>
                    </>
                ) : (
                    <button type="button" className={styles.ghost} onClick={() => setConfirmDelete(true)} disabled={pending}>
                        Delete
                    </button>
                )}
            </div>
        </li>
    );
};

/**
 * Table Favourites (ui#279): saved create-table setups, each with its key
 * settings, the current creation fee and a one-click Create button. Creating
 * goes through the lobby's own create flow; this list only shows and asks.
 */
export const TableFavourites: React.FC<TableFavouritesProps> = props => {
    const { favourites, errors, onBack } = props;
    return (
        <section id="table-favourites" className={styles.panel} aria-label="Table favourites" data-testid="table-favourites-list">
            <button type="button" className={`creation-secondary ${styles.back}`} onClick={onBack} data-testid="table-favourites-back">
                ← Back to create table
            </button>
            <div className={styles.head}>
                <div>
                    <h3>Table favourites</h3>
                    <p>Your saved setups, kept in this browser. Create one again in a click.</p>
                </div>
            </div>
            {isEmpty(favourites) ? (
                <p className={styles.empty}>
                    No favourites yet. Go back, set up a table, then choose <strong>Save as favourite</strong>.
                </p>
            ) : (
                <ul className={styles.list}>
                    {favourites.map(favourite => (
                        <FavouriteCard key={favourite.id} favourite={favourite} {...props} error={errors[favourite.id]} />
                    ))}
                </ul>
            )}
        </section>
    );
};
