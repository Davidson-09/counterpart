import { getItem, saveItem } from "../actions/items";
export function useItem(id: string) { return { get: () => getItem(id), save: saveItem } }
