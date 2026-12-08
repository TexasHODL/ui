import { useCallback, useEffect, useRef, useState } from "react";
import {
    addTableFavourite,
    parseTableFavourites,
    removeTableFavourite,
    renameTableFavourite,
    serializeTableFavourites,
    TABLE_FAVOURITES_STORAGE_KEY,
    updateTableFavouriteSetup,
    type FavouriteEdit,
    type FavouriteSetup,
    type TableFavourite
} from "@block52/poker-ui-core/utils/tableFavourites";

const readStored = (): TableFavourite[] => {
    try {
        return parseTableFavourites(window.localStorage.getItem(TABLE_FAVOURITES_STORAGE_KEY));
    } catch {
        return [];
    }
};

const newId = (): string =>
    globalThis.crypto?.randomUUID?.() ?? `fav-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export interface UseTableFavourites {
    favourites: TableFavourite[];
    add: (name: string, setup: FavouriteSetup) => FavouriteEdit;
    rename: (id: string, name: string) => FavouriteEdit;
    updateSetup: (id: string, setup: FavouriteSetup) => FavouriteEdit;
    remove: (id: string) => void;
}

/**
 * Table Favourites (ui#279), kept in this browser's localStorage under a
 * versioned key. Bad or old data reads as no favourites; other tabs' changes
 * are picked up. The data rules are in poker-ui-core utils/tableFavourites.
 */
export const useTableFavourites = (): UseTableFavourites => {
    const [favourites, setFavourites] = useState<TableFavourite[]>(readStored);
    const current = useRef(favourites);
    current.current = favourites;

    useEffect(() => {
        const onStorage = (event: StorageEvent) => {
            if (event.key === TABLE_FAVOURITES_STORAGE_KEY) setFavourites(readStored());
        };
        window.addEventListener("storage", onStorage);
        return () => window.removeEventListener("storage", onStorage);
    }, []);

    const commit = useCallback((next: TableFavourite[]) => {
        current.current = next;
        setFavourites(next);
        try {
            window.localStorage.setItem(TABLE_FAVOURITES_STORAGE_KEY, serializeTableFavourites(next));
        } catch (err) {
            console.error("Could not save table favourites:", err);
        }
    }, []);

    const apply = useCallback(
        (edit: FavouriteEdit): FavouriteEdit => {
            if (edit.ok) commit(edit.favourites);
            return edit;
        },
        [commit]
    );

    const add = useCallback(
        (name: string, setup: FavouriteSetup) => apply(addTableFavourite(current.current, { id: newId(), name, setup, nowMs: Date.now() })),
        [apply]
    );
    const rename = useCallback((id: string, name: string) => apply(renameTableFavourite(current.current, id, name, Date.now())), [apply]);
    const updateSetup = useCallback((id: string, setup: FavouriteSetup) => apply(updateTableFavouriteSetup(current.current, id, setup, Date.now())), [apply]);
    const remove = useCallback((id: string) => commit(removeTableFavourite(current.current, id)), [commit]);

    return { favourites, add, rename, updateSetup, remove };
};
