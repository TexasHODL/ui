import { formatMicroUsd } from "@block52/poker-ui-core/utils/moneyDisplay";
import { rakeDisplay } from "../utils/rakeDisplay";
import React, { useEffect, useMemo, useState } from "react";
import { FaSearch, FaRedo, FaPlus, FaArrowRight, FaEye, FaShareAlt, FaTrashAlt } from "react-icons/fa";
import { scheduledLobbyLabel, scheduledSngPhase, type ScheduledSngPhase } from "@block52/poker-ui-core/utils/scheduledSng";
import { useFindGames, GameWithFormat, treasuryAddress } from "../hooks/game/useFindGames";
import { isFullGameId, useLobbyAutoRefresh, useSearchMissRecovery } from "../hooks/game/useLobbyAutoRefresh";
import { useDeleteGame } from "../hooks/game/useDeleteGame";
import { useForceCloseGame } from "../hooks/game/useForceCloseGame";
import useCosmosWallet from "../hooks/wallet/useCosmosWallet";
import { useLobbySeats } from "../hooks/game/useLobbySeats";
import { useLobbyTournamentStarted, type LobbyTournamentMark } from "../hooks/game/useLobbyTournamentStarted";
import { applyEndedLobbyRetention, applyEndedLobbyTournamentRetention } from "../utils/lobbyEndedFilter";

import { isCashFormat, isSitAndGoFormat, isTournamentFormat, formatGameFormatDisplay, formatTableGameDisplay, toGameVariant } from "@block52/poker-ui-core/utils/gameFormatUtils";
import { displayGameFormat, SINGLE_TABLE_TOURNAMENT_LABEL, SIT_AND_GO_LABEL } from "../utils/createGameType";
import { copyToClipboard } from "../utils/clipboard";
import { displayTableName } from "../utils/generatedTableName";
import { filterLobbyGames, isLateRegistrationOpenProgress, LobbyFormat, LobbySort } from "../utils/lobbyFilters";
import { filterLobbyTournamentCards, sortLobbyEntries } from "../utils/lobbyEntries";
import { hasContent, hasElements, isEmpty, isNullish } from "@block52/ui-sdk/helpers";
import { useTournamentLobby } from "../hooks/tournament/useTournamentLobby";
import { LobbyTournamentRows } from "./tournament/LobbyTournamentRows";
import { parseTournamentGameId } from "@block52/poker-ui-core/utils/tableUrl";
import DeleteTableModal from "./modals/DeleteTableModal";
import ForceCloseTableModal from "./modals/ForceCloseTableModal";
import { Pagination } from "./common";
import styles from "./TableList.module.css";
import { describeAnteSchedule } from "@block52/poker-ui-core/utils/anteRule";

const PAGE_SIZE = 10;
const formats: { value: LobbyFormat; label: string }[] = [
    { value: "all", label: "All games" },
    { value: "cash", label: "Cash games" },
    { value: "tournament", label: "Sit & Go" },
    { value: "mtt", label: "Tournaments" }
];

const formatBuyIn = (game: GameWithFormat) => {
    const min = "$" + formatMicroUsd(game.minBuyIn);
    return isTournamentFormat(game.gameFormat) ? min : min + " – $" + formatMicroUsd(game.maxBuyIn);
};

interface TableListProps {
    onCreateTable?: () => void;
    /** More buttons beside Create table, such as Table Favourites (ui#279). */
    createActions?: React.ReactNode;
    /** A panel under the lobby header, such as the Table Favourites list (ui#279). */
    belowOverview?: React.ReactNode;
    compact?: boolean;
    refreshKey?: number | string;
}

/** A scheduled sit-and-go's phase at render time (poker-vm#2680). */
const scheduledPhase = (game: GameWithFormat): ScheduledSngPhase =>
    scheduledSngPhase({ scheduledStartTime: game.scheduledStartTime, minPlayers: game.minPlayers, registered: game.currentPlayers, nowMs: Date.now() });

/** "Starts 20:30 · min 4", "Starting", "Started", "Finished", or "Cancelled…" for a scheduled sit-and-go. */
const scheduledLabel = (game: GameWithFormat, mark: LobbyTournamentMark | undefined, lateRegOpen = false, lateRegEndsAtMs?: number): string =>
    scheduledLobbyLabel({
        phase: scheduledPhase(game),
        scheduledStartTime: game.scheduledStartTime,
        minPlayers: game.minPlayers,
        started: mark === "started" || mark === "finished",
        finished: mark === "finished",
        lateRegistrationLevels: game.lateRegistrationLevels,
        lateRegistrationOpen: lateRegOpen,
        lateRegistrationEndsAt: lateRegEndsAtMs
    });

const TableList: React.FC<TableListProps> = ({ onCreateTable, createActions, belowOverview, compact = false, refreshKey = 0 }) => {
    const { games: rawGames, isLoading, error, refetch, lookupGame } = useFindGames();
    const { deleteGame, isDeleting } = useDeleteGame();
    const { forceCloseGame, isClosing } = useForceCloseGame();
    const { address } = useCosmosWallet();
    const [deleteId, setDeleteId] = useState<string | null>(null);
    const [closeTarget, setCloseTarget] = useState<GameWithFormat | null>(null);
    const [format, setFormat] = useState<LobbyFormat>("all");
    const [search, setSearch] = useState("");
    const [openOnly, setOpenOnly] = useState(false);
    const [treasuryOnly, setTreasuryOnly] = useState(!!treasuryAddress);
    const [ownedOnly, setOwnedOnly] = useState(false);
    const [sort, setSort] = useState<LobbySort>("activity");
    const [page, setPage] = useState(1);
    useEffect(() => { if (refreshKey) void refetch(); }, [refreshKey, refetch]);
    // Keep the list live while the lobby is open (silent: no flicker, filters/scroll kept).
    useLobbyAutoRefresh(refetch);
    const searchIsId = isFullGameId(search);

    const clubGames = useMemo(() => {
        // A tournament's directed tables are not tables to join. The tournament is one row.
        const listed = rawGames.filter(game => isNullish(parseTournamentGameId(game.gameId)));
        return ownedOnly ? listed.filter(game => hasContent(address) && game.creator?.toLowerCase() === address.toLowerCase()) :
            (treasuryOnly && treasuryAddress && !searchIsId ? listed.filter(game => game.creator === treasuryAddress) : listed);
    }, [rawGames, treasuryOnly, ownedOnly, address, searchIsId]);
    const { cards: tournamentCards, isLoading: tournamentsLoading, error: tournamentsError, failedCount: tournamentsFailed, refresh: refreshTournaments } = useTournamentLobby();
    const tournamentRows = useMemo(() => {
        // All games and the Tournaments tab share these rows. Sit & Go and cash do not list them.
        if (format !== "all" && format !== "mtt") return [];
        const filtered = filterLobbyTournamentCards(tournamentCards, {
            search,
            openOnly,
            ownedOnly,
            viewer: address ?? undefined,
            treasuryOnly,
            treasuryAddress
        });
        // Same 24h Finished/Cancelled hide as sit-and-go / STT tables; search keeps old events findable.
        return applyEndedLobbyTournamentRetention(filtered, Date.now(), search);
    }, [tournamentCards, format, search, openOnly, ownedOnly, address, treasuryOnly]);
    // All sit-and-go / tournament tables in the club list — needed before paging so
    // Finished/Cancelled rows older than 24h can be filtered out of the lobby.
    const tournamentIds = useMemo(
        () => clubGames
            .filter(game => isSitAndGoFormat(game.gameFormat) || isTournamentFormat(game.gameFormat))
            .map(game => game.gameId)
            .join(","),
        [clubGames]
    );
    const startedTables = useLobbyTournamentStarted(tournamentIds, rawGames);
    const games = useMemo(() => {
        const filtered = filterLobbyGames(clubGames, { format, search, openOnly, sort, progress: startedTables });
        // Non-empty search skips 24h aging so users can find old finished tables by id.
        return applyEndedLobbyRetention(filtered, startedTables, Date.now(), search);
    }, [clubGames, format, search, openOnly, sort, startedTables]);
    // A search miss refreshes once; a full table id is also looked up directly.
    useSearchMissRecovery(search, games.length > 0, isLoading, refetch, lookupGame);
    const lobbyEntries = useMemo(
        () =>
            sortLobbyEntries(
                [
                    ...tournamentRows.map(card => ({ kind: "mtt" as const, card })),
                    ...games.map(game => ({ kind: "game" as const, game }))
                ],
                { sort, progress: startedTables }
            ),
        [tournamentRows, games, sort, startedTables]
    );
    const currentPage = Math.min(page, Math.max(1, Math.ceil(lobbyEntries.length / PAGE_SIZE)));
    const pagedEntries = lobbyEntries.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
    const pagedGames = pagedEntries.flatMap(entry => (entry.kind === "game" ? [entry.game] : []));
    const mySeats = useLobbySeats(pagedGames.filter(game => game.currentPlayers > 0).map(game => game.gameId).join(","), address, rawGames);
    const occupiedSeats = clubGames.reduce((sum, game) => sum + game.currentPlayers, 0);
    const availableSeats = clubGames.reduce((sum, game) => sum + Math.max(0, game.maxPlayers - game.currentPlayers), 0);
    const hasSearchFilters = !!search || openOnly || ownedOnly;
    const mttTab = format === "mtt";
    const listError = mttTab ? tournamentsError : error?.message ?? null;
    const listLoading = mttTab ? tournamentsLoading && isEmpty(tournamentRows) : isLoading;
    const listEmpty = mttTab ? isEmpty(tournamentRows) : isEmpty(games) && isEmpty(tournamentRows);
    const clearFilters = () => {
        setFormat("all");
        setSearch("");
        setOpenOnly(false);
        setOwnedOnly(false);
        setPage(1);
    };

    return (
        <section className={styles.panel} aria-label="Poker lobby">
            <div className={styles.overview}>
                <div>
                    {!compact && <div className={styles.eyebrow}>THE LOBBY</div>}
                    {compact ? <h2 className="text-xl font-medium text-white">Tables</h2> : <h1>
                        Find your next hand<span>.</span>
                    </h1>}
                    {!compact && <p>Pick a table. Find your seat. Play your game.</p>}
                </div>
                {createActions ? (
                    <div className={styles.overviewActions}>
                        {createActions}
                        {onCreateTable && (
                            <button type="button" className={styles.createButton} onClick={onCreateTable}>
                                <FaPlus aria-hidden="true" /> Create table
                            </button>
                        )}
                    </div>
                ) : (
                    onCreateTable && (
                        <button type="button" className={styles.createButton} onClick={onCreateTable}>
                            <FaPlus aria-hidden="true" /> Create table
                        </button>
                    )
                )}
            </div>
            {belowOverview}

            <div className={styles.stats} aria-label="Table availability">
                <span>
                    <i aria-hidden="true" />
                    <strong>{isLoading ? "—" : clubGames.length}</strong> tables listed
                </span>
                <span>
                    <strong>{isLoading ? "—" : occupiedSeats}</strong> occupied seats
                </span>
                <span>
                    <strong>{isLoading ? "—" : availableSeats}</strong> open seats
                </span>
                <button onClick={() => void refetch()} disabled={isLoading} aria-label="Refresh tables" title="Refresh tables">
                    <FaRedo className={isLoading ? "animate-spin" : ""} />
                </button>
            </div>

            <div className={styles.gameTabs} role="group" aria-label="Game format">
                {formats.map(item => (
                    <button
                        key={item.value}
                        aria-pressed={format === item.value}
                        className={format === item.value ? styles.selectedTab : ""}
                        onClick={() => {
                            setFormat(item.value);
                            setPage(1);
                        }}
                    >
                        {item.label}
                    </button>
                ))}
            </div>
            <div className={styles.filters}>
                <label className={styles.search}>
                    <FaSearch aria-hidden="true" />
                    <input
                        aria-label="Search tables"
                        placeholder="Search tables…"
                        value={search}
                        onChange={event => {
                            setSearch(event.target.value);
                            setPage(1);
                        }}
                    />
                </label>
                <label className={styles.checkbox}>
                    <input
                        type="checkbox"
                        checked={openOnly}
                        onChange={event => {
                            setOpenOnly(event.target.checked);
                            setPage(1);
                        }}
                    />{" "}
                    Open seats only
                </label>
                <label className={styles.checkbox}>
                    <input type="checkbox" checked={ownedOnly} disabled={!address} onChange={event => { setOwnedOnly(event.target.checked); setTreasuryOnly(false); setPage(1); }} /> My tables
                </label>
                {treasuryAddress && (
                    <label className={styles.checkbox}>
                        <input
                            type="checkbox"
                            checked={treasuryOnly}
                            onChange={event => {
                                setTreasuryOnly(event.target.checked);
                                setOwnedOnly(false);
                                setPage(1);
                            }}
                        />{" "}
                        Treasury tables
                    </label>
                )}
                <label className={styles.sort}>
                    Sort
                    <select
                        aria-label="Sort tables"
                        value={sort}
                        onChange={event => {
                            if (event.target.value === "activity" || event.target.value === "buyin") {
                                setSort(event.target.value);
                                setPage(1);
                            }
                        }}
                    >
                        <option value="activity">Available first</option>
                        <option value="buyin">Lowest buy-in</option>
                    </select>
                </label>
            </div>

            {listError ? (
                <div className={styles.empty} role="alert">
                    <h2>{mttTab ? "Tournaments couldn’t load" : "Tables couldn’t load"}</h2>
                    <p>{listError}</p>
                    <button className={styles.secondaryButton} onClick={() => void (mttTab ? refreshTournaments() : refetch())}>
                        Try again
                    </button>
                </div>
            ) : listLoading ? (
                <div className={styles.empty} role="status">
                    <FaRedo className="animate-spin" />
                    <p>{mttTab ? "Loading tournaments…" : "Finding your tables…"}</p>
                </div>
            ) : listEmpty ? (
                <div className={styles.empty} data-testid={mttTab ? "lobby-mtt-empty" : undefined}>
                    {mttTab && !hasSearchFilters ? (
                        <p>No multi-table tournaments yet</p>
                    ) : (
                        <>
                            <span className={styles.emptySuit}>♠</span>
                            <h2>{hasSearchFilters || mttTab ? (mttTab ? "No tournaments match" : "No tables match") : "The next game starts with you"}</h2>
                            <p>{hasSearchFilters || mttTab ? "Try a different search or show all games." : "Create a table and invite your friends."}</p>
                            {hasSearchFilters && (
                                <button className={styles.secondaryButton} onClick={clearFilters}>
                                    Clear filters
                                </button>
                            )}
                        </>
                    )}
                </div>
            ) : (
                <div className={styles.tableWrap}>
                    <table className={styles.games}>
                        <caption className="sr-only">Available games, stakes, occupied seats and buy-in amounts</caption>
                        <thead>
                            <tr>
                                <th>Table</th>
                                <th className={styles.stakesColumn}>Stakes</th>
                                <th>Seats</th>
                                <th className={styles.buyInColumn}>Buy-in</th>
                                <th>
                                    <span className="sr-only">Open table</span>
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {pagedEntries.map(entry => {
                                if (entry.kind === "mtt") {
                                    return <LobbyTournamentRows key={entry.card.tournamentId} cards={[entry.card]} />;
                                }
                                const game = entry.game;
                                const full = game.currentPlayers >= game.maxPlayers;
                                const mySeat = mySeats[game.gameId];
                                const seated = !!mySeat;
                                const formatLabel = displayGameFormat(game.gameFormat, game.scheduledStartTime, formatGameFormatDisplay, game.gameId);
                                const tournament = formatLabel === "Tournament" || formatLabel === SINGLE_TABLE_TOURNAMENT_LABEL || isTournamentFormat(game.gameFormat);
                                const owner = !!address && game.creator?.toLowerCase() === address.toLowerCase();
                                const tableName = displayTableName(game.name, game.gameId);
                                const phase = scheduledPhase(game);
                                const progress = startedTables[game.gameId];
                                const mark = progress?.mark;
                                const played = mark === "started" || mark === "finished";
                                const showCancelled = phase === "cancelled" && !played;
                                const tournamentStyle = isSitAndGoFormat(game.gameFormat) || isTournamentFormat(game.gameFormat);
                                // Full tables already use the grey Watch link (?watch=1). A started or
                                // finished sit-and-go or tournament uses that same link while seats
                                // are still open. A cancelled game that never started has no open
                                // link, except Return to table for someone still seated.
                                // Late registration (poker-vm#2731): a started tournament with the
                                // window still open is joinable, not Watch.
                                const lateRegOpen = tournamentStyle && isLateRegistrationOpenProgress(progress, Date.now());
                                const watch = !seated && !showCancelled && (full || (tournamentStyle && played && !lateRegOpen));
                                const lateRegister = lateRegOpen && !seated && !watch;
                                const schedule = scheduledLabel(game, mark, lateRegOpen, progress?.lateRegEndsAtMs);
                                const stakes = formatLabel === SINGLE_TABLE_TOURNAMENT_LABEL
                                    ? SINGLE_TABLE_TOURNAMENT_LABEL
                                    : formatLabel === SIT_AND_GO_LABEL
                                      ? SIT_AND_GO_LABEL
                                      : tournament
                                        ? "Tournament"
                                        : "$" + formatMicroUsd(game.smallBlind) + " / $" + formatMicroUsd(game.bigBlind);
                                const rake = tournament ? null : rakeDisplay(game.rake, game.gameFormat);
                                return (
                                    <tr key={game.gameId} className={seated ? styles.seatedRow : undefined}>
                                        <td>
                                            <div className={styles.tableIdentity}>
                                                <span className={styles.tableGlyph} aria-hidden="true">
                                                    {tournament ? "♛" : "♠"}
                                                </span>
                                                <div className={styles.identityText}>
                                                    <strong>{tableName}</strong>
                                                    {seated && <span className={styles.seatedBadge}>You’re seated · Seat {mySeat}</span>}
                                                    {owner && <span className={styles.ownerBadge}>Your table</span>}
                                                    <span>
                                                        <span data-testid="lobby-format">{formatLabel}</span>
                                                        {" · "}
                                                        {game.maxPlayers}-seat ·{" "}
                                                        <span data-testid="lobby-game">{formatTableGameDisplay(toGameVariant(game.gameVariant), game.bettingLimit)}</span>
                                                    </span>
                                                    {schedule && (
                                                        <span className={styles.scheduledBadge} data-testid="scheduled-start-label">
                                                            {schedule}
                                                        </span>
                                                    )}
                                                    <span className={styles.mobileFacts}>
                                                        {stakes} · {formatBuyIn(game)} buy-in
                                                        {rake && (
                                                            <>
                                                                {" \u00b7 "}
                                                                <span title={rake.title} data-testid="lobby-rake-mobile">
                                                                    {rake.short}
                                                                </span>
                                                            </>
                                                        )}
                                                    </span>
                                                </div>
                                            </div>
                                        </td>
                                        <td className={styles.stakesColumn}>
                                            <strong data-testid="lobby-stakes">{stakes}</strong>
                                            <span className={styles.detail}>{tournament ? "Fixed entry" : "Small / big blind"}</span>
                                            {rake && (
                                                <span className={styles.detail} title={rake.title} data-testid="lobby-rake">
                                                    {rake.withCap}
                                                </span>
                                            )}
                                            {tournamentStyle && (
                                                <span className={styles.antes} data-testid="lobby-antes">
                                                    {describeAnteSchedule(game.blindStructure)}
                                                </span>
                                            )}
                                        </td>
                                        <td>
                                            <div className={styles.seatCount}>
                                                <strong>
                                                    {game.currentPlayers}
                                                    <span> / {game.maxPlayers}</span>
                                                </strong>
                                                <span className={styles.seatDots} aria-hidden="true">
                                                    {Array.from({ length: game.maxPlayers }, (_, i) => (
                                                        <i key={i} className={i < game.currentPlayers ? styles.occupied : ""} />
                                                    ))}
                                                </span>
                                            </div>
                                        </td>
                                        <td className={styles.buyInColumn}>
                                            <strong>{formatBuyIn(game)}</strong>
                                        </td>
                                        <td>
                                            <div className={styles.rowActions}>
                                                <button
                                                    type="button"
                                                    className={styles.shareButton}
                                                    aria-label={"Share " + tableName}
                                                    title="Copy table link"
                                                    onClick={() => copyToClipboard(`${window.location.origin}/table/${game.gameId}`, "Table link copied")}
                                                >
                                                    <FaShareAlt aria-hidden="true" />
                                                </button>
                                                {(!showCancelled || seated) && <a
                                                    href={"/table/" + game.gameId + (watch ? "?watch=1" : "")}
                                                    className={watch ? styles.watchButton : styles.actionButton}
                                                    aria-label={(seated ? "Return to " : watch ? "Spectate " : lateRegister ? "Late register at " : "Open ") + tableName}
                                                >
                                                    {watch ? (
                                                        <>
                                                            <FaEye aria-hidden="true" />
                                                            <span>Spectate</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <span>{seated ? "Return to table" : lateRegister ? "Late register" : "Open table"}</span>
                                                            <FaArrowRight aria-hidden="true" />
                                                        </>
                                                    )}
                                                </a>}
                                                {owner && (game.currentPlayers === 0 || isCashFormat(game.gameFormat)) ? <button
                                                    type="button"
                                                    className={styles.ownerAction}
                                                    aria-label={game.currentPlayers === 0 ? "Delete table" : "Close & refund"}
                                                    title={game.currentPlayers === 0 ? "Delete table" : "Close & refund"}
                                                    disabled={game.currentPlayers === 0 ? isDeleting : isClosing}
                                                    onClick={() => game.currentPlayers === 0 ? setDeleteId(game.gameId) : setCloseTarget(game)}
                                                >
                                                    <FaTrashAlt aria-hidden="true" />
                                                </button> : <span className={styles.ownerSlot} aria-hidden="true" />}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}
            {mttTab && tournamentsFailed > 0 && !listError && (
                <p role="status" className={styles.footnote}>
                    {tournamentsFailed} {tournamentsFailed === 1 ? "tournament" : "tournaments"} could not be read and {tournamentsFailed === 1 ? "is" : "are"} not shown.
                </p>
            )}
            {!listError && !listLoading && hasElements(lobbyEntries) && (
                <Pagination currentPage={currentPage} totalItems={lobbyEntries.length} pageSize={PAGE_SIZE} onPageChange={setPage} />
            )}
            {mttTab ? (
                <p className={styles.footnote}>Register for a tournament. You’ll take your seat when it starts.</p>
            ) : (
                <p className={styles.footnote}>Opening a table lets you look around. Choose a seat and confirm your buy-in when you’re ready.</p>
            )}
            <DeleteTableModal
                isOpen={!!deleteId}
                onClose={() => setDeleteId(null)}
                gameId={deleteId || ""}
                onConfirm={async () => {
                    if (!deleteId) return;
                    if (!(await deleteGame(deleteId))) throw new Error("The table was not deleted. Check the error notification and try again.");
                    await refetch();
                }}
            />
            <ForceCloseTableModal
                isOpen={!!closeTarget}
                onClose={() => setCloseTarget(null)}
                gameId={closeTarget?.gameId || ""}
                seatedPlayerCount={closeTarget?.currentPlayers || 0}
                onConfirm={async () => {
                    if (!closeTarget) return;
                    if (!(await forceCloseGame(closeTarget.gameId))) throw new Error("The table was not closed. Check the error notification and try again.");
                    await refetch();
                }}
            />
        </section>
    );
};
export default TableList;
